# 05 — Development, Configuration, Operations

Scope: getting the app running, environment variables, provider registration,
the HTTPS tunnel, manual verification and troubleshooting.

---

## 1. Prerequisites and install

- Node.js 20+ (the project was developed on Node 24).
- pnpm 12 (pinned via `packageManager` in `package.json`; `pnpm-lock.yaml` is
  checked in).
- No database, Docker, or external service is required beyond provider APIs.

```bash
pnpm install
cp .env.example .env        # Windows: copy .env.example .env
```

`.env` is git-ignored. Never commit it or `.secrets/`.

---

## 2. Environment variables

| Variable | Required for | Default / fallback | Notes |
| --- | --- | --- | --- |
| `APP_URL` | all OAuth | `http://localhost:3000` | Public origin used to build callback URLs. Must match provider dashboards exactly. |
| `META_APP_ID` | Facebook, IG-via-Page | — | App A (Facebook Login) |
| `META_APP_SECRET` | same | — | |
| `META_GRAPH_VERSION` | Meta/IG | `v26.0` in code | The running env wins over `.env.example` |
| `THREADS_APP_ID` | Threads | `META_APP_ID` | App B in the documented setup |
| `THREADS_APP_SECRET` | Threads | `META_APP_SECRET` | |
| `IG_APP_ID` | Instagram Login | `THREADS_APP_ID` → `META_APP_ID` | |
| `IG_APP_SECRET` | Instagram Login | `THREADS_APP_SECRET` → `META_APP_SECRET` | |
| `TIKTOK_CLIENT_KEY` | TikTok | — | The production app (Content Posting API) |
| `TIKTOK_CLIENT_SECRET` | TikTok | — | |
| `GOOGLE_CLIENT_ID` | YouTube | — | Google Cloud OAuth web client |
| `GOOGLE_CLIENT_SECRET` | YouTube | — | |
| `OAUTH_SERVER_PORT` | backend | `8787` | Vite proxy reads the same variable |
| `PUBLIC_MEDIA_BASE_URL` | publishing | `APP_URL` | Public HTTPS origin the platforms download media from. localhost is rejected — Meta curls the URL. |
| `RELATE_DATA_DIR` | media | `~/.local/share/RelateSocial` (Linux/XDG), `~/Library/Application Support/RelateSocial` (macOS), `%LOCALAPPDATA%\RelateSocial` (Windows) | Resolved against backend cwd |
| `GEMINI_API_KEY` | — | — | **Unused**; AI Studio scaffold residue |
| `DISABLE_HMR` | dev | unset | `true` disables HMR/file watching |
| `MEDIA_BROWSE_ROOTS` | library | unset | Folder browsing allowlist (`os.path.delimiter` separated). Unset = home folder + mounted volumes; when set, exactly those paths and nothing else. |
| `MEDIA_BROWSE` | library | `1` | `0`/`off`/`false`/`no` turns the folder browser off. Unset means on. |
| `MEDIA_BROWSE_REMOTE` | library | `0` | Only `1` lets another device (phone, tunnel) browse folders. |
| `MEDIA_PICKER_BACKEND` | library | `auto` | Pins the native folder picker to one backend (or `none` to disable it). |
| `FS_LIST_LIMIT` | library | `1000` | Max subfolders returned per listing. |
| `PUBLISH_JITTER_MINUTES` | publishing | `0` | Humanized scheduling: a due post is held a random 0..N minutes before publishing, so the platform timestamp is not exactly the scheduled minute. `0` = publish on time. |
| `PUBLISH_MAX_ATTEMPTS` | publishing | `3` | Retries with a 2/10/30 minute backoff. |
| `PUBLISH_VIDEO_TIMEOUT_MS` | publishing | `300000` (Instagram/Threads), `600000` (TikTok) | How long to wait for the platform to finish processing. |
| `SCHEDULE_TICK_SECONDS` | publishing | `20` | How often the scheduler looks for due posts. |
| `SCHEDULE_GRACE_MINUTES` | publishing | `120` | Publish late up to this many minutes, then mark the post failed. |
| `APP_PASSWORD` | access gate | unset | When set, every `/api` and `/auth` call needs the session cookie from the password screen (LAN deterrent, not internet-grade). `/gate/*`, `/api/gate/status` and `/api/public-media/*` stay exempt. |

