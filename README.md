# Relate Social — Multi-Platform Social Scheduler & Calendar

A visual drag-and-drop social media calendar with per-platform customization, a
universal media library, and **real OAuth connections** to Instagram, Facebook,
Threads, TikTok and YouTube. Preview every post through authentic in-app device
simulators before scheduling.

> **Publishing is real for Instagram, Threads and TikTok.** The backend creates the
> media container, waits for the platform to finish processing, publishes, and
> records the post id, permalink, or the provider's exact error in
> `<data dir>/logs/publish.jsonl`. A scheduler publishes at the scheduled time
> (backend local clock, 2-hour late grace, 3 retries with backoff), optionally
> delayed by a random `PUBLISH_JITTER_MINUTES` window so timestamps are not
> exactly on the minute. "Publish
> now" sends immediately. YouTube and Facebook pages are still
> schedule-only — the app never pretends to have posted to them.
>
> Two prerequisites for a live publish: the media file must sit in shared
> storage (uploaded through the app or picked from the local library), and
> `PUBLIC_MEDIA_BASE_URL`/`APP_URL` must point at a public HTTPS address,
> because Meta and TikTok photos download the file themselves. TikTok **video**
> is exempt — it is streamed straight to TikTok's upload endpoint. See
> [docs/platform-setup.md](docs/platform-setup.md) for the tunnel setup and the
> "API access blocked" error.

> **Working on this repo (human or AI)?** Start with the
> [repository knowledge base](docs/knowledge-base/README.md) — architecture,
> backend/OAuth internals, frontend flows, data contracts, known gaps and recipes.

---

## Features

- **Calendar views** — month / week / day, drag-and-drop scheduling.
- **Unified composer** — one caption + hashtags, per-platform overrides, media attachments.
  Threads also publishes **Text Threads** (channel format "Text Thread") — no file needed,
  and they work even without a public media URL; other channels still require media.
- **Bulk campaign builder** — schedule a series across platforms in one pass.
- **Device simulators** — see how a post renders on Instagram, Facebook, Threads, TikTok and YouTube.
- **Universal media library** — files stored on disk outside the project, organized by
  `YYYY-MM-DD` folders and shared across every browser/port/build.
- **Local folder scanner** — browse the machine's folders in the app, use the native OS folder picker, or paste a path
  (Windows, macOS, Linux) and browse subfolders and media in place (files are never
  copied or moved). The grid has type filters and sort controls.
- **Media preview** — click any asset for a full-size lightbox with metadata, video
  playback and arrow-key navigation; videos get generated poster thumbnails in the grid.
- **Cached thumbnails** — images are resized once with `sharp` and cached as WebP on
  disk, so large folders never load full-resolution files into the grid.
- **Live platform connections** — OAuth login, server-side token exchange, automatic
  refresh (TikTok / YouTube / Threads / Instagram Login) and a real "Test API
  Connection" handshake.
- **Multiple Instagram accounts** — connect several Instagram Login accounts, switch
  the active one in Settings, and pick a specific account per post in the composer.
