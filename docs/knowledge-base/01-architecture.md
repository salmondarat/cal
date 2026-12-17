# 01 — Architecture

Scope: how the two processes fit together, where configuration comes from, and
what happens on each important request. For provider specifics see
[02-backend-oauth.md](./02-backend-oauth.md).

---

## 1. Two processes, one origin

| Process | Entry | Default port | Responsibility |
| --- | --- | --- | --- |
| Frontend | `index.html` → `src/main.tsx` → `src/App.tsx` | `3000` | React SPA, all planning UI, localStorage posts |
| Backend | `server.ts` (`tsx watch`) | `8787` (`OAUTH_SERVER_PORT`) | Secrets, OAuth, token refresh, verification, media disk, workspace store |

The browser only talks to **port 3000**. Vite proxies three prefixes to the
backend (`vite.config.ts`):

```ts
proxy: {
  '/auth': { target: `http://localhost:${oauthPort}`, changeOrigin: false },
  '/api':  { target: `http://localhost:${oauthPort}`, changeOrigin: false },
  '/gate': { target: `http://localhost:${oauthPort}`, changeOrigin: false },
}
```

`changeOrigin` must stay `false`: the backend's remote-client guard
(`isLocalRequest`) reads the original `Host` header, and Vite's default of
`true` rewrites it to `localhost`, which makes every client look local.

This is why every provider dashboard must register
`${APP_URL}/auth/<provider>/callback`, where `APP_URL` is normally
`http://localhost:3000` — **not** `:8787`.

When `APP_PASSWORD` is set, an access-gate middleware runs before every route
except `/gate/*`, `/api/gate/status`, and the signed
`/api/public-media/*` downloads: unauthenticated API calls get 401 JSON and
HTML navigations get a login page; a correct password sets a 30-day HttpOnly
`relate_session` cookie bound to the password hash. The SPA shows a full-screen
password prompt when the status probe reports locked.

Static files under `public/` are served by Vite and are **public** — that is
how the TikTok domain-verification file and the legal pages stay reachable for
auditors while the rest of the app is behind the gate.

CSS/UI assets are served by Vite; the backend serves no static files.

---

## 2. Configuration resolution

`server.ts` reads configuration once at module load (`server.ts:8-27`):

| Setting | Source | Default / fallback |
| --- | --- | --- |
| Backend port | `OAUTH_SERVER_PORT` | `8787` |
| Public base for callbacks | `APP_URL` | `http://localhost:3000` |
| Meta Graph version | `META_GRAPH_VERSION` | `v26.0` |
| Meta app | `META_APP_ID`, `META_APP_SECRET` | empty (flows return 400) |
| TikTok app | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | empty (flows return 400) |
| Google app | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty (flows return 400) |
| Threads app | `THREADS_APP_ID`, `THREADS_APP_SECRET` | falls back to `META_*` |
| Instagram Login app | `IG_APP_ID`, `IG_APP_SECRET` | falls back to `THREADS_*`, then `META_*` |
| Public media base | `PUBLIC_MEDIA_BASE_URL` | falls back to `APP_URL`; localhost is rejected because the platform curls the URL |
| Data directory | `RELATE_DATA_DIR` | `~/.local/share/RelateSocial` on Linux (XDG), `~/Library/Application Support/RelateSocial` on macOS, `%LOCALAPPDATA%\RelateSocial` on Windows |
| Media directory | derived | `<DATA_DIR>/media` |
| Token store | fixed | `.secrets/connections.json` |
| OAuth state store | fixed | `.secrets/oauth-states.json` |

Frontend build-time variables:

| Setting | Source | Effect |
| --- | --- | --- |
| `DISABLE_HMR` | process env | `'true'` disables HMR and file watching (AI Studio flicker guard) |
| Allowed hosts | hardcoded | `.localtest.me`, `.trycloudflare.com`, `.internalc.my.id` |

`vite.config.ts` also defines alias `@` → **repository root**
(`import.meta.dirname` — Vite 8 dropped `__dirname`),
not `src/`. Existing source uses relative imports, so the alias is currently
unused. New code importing `@/src/...` would work; `@/components/...` would not.