`pnpm test` runs the backend route tests (`node --import tsx --test
tests/*.test.ts`, 104 cases). There is no frontend test harness — the React side is
verified by `pnpm lint` (`tsc --noEmit`) and `pnpm build`, plus manual
click-through.

Credential fallback chain matters: Instagram Login works with a Threads app or
even the Meta app if the scopes/use case exist; Threads works with Meta
credentials only if that app has the Threads use case.

---

## 3. Running

```bash
pnpm dev:server   # terminal 1 — http://localhost:8787
pnpm dev          # terminal 2 — http://localhost:3000
```

The app requires **both** processes for connections and universal media. The
frontend remains usable without the backend (local posts + IndexedDB media),
but nothing can publish.

Startup logs from the backend state the port, redirect base, media directory and
which credential sets are missing.

Open the app, click **API connections** in the sidebar, connect a platform, then
click **Test API Connection** on the same tab.

---

## 4. Provider registration (summary)

Full walkthrough with portal steps: [../platform-setup.md](../platform-setup.md).
The essential callback URLs for a local build:

| Provider | Portal redirect URI | Code route |
| --- | --- | --- |
| Facebook/Meta | `http://localhost:3000/auth/meta/callback` | `/auth/meta/*` |
| Threads | `https://redirectmeto.com/http://localhost:3000/auth/threads/callback` (HTTPS proxy for local HTTP) | `/auth/threads/*` |
| Instagram Login | `http://localhost:3000/auth/instagram/callback` | `/auth/instagram/*` |
| TikTok | `http://localhost:3000/auth/tiktok/callback` | `/auth/tiktok/*` |
| Google/YouTube | `http://localhost:3000/auth/google/callback` | `/auth/google/*` |

Scopes requested:

- Meta: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`,
  `instagram_basic`, `instagram_content_publish`, `business_management`,
  `read_insights`.
- Threads: `threads_basic`, `threads_content_publish`, `threads_delete`,
  `threads_manage_replies`.
- Instagram Login: `instagram_business_basic`, `instagram_business_content_publish`.
- TikTok: `user.info.basic`, `video.list`, `video.publish`, `video.upload`.
- Google: `youtube.readonly`, `youtube.upload`.

Account constraints:

- Meta/IG/TikTok/Google apps in development only work for accounts added as
  admins, developers, testers or sandbox target users.
- The IG professional account must be linked to an administered Facebook Page for
  the Page-based route; standalone IG Login avoids that requirement.
- Threads testers must accept the invite inside Threads.
- Google Workspace accounts may require admin OAuth approval.
- TikTok: the production app posts only to **private** accounts until its
  Content Posting API audit passes.

TikTok domain verification: the file `public/tiktok<token>.txt` (body
`tiktok-developers-site-verification=<token>`) must remain publicly served at
the site root. TikTok's verifier fetches it **with a trailing slash**;
`vite.config.ts` normalises `/tiktok<token>.txt/` back to `.txt` so the SPA
fallback does not answer with `index.html`.

---

## 5. Exposing the app over HTTPS

Meta and TikTok require HTTPS redirect URIs for non-localhost apps. The
documented workflow is a named Cloudflare Tunnel to the Vite server:

```bash
cloudflared tunnel login
cloudflared tunnel create relate-social
cloudflared tunnel route dns relate-social <subdomain>.<domain>
cloudflared tunnel run relate-social
```

Then:

1. Set `APP_URL="https://<subdomain>.<domain>"`.
2. Register `https://<subdomain>.<domain>/auth/<provider>/callback` in every
   provider dashboard. Threads uses the same HTTPS URL directly (no
   `redirectmeto.com` wrapper once `APP_URL` is HTTPS).
3. Keep **all three** processes alive: `dev:server`, `dev`, `cloudflared`.
4. Ensure the hostname is permitted by Vite `server.allowedHosts`
   (`.localtest.me`, `.trycloudflare.com`, `.internalc.my.id` are preconfigured).