- **Real publishing** — Instagram, Threads and TikTok posts are actually delivered
  by the backend (see [Publishing](#publishing)).

## Architecture

```
Browser (React + Vite :3000)
   │  /api/*  and  /auth/*  and  /gate/*  (Vite dev proxy)
   ▼
OAuth backend (Express, server.ts, :8787)
   ├─ Meta Graph API v26          (Facebook Pages + Instagram via Page)
   ├─ Instagram API               (Instagram Login, graph.instagram.com)
   ├─ Threads API                 (graph.threads.net)
   ├─ TikTok Open API v2          (OAuth 2.0 + PKCE, Content Posting API)
   └─ YouTube Data API v3         (Google OAuth 2.0)
        │
        ├─ .secrets/connections.json      tokens (git-ignored, never sent to the browser)
        └─ <data dir>/media/YYYY-MM-DD/…  media files
```

- App secrets stay **only** in the backend (`.env` + disk); the UI receives masked tokens.
- OAuth pops open in a **new tab**; the app detects success, cancel (tab closed),
  or timeout and reports the outcome.
- Meta requires HTTPS callbacks; see [Exposing the app over HTTPS](#exposing-the-app-over-https).

## Getting started

**Requirements:** Node.js 20+ (developed on Node 24) and pnpm 12 (pinned via `packageManager`).
Video conversion ships with the app: `@ffmpeg-installer/ffmpeg` + `@ffprobe-installer/ffprobe`
bundle the binaries per platform, so no system ffmpeg install is needed (a system `ffmpeg` is
used as fallback only).

```bash
pnpm install
cp .env.example .env        # Windows: copy .env.example .env
# fill in the platform credentials (see docs/platform-setup.md)
pnpm dev:server             # terminal 1 — OAuth backend on :8787
pnpm dev                    # terminal 2 — Vite on :3000
```

Open the app → sidebar **API connections** → connect a platform → **Test API Connection**.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `APP_URL` | Public base URL used to build OAuth callbacks (`http://localhost:3000` or your HTTPS tunnel) |
| `META_APP_ID` / `META_APP_SECRET` | Meta app with Facebook Login (Pages + Instagram via Page) |
| `META_GRAPH_VERSION` | Graph API version (default `v26.0`) |
| `THREADS_APP_ID` / `THREADS_APP_SECRET` | Meta app with the Threads API (falls back to `META_*`) |
| `IG_APP_ID` / `IG_APP_SECRET` | App with Instagram Login (falls back to `THREADS_*`) |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET` | TikTok app credentials (production app; sandbox keys only while testing) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth client for YouTube |
| `OAUTH_SERVER_PORT` | Backend port (default `8787`) |
| `PUBLIC_MEDIA_BASE_URL` | Public HTTPS origin the platforms download media from (falls back to `APP_URL`) |
| `RELATE_DATA_DIR` | Optional override for the media/data directory |
| `APP_PASSWORD` | Optional password gate in front of the whole app (see [Security notes](#security-notes)) |

Full registration walkthrough — including redirect URIs and tester roles — is in
[docs/platform-setup.md](docs/platform-setup.md).

## Scripts

| Script | Description |
| --- | --- |
| `pnpm dev` | Vite dev server on `:3000` (proxies `/auth`, `/api` and `/gate` to the backend) |
| `pnpm dev:server` | OAuth backend with auto-reload (`tsx watch server.ts`) |
| `pnpm build` | Production build of the frontend |
| `pnpm build:server` | Bundle the backend to `server.js` (esbuild, ESM) |
| `pnpm start` | Run the bundled backend (`node server.js`) |
| `pnpm preview` | Preview the production build |
| `pnpm lint` | TypeScript type check (`tsc --noEmit`) |
| `pnpm test` | Backend route tests (`node --import tsx --test tests/*.test.ts`) |
| `pnpm clean` | Remove `dist/` and `server.js` |

`server.js` is a build artifact: `pnpm build:server` generates it, it is
git-ignored, and production runs it with `pnpm start`. Edit `server.ts` and the
`server/` modules, never the bundle.

## Backend layout

`server.ts` is the entry point: express setup, middleware order, router mounts
and the listen block. The rest lives under `server/`:

| Module | Responsibility |
| --- | --- |
| `config.ts` | Environment, app credentials and data paths |
| `store.ts` | `connections.json` and in-flight OAuth state |
| `logger.ts` | `logDetail` and the publish audit log |
| `gate.ts` | LAN password gate and its endpoints |
| `oauth.ts` | Meta, TikTok, Google, Threads and Instagram sign-in flows plus token refresh |
| `media.ts` | Date-folder storage, sharp thumbnails, ffmpeg remux and range streaming |
| `library.ts` | Library roots, device imports and library read routes |
| `fs.ts` | Folder browsing, native picker backends and the pick-folder route |
| `paths.ts` | Path containment helpers |
| `request.ts` | Loopback-origin check |
| `posts.ts` | Post shape, platform keys and the posts store |
| `public-media.ts` | Signed public media URLs and media resolution |
| `graph.ts` | Caption assembly and the Instagram/Threads publishers |
| `tiktok.ts` | TikTok publisher and error mapping |
| `publisher.ts` | Publish orchestration, retries and the scheduler |
| `posts-api.ts` | `/api/posts` and `/api/publish` routes |
| `api.ts` | Health, connections, verify and disconnect routes |

## Data locations

The data directory follows the platform convention: `~/.local/share/RelateSocial`
on Linux (XDG), `~/Library/Application Support/RelateSocial` on macOS and
`%LOCALAPPDATA%\RelateSocial` on Windows. Set `RELATE_DATA_DIR` to override it.

| What | Where |
| --- | --- |
| OAuth tokens | `.secrets/connections.json` (git-ignored, file mode 600) |
| In-flight OAuth state | `.secrets/oauth-states.json` |
| Media files | `<data dir>/media/YYYY-MM-DD/` |
| Imported device folders | `<data dir>/imports/<collection>/<path>` |
| Scanned folder list | `<data dir>/library-roots.json` |
| Thumbnail cache | `<data dir>/thumbnails/` (safe to delete; regenerated on demand) |
| Browser-playable video cache | `<data dir>/streams/` (created by ffmpeg when a clip needs remuxing; safe to delete) |
| Live schedule | `<data dir>/posts.json` |
| Publish audit log | `<data dir>/logs/publish.jsonl` |
| Browser mirror of the schedule | `localStorage` (`relate_social_scheduled_posts_v2`) |
| Media fallback (without backend) | IndexedDB `RelateSocialMediaDB` |

Media endpoints: `GET /api/storage/info`, `GET /api/storage/media/dates`,
`GET /api/storage/media?date=YYYY-MM-DD`, `GET|POST|DELETE /api/storage/media`,
`GET /api/storage/thumbnail?date=YYYY-MM-DD&name=<file>&w=480`.
Only folders named `YYYY-MM-DD` are scanned; uploads are limited to
jpg/jpeg/png/webp/gif/mp4/webm/mov up to 1 GB.

Folder browsing endpoints: `GET /api/fs/dirs` (lists one folder, scoped to the
browse roots), `GET /api/fs/folder-picker` (reports whether this computer has
a native folder dialog).

Post & publish endpoints (the live schedule is `posts.json` on the server):
`GET /api/posts`, `GET|PUT|DELETE /api/posts/:id`, `POST /api/posts` (single
creation — accepts inline base64 media for small files and `publish: true` to
deliver immediately instead of waiting for the scheduled time),
`POST /api/posts/sync` (bulk import of browser-held posts),
`POST /api/posts/:id/publish|unpublish|validate|reset-platform|refresh-links`,
`GET /api/publish/log`, `GET /api/publish/readiness`.
Status semantics to know (especially as an API client): **Instagram, Threads and
TikTok** are sent by this build. YouTube and Facebook pages are not — a post
whose targets are all other platforms is rejected outright when created with
`publish: true` (400), and if it publishes anyway (scheduled or mixed targets),
every platform records `skipped` and the overall status becomes **`failed` —
meaning "all platforms skipped", not "a transient error"; retrying will not
help.** Check `results[platform].status` to tell the two apart.
Full request/response shapes for every route: [`docs/openapi.yaml`](docs/openapi.yaml).

Local folder endpoints: `GET|POST /api/library/roots`, `DELETE /api/library/roots/:id`,
`GET /api/library/list?root=<id>&path=<relative>`, `GET /api/library/file?root=<id>&path=<relative>`(range requests supported for video), `GET /api/library/thumbnail?root=<id>&path=<relative>&w=480`,
`GET /api/library/video-thumbnail?root=<id>&path=<relative>&w=480&t=<seconds>`,
`GET /api/library/stream?root=<id>&path=<relative>` (browser-playable copy; `202` while converting),
`GET /api/library/stream/status?root=<id>&path=<relative>` (`original` | `converting` + `percent` | `ready` | `failed`),
`POST /api/library/pick-folder` (opens the native folder dialog on the machine running the
backend). Device folder import: `POST /api/imports?collection=<name>&path=<relative path>`
(raw bytes; files land in `<DATA_DIR>/imports/<collection>/<path>` and the collection is
auto-registered as a library root), `GET /api/imports` (collection summaries),
`GET /api/imports/files` (flattened media list — merged into the **Stored** tab, because
imported media is server-held data) and `DELETE /api/imports?collection=&path=` (one file).
Access gate:
`POST /gate/login`, `GET /api/gate/status` (both exempt from the gate itself, as is
`GET /api/public-media/*` — platform servers fetch those without a session). The same `thumbnail` / `video-thumbnail` / `stream` / `stream/status` set exists under `/api/storage/*`.

How the two library tabs divide work across devices: **Stored** lists everything the
server physically holds — uploads in the date folders plus all imported collections —
and is identical on every device. **Local Folders** browses the accessing device's own
situation: on the computer running the app it shows that machine's indexed folders; on
any other device it offers "Import folder from this device" instead, because the
server's private folders stay private and the phone's own files can only reach the
library by being copied up.

Clips that Chrome cannot decode are converted once and cached in
`<data dir>/streams/`: HE-AAC / xHE-AAC audio is remuxed to AAC-LC (this is
what makes the player's volume control usable), and HEVC/other video is re-encoded to H.264.
Conversion runs in the background — `GET .../stream` answers `202 converting` right away and
`GET .../stream/status` reports progress, so the preview shows "Converting for playback · %"
instead of timing out through the dev proxy or the tunnel. The backend logs which ffmpeg it
picked at startup.

## Publishing

Three channels are delivered for real. The others are scheduled and recorded as
`skipped`, never as a fake success.

| Channel | How it is delivered | Needs a public URL? | Deletable afterwards? |
| --- | --- | --- | --- |
| Instagram | Container → wait for `FINISHED` → `media_publish` → permalink | Yes | Yes |
| Threads | Container (text, image, video, carousel) → publish | Only for media posts | Yes, with the `threads_delete` scope |
| TikTok (video) | `POST /v2/post/publish/video/init/` → chunked `PUT` of the file from disk (16 MB chunks) → poll `POST /v2/post/publish/status/fetch/` until `PUBLISH_COMPLETE` | **No** | **No** — the Content Posting API has no delete endpoint |
| TikTok (photo) | `POST /v2/post/publish/content/init/` with `media_type: PHOTO`, `post_mode: DIRECT_POST`; TikTok pulls the images from the app's signed links | Yes | **No** |

- A publish is only reported as `success` when the platform returned an id.
  TikTok results carry the `publish_id`; the permalink is built from the
  published post id.
- TikTok limits enforced before sending: video title ≤ 2200 characters, photo
  title ≤ 90, photo description ≤ 4000, JPEG and WebP only for photos, 1080p
  maximum, 4 GB maximum, and the account's own
  `max_video_post_duration_sec` (checked with the existing ffprobe path).
- TikTok API errors are translated into plain sentences by the server — for
  example `unaudited_client_can_only_post_to_private_accounts`,
  `url_ownership_unverified` and `video_pull_failed`.
- "Remove from platforms" deletes the Instagram and Threads copies and says
  plainly that TikTok cannot be deleted through this app.
- Until the TikTok app passes its Content Posting API audit, TikTok only lets
  the app post to **private** accounts and the published posts stay private
  (`unaudited_client_can_only_post_to_private_accounts`).

Manage posts → **Check** runs every pre-flight check — media on shared storage,
the public download URL, the account, the caption length — without sending
anything. `GET /api/publish/readiness` reports the same verdict for the public
address and the scheduler.

## Exposing the app over HTTPS

Meta and TikTok require HTTPS redirect URIs. This deployment publishes at
`https://relate.internalc.my.id` through a named
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
(`relate-social`) that forwards to the local Vite server:

```bash
cloudflared tunnel login
cloudflared tunnel create relate-social
cloudflared tunnel route dns relate-social <your-subdomain>.<your-domain>
cloudflared tunnel run relate-social
```

Then set `APP_URL="https://<your-subdomain>.<your-domain>"` and register
`https://<your-subdomain>.<your-domain>/auth/<provider>/callback` in each provider's
dashboard. Keep the backend, Vite and the tunnel running while testing.

The tunnel is the durable part. It runs as a systemd **user** service
(`relate-tunnel`) with `Linger=yes`, so it survives logout and reboot — see
[docs/platform-setup.md §5](docs/platform-setup.md) for the unit file. The app
itself (`pnpm dev` on port 3000) is **not** durable: if that process stops the
tunnel stays up but points at nothing.

The readiness probe checks `/api/gate/status` — a path the password gate always
lets through — so `publicReachable` can become true while `APP_PASSWORD` is set.

## Keyboard shortcuts

The shortcut layer is idle while you are typing in a field or a dialog is open.

| Key | Action |
| --- | --- |
| `m` / `w` / `d` | Month / week / day view |
| `←` / `→` | Previous / next period |
| `t` | Jump to today |
| `n` | New post at today |
| `l` | Media library |
| `b` | Bulk campaign |
| `s` | API connections |
| `Tab` | Move focus |
| `Enter` | Activate the focused item |
| `Esc` | Close the topmost dialog |
| `?` | Shortcut help |

## Security notes

- Never commit `.env`, `.secrets/`, or tunnel credentials — all are git-ignored.
- The Vite dev server denies `.env*`, `.secrets/**` and `server.ts` over HTTP
  (`server.fs.deny`); before this they were plain 200 responses on the LAN.
  Other project files (docs, source) are still readable from the dev server —
  that is inherent to dev mode; serve `pnpm build` output through the backend
  for anything beyond a trusted network.
- Set `APP_PASSWORD` in `.env` to require a password before any device (other
  laptops, phones, anything reaching the port) can use the app. Sessions last
  30 days; changing the password invalidates them. Over plain HTTP this deters
  casual access only — it is not protection over the internet.
  Gate-exempt paths are `/gate/*`, `/api/gate/status` and `/api/public-media/*`;
  the signed media links have to stay open because Meta and TikTok fetch them
  without a session. Static files under `public/` are served by Vite and are
  public — that is how the TikTok domain-verification file and the legal pages
  stay reachable for auditors.
- The frontend only ever sees masked tokens; all secret-bearing calls happen in `server.ts`.
- OAuth `state` values are persisted server-side and consumed once.
- Disconnect from the settings modal deletes the stored tokens on the backend.

## Legal pages

`public/terms-of-service.html` and `public/privacy-policy.html` are plain-language
pages linked from the TikTok app listing. They state that data is stored
locally, what goes to TikTok/Meta/Cloudflare, how the signed media links
behave, that the app sets no analytics or tracking cookies, and that TikTok
offers no way to delete a published post. There is no public email address —
the contact line points back at the app and the operator of
`relate.internalc.my.id`.

## Demo video pipeline

The TikTok audit demo is produced from the **real** UI, not a mock:

- `video/capture/capture-demo.ts` drives the public site through the tunnel
  with Puppeteer (system Chromium) and screenshots the actual application. It
  generates the 1080×1920 demo clip with ffmpeg when the file is missing, and
  it asserts that only TikTok is selected before it ever publishes. The default
  run is a safe dry run; `DEMO_PUBLISH=1` performs a real publish.
- `video/src/*` is a Remotion v4 composition (1920×1080, 30 fps) that renders
  the captured screens with captions and an end card.

```bash
cd video && npx remotion render src/index.ts TikTokDemo out/tiktok-demo.mp4 \
  --codec h264 --browser-executable=/usr/bin/chromium \
  --public-dir=$PWD/public --public-path=
```

Output: `video/out/tiktok-demo.mp4`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Invalid Scopes" from Facebook | Wrong App ID, or the app lacks the Facebook Login use case / Business type |
| "Given URL is not allowed" | Redirect URI mismatch or missing App Domain (`Settings → Basic`) |
| Threads `1349245` | The account must accept the Threads tester invite |
| Instagram `Insufficient Developer Role` | Add the IG account as an Instagram tester and accept the invite |
| TikTok `non_sandbox_target` | Add the account under Sandbox → Target users, use sandbox client keys |
| TikTok `unaudited_client_can_only_post_to_private_accounts` | The app has not passed the Content Posting API audit yet — switch the TikTok account to private, then publish again |
| TikTok `url_ownership_unverified` | The media domain is not registered under the TikTok app's **Products → URL Properties**; add `relate.internalc.my.id` and verify it (TikTok photos only — video uploads need no domain) |
| TikTok "we couldn't find your verification signature" | The verification file was fetched with a trailing slash and Vite's SPA fallback answered with `index.html`; `vite.config.ts` normalises `/tiktok<token>.txt/` back to `.txt` |
| `Invalid or expired OAuth state` | Restart the flow after backend reload |
| Media not visible | Backend must be running; otherwise the app falls back to IndexedDB |
| Thumbnails missing / full-size images in the grid | Run `pnpm install` (installs `sharp`) and restart the backend; check the thumbnail cache folder is writable |
| Native folder picker does not open on Linux | Install `zenity` or `kdialog`; paste the folder path as a fallback |
| Volume control greyed out in the preview | The clip uses HE-AAC/xHE-AAC audio, which Chrome cannot decode. The backend converts it on first play — check `pnpm dev:server` logs `video conversion: bundled ffmpeg`; if it says disabled, run `pnpm install` and restart |
| "This video could not be played" for an HEVC clip | The browser cannot decode HEVC; open the clip again so `/api/library/stream` can produce the cached H.264 copy (large files take longer) |