One Vite plugin is not cosmetic: it rewrites `/tiktok<token>.txt/` back to
`.txt` before static serving. TikTok's domain verifier fetches the
verification file **with a trailing slash**, and without the rewrite Vite's SPA
fallback answers with `index.html` at HTTP 200 — so TikTok reports "we couldn't
find your verification signature" even though the exact path serves the right
bytes.

---

## 3. Request lifecycles

### 3.1 App load

1. `main.tsx` mounts `App`.
2. `App` asks the backend first: `GET /api/posts` returns the live schedule
   (`<DATA_DIR>/posts.json`), plus the scheduler config and the backend's
   timezone. If the server has no posts but the browser has some in
   `localStorage['relate_social_scheduled_posts_v2']`, they are pushed up with
   `POST /api/posts/sync` — the backend wins when both exist.
   If the backend is unreachable, the browser falls back to its localStorage
   copy and the app still loads.
3. `getAllStoredMedia()` probes `GET /api/storage/info` with a 2 s timeout
   (`src/utils/mediaStorage.ts`).
   - Backend up → scan `/api/storage/media/dates` + each date list, returning
     server URLs.
   - Backend down → IndexedDB, then localStorage metadata.
4. The media probe result is cached in a module-level `serverMode` variable. A
   successful probe is sticky for the tab's lifetime; a failed one is retried
   after 10 s, so a backend started later is picked up without a reload.
5. A one-time migration repoints posts whose media still carries a dead `blob:`
   URL at the matching library item (same name + size).
6. The calendar renders. The **backend** owns delivery state; localStorage is
   only a mirror.

### 3.2 OAuth connect (browser → provider → backend → browser)

```
Settings modal
  │ fetch('/auth/<provider>/start', {redirect:'manual'})   // config probe
  │ window.open('/auth/<provider>/start', '_blank')
  ▼
Express: build authorize URL, generate + persist state, 302 to provider
  ▼
Provider consent screen
  ▼
Provider redirects to APP_URL/auth/<provider>/callback
  ▼
Vite proxy → Express callback: consume state, exchange code, store token
  ▼
Express returns an HTML page that:
   • window.opener.postMessage({type:'relate-oauth', platform, ok, message}, '*')
   • closes itself after 1.5 s
  ▼
Settings modal detects success via postMessage OR by polling /api/connections
every 1.5 s (90 s timeout, also detects the user closing the tab).
```

There are **two independent success detectors** (`ApiSettingsModal.tsx:123-146`
and `:216-236`); whichever fires first clears the interval.

### 3.3 "Test API Connection"

`POST /api/verify/:platform` → backend loads stored token, refreshes if it
expires within five minutes, calls the platform identity endpoint, and returns
`{platform, ok, identity, ...}` or `{error}` with a 4xx/5xx status. The browser
renders the result inline; no token ever reaches the page.

### 3.4 Media upload

1. File input/drop → `validateFileSize` (≤ 1 GB, `src/utils/mediaUtils.ts:13-21`).
2. `processFileToMediaItem` creates an object URL and probes dimensions/duration.
3. `saveMediaItemToStorage`:
   - backend reachable → `POST /api/storage/media?date=YYYY-MM-DD&name=…` with
     the raw bytes;
   - otherwise IndexedDB, then localStorage metadata.
4. Backend sanitizes date/name, validates extension, streams bytes to disk,
   resolves filename collisions, returns the stored item.
5. **The in-memory `MediaItem` is not replaced by the server response** — see
   the URL lifecycle caveat in [04-data-and-storage.md](./04-data-and-storage.md).

### 3.5 Media read

`GET /api/storage/media/dates` → folder summaries.
`GET /api/storage/media?date=…` → file metadata with
`url: /api/storage/media/file?date=…&name=…`.
`GET /api/storage/media/file` streams from disk with `Cache-Control: no-cache`.

### 3.6 Folder browsing

The media library can be pointed at any folder on the machine running the
backend. The backend lists directories; the browser renders them. That
inverts the usual direction on purpose — a browser can never hand a web app
an absolute path, so the only way to browse folders is to ask the server what
it can see.

`GET /api/fs/dirs?path=…` → one folder's listing:

```
{ path, name, parent, isRoot, limit,
  places: [{ name, path, kind: 'home' | 'volume' | 'custom' }],
  entries: [{ name, path }], truncated }
```