The current deployment runs the connector as a systemd **user** service
(`relate-tunnel`, with `Linger=yes`) so it survives logout and reboot. The
**app** is not durable: `pnpm dev` on port 3000 is an ordinary process, and if
it stops the tunnel stays up but points at nothing.

`docs/platform-setup.md` documents the current named-tunnel deployment at
`https://relate.internalc.my.id`.

---

## 6. Manual verification checklist

Use this after any change touching OAuth, tokens, media or persistence:

**Backend**

- [ ] `GET /api/health` reports the expected `*Configured` booleans and
      `redirectBase`.
- [ ] `GET /api/connections` returns `{}` on a fresh install.
- [ ] Starting an unconfigured provider returns HTTP 400 with a config message.

**OAuth (per platform)**

- [ ] Connect opens a new tab and the provider consent screen shows the
      expected scopes.
- [ ] Callback page reports success and closes.
- [ ] Settings tab shows the connected account, masked token and scopes.
- [ ] `Test API Connection` returns the real identity.
- [ ] Disconnect removes the group from `/api/connections` and deletes the entry
      from `.secrets/connections.json`.
- [ ] Closing the login tab early produces the "nothing was stored" message.
- [ ] Restarting `dev:server` between start and callback still succeeds
      (`oauth-states.json`).

**Media**

- [ ] Upload an image and a video ≤ 1 GB; both appear in the library and on disk
      under `media/YYYY-MM-DD/`.
- [ ] Uploading the same filename twice produces `-1`.
- [ ] Unsupported extension returns 400; > 1 GB returns 413.
- [ ] List/file/delete endpoints work; deleting removes the file from disk.
- [ ] Stop the backend and reload: the library falls back to IndexedDB and the
      app still loads.
- [ ] Manifest export/import round-trips metadata.

**Calendar/composer**

- [ ] Create, edit, drag-reschedule, delete a post across all three views.
- [ ] Drop OS files onto a day/hour creates a prefilled post.
- [ ] Per-platform overrides appear in the simulator and card.
- [ ] Reload preserves posts (the backend schedule is the source of truth; the
      browser mirror catches up).
- [ ] Bulk campaign generates the expected dates for each cadence.

**Publishing**

- [ ] Manage posts → **Check** lists every pre-flight check and sends nothing.
- [ ] **Publish now** on a TikTok video post succeeds and the result carries a
      TikTok id and a permalink.
- [ ] **Publish now** on a post that also targets YouTube reports `skipped`
      for YouTube and does not claim success for it.
- [ ] `GET /api/publish/readiness` reports `publicReachable: true` while the
      tunnel is up (the probe hits `/api/gate/status`, so it still works with
      `APP_PASSWORD` set).
- [ ] `GET /api/publish/log` shows the phases of the last publish.

**Quality**

- [ ] `pnpm lint` passes.
- [ ] `pnpm test` passes.
- [ ] `pnpm build` succeeds and `pnpm preview` serves the SPA.
- [ ] Browser console has no new errors; network tab shows no failed
      `/api/*` or `/auth/*` calls.

---

## 7. Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| "OAuth backend is not running" in Settings | `dev:server` stopped | Start it; Vite proxies to `OAUTH_SERVER_PORT` |
| Popup blocked | Browser popup policy | Allow popups for the origin, click Connect again |
| "Missing environment configuration" (HTTP 400) | Empty app ID/secret for that provider | Fill `.env`, restart backend |
| Invalid Scopes (Facebook) | Wrong App ID or missing Facebook Login use case / app type | Use App A, enable the use case |
| "Given URL is not allowed" (Meta) | Redirect URI mismatch or missing App Domain | Register the exact `${APP_URL}/auth/meta/callback`; ensure App Domain matches |
| Threads error `1349245` | Account did not accept tester invite | Accept in the Threads app; retry |
| Threads redirect rejected | `redirectmeto.com` URI not registered, or browser blocked the proxy | Register it exactly; try the HTTPS tunnel instead |
| Instagram "Insufficient Developer Role" | Account is not an IG tester | Add it in App roles and accept |
| Instagram list empty (Page route) | No IG professional account linked to an administered Page | Link the account or use standalone Instagram Login |
| TikTok `non_sandbox_target` | Account not in Sandbox target users, or production keys used | Add target user; use sandbox keys |
| TikTok `scope_permission_missed` | Scope not enabled in the developer portal | Enable it, reconnect |
| TikTok `unaudited_client_can_only_post_to_private_accounts` | The Content Posting API audit has not passed | Switch the TikTok account to private and publish again; posts stay private until the audit passes |
| TikTok `url_ownership_unverified` | The media domain is not registered/verified in the TikTok app | Add the domain under Products → URL Properties and verify it — or publish the video instead (no public link needed) |
| TikTok "we couldn't find your verification signature" | The verifier fetched the file with a trailing slash and Vite's SPA fallback answered with `index.html` | `vite.config.ts` normalises `/tiktok<token>.txt/` → `.txt`; restart the dev server and confirm the file is in `public/` |
| "Invalid or expired OAuth state" | Callback replayed, `APP_URL` changed mid-flow, or state file removed | Restart the flow from Connect |
| Meta "session has been invalidated" | Consent revoked or token expired | Reconnect; Meta tokens are not refreshed |
| Google `invalid_rapt` | Workspace OAuth not approved | Admin approval or use a personal account |
| Media library empty after starting the backend | `serverMode` probe was cached as false at page load | Wait 10 s (the probe retries) or reload the page |
| Media thumbnails in old posts broken | The post was saved while the backend was down, so it kept a Blob URL | See 04 §6 / 06 recipe; re-upload or re-select the media from the library |
| Upload 400 "Unsupported file type" | Missing/unsupported extension, or no filename | Send a name ending in an allowed extension |
| Upload 413 | File over 1 GB | Reduce or split the file |
| Vite "Blocked request… host not allowed" | New tunnel domain | Add it to `server.allowedHosts` |
| Connection times out after 90 s | Provider error in the login tab, wrong redirect, untested account | Read the login tab error; fix provider config |
| `pnpm lint` fails after edits | TypeScript contract broken | Fix types; `tsc --noEmit` is the only static gate |

---

## 8. Testing and quality gates

- **Automated tests exist** for the backend routes: `pnpm test` runs
  `node --import tsx --test tests/*.test.ts` (104 cases across 9 files). There is
  no Vitest/Jest/Playwright config and no frontend test harness.
- `pnpm lint` = `tsc --noEmit`; tsconfig has `strict` unset (so it is not
  strict), `skipLibCheck: true`, `moduleResolution: bundler`, `noEmit: true`.
- No ESLint, Prettier, CI workflow, Husky hooks, or commit linting.
- `pnpm build` is the frontend compile check; it does not type-check (Vite
  transpiles only). Run `lint` explicitly.
- New HTTP tests must pin `APP_PASSWORD=''` before importing the server —
  dotenv reads the developer's `.env`, and a live gate password breaks every
  HTTP test suite.
- Manual browser verification is expected for every UI change; the simulator and
  OAuth flows cannot be meaningfully validated by types alone.

---

## 9. Deployment notes

- `pnpm build` emits static assets to `dist/`; `public/` (including the TikTok
  verification file and the legal pages) is copied as-is.
- `pnpm build:server` bundles the backend to `server.js` (esbuild, ESM,
  external packages); `pnpm start` runs it. Keep `APP_URL`/provider credentials
  in its environment.
- The SPA and backend are assumed to share an origin. Serve `dist/` behind a
  reverse proxy that forwards `/api`, `/auth` and `/gate` to the backend. No
  CORS headers are configured, so splitting origins requires changes.
- Use HTTPS in front of both; `APP_URL` must be the public HTTPS origin.
- The backend is single-user and unauthenticated by default: do not expose it to
  an untrusted network. `APP_PASSWORD` adds a password gate, but it is a
  deterrent, not an identity system.
- The backend has no graceful shutdown, logging pipeline, health check beyond
  `/api/health`, or process manager configuration.
- The public tunnel is the only durable piece of the deployment (systemd user
  service `relate-tunnel`). The app processes are not supervised.
- `pnpm clean` deletes `dist/` and `server.js`.