- **Browse roots** are the only folders reachable: `MEDIA_BROWSE_ROOTS` if set
  (exactly those paths, nothing else), otherwise the home folder plus mounted
  volumes. On Linux a volume is a *mount point* read from `/proc/mounts`, not
  a directory that happens to sit under `/media` or `/mnt` — otherwise
  `Program Files` and `Recovery` show up as browsable places.
- Paths are compared with `realpath` after a textual check, so a symlink
  cannot escape a root.
- `parent` is `null` at a root; `truncated` is true when the listing hit
  `FS_LIST_LIMIT`.
- The route refuses requests from another device unless
  `MEDIA_BROWSE_REMOTE=1` (see [06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md)).

`GET /api/fs/folder-picker?refresh=1` → whether this computer has a native
folder dialog, and which backend: `{ platform, available, backend, detail }`.
Backends are tried in order — `zenity`, `kdialog`, GTK4, the desktop portal
on Linux; `osascript` on macOS; PowerShell on Windows. A missing backend is a
capability gap, not an error: the UI simply does not offer the button.

### 3.7 Posts, publishing, and API clients

The live schedule is `<DATA_DIR>/posts.json`; browser localStorage is a
mirror, and the backend wins when both exist (gap #25). Every route is
documented in `docs/openapi.yaml`.

`POST /api/posts` creates one post (id must not exist; edits go to
`PUT /api/posts/:id`). Media items are references — `folderDate` + `name`
for the universal store, `libraryRootId` + `libraryPath` for indexed or
imported folders — or small inline base64 `data` URLs, which the server
decodes into today's media folder and turns into references. `publish: true`
starts delivery immediately (Instagram, Threads and TikTok are the supported
platforms; YouTube and Facebook record a `skipped` result), so an agent can
create-and-send in one call and then poll `GET /api/posts/:id` for
per-platform results.
`POST /api/posts/:id/validate` and `GET /api/publish/readiness` return
itemized, human-sentence checks designed for agent self-correction loops.

`GET /api/publish/readiness` probes **`/api/gate/status`**, not `/api/health`:
the gate always lets `/api/gate/status` through, so the probe measures the
tunnel instead of the app's own authentication. Probing `/api/health` there
would read a 401 as "unreachable" whenever `APP_PASSWORD` is set.

Signed public-media links (`GET /api/public-media/:token`) are HMAC-signed and
expire after about six hours. They exist because Meta and TikTok (photo posts)
fetch the file themselves.

When `APP_PASSWORD` is set, API clients authenticate with
`POST /gate/login` and keep the `relate_session` cookie; the signed
`/api/public-media/{token}` downloads stay exempt because platform servers
fetch them.

**Per-device library split:** the Stored tab is server-held media — date-folder
uploads merged with `GET /api/imports/files` — and looks the same from every
device. Library roots carry an `imported` flag; remote clients receive only
imported roots from `GET /api/library/roots` and can only read roots under
`<DATA_DIR>/imports/`. The server machine's own indexed folders stay
loopback-only, and remote devices contribute media through the import path
rather than by browsing someone else's disk.

### 3.8 Workspace store and API

Every planning module (notes, tasks, projects, planner, calendar, search,
booking) reads and writes one JSON store that the backend owns:

```
<DATA_DIR>/workspace/workspace.json          the snapshot
<DATA_DIR>/workspace/backups/                backup files (see 04 §2)
```

`server/workspace/store.ts` loads the snapshot once, serves reads from memory,
and funnels every mutation through one promise queue. A mutation clones the
snapshot, runs the caller's mutator, bumps the global `revision` and `savedAt`,
then persists atomically (temp file → `fsync` → `rename` in the same directory).
An interrupted write leaves the previous valid file and no partial store.

Schema reconciliation happens on the first load (`server/workspace/migrations.ts`):

- older store → copy it to `backups/pre-migrate-v<N>-<timestamp>.json`, run the
  forward migrations in order, write the new version back (idempotent on the
  next restart);
- newer store → open read-only; `isReadOnly()` is true and every write throws
  `WorkspaceReadOnlyError`, so a newer build's data is never rewritten;
- unparseable store → also read-only, and the file is left byte-identical.

Routes, all mounted behind the password gate (see `server/workspace/api.ts`):

| Route | Purpose |
| --- | --- |
| `GET /api/workspace` | whole snapshot plus `readOnly` / `readOnlyReason` |
| `GET /api/workspace/entities/:type` | one collection (`notes`, `tasks`, …) |
| `POST /api/workspace/entities/:type` | create; the server assigns `id`, `type`, `revision: 1`, `createdAt`, `updatedAt` |
| `PATCH /api/workspace/entities/:type/:id` | edit; requires `baseRevision` |
| `DELETE /api/workspace/entities/:type/:id` | soft delete; `?purge=true` removes permanently |
| `GET /api/workspace/entities/settings` | the single settings entity |
| `PATCH /api/workspace/entities/settings/settings` | edit settings; requires `baseRevision` |

Revision rules: `revision` starts at 1 and increases by one on every accepted
write. `PATCH` and `DELETE` must send the revision the client read —
`baseRevision` in the JSON body, or `?baseRevision=` for `DELETE`. A mismatch
returns `409` with `current` (the server's entity) so the client can merge
instead of clobbering. `id`, `type`, `revision`, `createdAt` and `updatedAt` are
stripped from client bodies, so an id or timestamp cannot be forged. A mutator
that throws mid-write (404 for a missing entity, 409 for a stale revision)
aborts before anything is persisted, so a failed request never bumps the store.

Entity ids are `<type>-<base36 timestamp>-<random hex>`; the type → collection
map lives in `server/workspace/entities.ts` and is keyed by the same names the
client uses.

---

## 4. Design constraints and invariants

- **Single user, single machine.** No accounts, CSRF protection, or rate
  limiting; an optional shared-password gate (`APP_PASSWORD`) guards all
  routes for LAN use, but it is a deterrent, not an identity system. Treat
  the backend as a local helper, not a public service.
- **Secrets never enter the browser.** The client only receives masked tokens,
  account names/IDs and scopes.
- **State split.** The schedule and its delivery state live on the backend
  (`<DATA_DIR>/posts.json`); the browser keeps a localStorage mirror and owns
  pure UI state. Tokens and media live on the backend. There is no database.
- **Workspace state is one versioned document, not many rows.** Notes, tasks,
  projects, planner blocks, events and bookings live in a single
  `<DATA_DIR>/workspace/workspace.json` snapshot written atomically. Entities
  are separate arrays inside it, so any cross-entity edit is one atomic write
  and links are derived from the arrays rather than stored twice.
- **OAuth state is single-use and durable.** Generated with `crypto.randomBytes(16)`,
  stored in a `Map` and mirrored to `.secrets/oauth-states.json` so `tsx watch`
  restarts do not break an in-flight flow.
- **Platform identity is derived at connect time**, not entered by users. Account
  fields in Settings are read-only.
- **Publishing is real, and it lives in the backend.** Instagram, Threads and
  TikTok are delivered by `server.ts`; a publish is only a `success` when the
  provider returned an id. Any change that implies new platform calls belongs
  in `server.ts` next to `publishOnePlatform()` — the frontend never talks to a
  provider directly.
- **The app process is not durable.** The Cloudflare tunnel runs as a systemd
  user service and survives reboot; `pnpm dev` on port 3000 does not. A stopped
  app leaves the tunnel up and pointing at nothing.

---

## 5. Build and deployment shape

- `pnpm build` → static `dist/` (frontend). `pnpm build:server` bundles the
  backend to `server.js` (esbuild, ESM, external packages) and `pnpm start`
  runs it.
- The dev topology assumes **one origin**: Vite (or a static host) must forward
  `/api`, `/auth` and `/gate` to Express. The repository does not include a
  production reverse proxy config.
- HTTPS is required by Meta and TikTok for non-localhost callbacks. The documented
  approach is a named Cloudflare Tunnel to `localhost:3000`
  (`docs/platform-setup.md`), with `APP_URL` set to the tunnel origin.
- Tunnel hostnames outside the hardcoded `allowedHosts` list are rejected by Vite
  until added to `vite.config.ts`.
- `.secrets/` and `.env*` (except `.env.example`) are git-ignored. `dist/`,
  `node_modules/`, `coverage/`, `*.log` are ignored as well. `.aistudio/` is
  ignored too.
