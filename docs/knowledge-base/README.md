# Relate Social — Repository Knowledge Base

> Master entry point for AI agents and developers working on this repository.
> Source of truth is always the code. This knowledge base was reviewed against
> the working tree on 2026-11-06.

---

## 1. What this project is

**Relate Social** is a single-page social-media **planner and calendar** for five
channels — Instagram, Facebook, Threads, TikTok and YouTube. It provides:

- Month / week / day calendar views with drag-and-drop scheduling.
- A unified composer with one base caption plus per-platform overrides.
- A bulk campaign generator that turns a batch of media into a drip series.
- A universal, disk-backed media library (1 GB per file, date folders).
- A device simulator that renders posts in native-looking channel chrome.
- **Real OAuth connections** to all five platforms, with server-side token
  storage, automatic refresh where supported, and a live "Test API Connection"
  handshake.

**Publishing is real for Instagram, Threads and TikTok** (container → publish →
permalink, unpublish deletes the platform copy where the platform allows it, a
scheduler delivers due posts and retries failures with backoff). TikTok video is
uploaded byte-for-byte from disk (no public URL needed); TikTok photos are
`PULL_FROM_URL`-only and need the tunnel plus a verified domain. YouTube and
Facebook Page are schedule-only: results record `skipped`, and both publish
entry points refuse posts that target nothing but unsupported platforms. See
[06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md) §1 for the
full picture, and [`../openapi.yaml`](../openapi.yaml) for every route.

The app began as an AI Studio scaffold (`metadata.json`, `.aistudio/`,
`index.html`, `src/main.tsx`) and was extended with the Express OAuth/media
backend in `server.ts`.

---

## 2. Status at a glance

| Area | Status | Notes |
| --- | --- | --- |
| Calendar UI (month/week/day) | Implemented | Local state only; no date library |
| Drag & drop rescheduling | Implemented | HTML5 DnD, post ID in `application/x-relate-post` |
| Drag & drop media from OS | Implemented | Creates a prefilled scheduled post |
| Unified composer | Implemented | Base content + per-platform overrides |
| Bulk campaign builder | Implemented | One post per media item on a cadence |
| Universal media library | Implemented | Backend disk storage, IndexedDB/localStorage fallback |
| OAuth connect (5 tabs / 5 flows) | Implemented | Meta, Threads, Instagram Login, TikTok, Google |
| Live connection verification | Implemented | `/api/verify/:platform` calls real APIs |
| Automatic token refresh | Partial | TikTok, YouTube, Threads, Instagram Login; **not Meta** |
| Real publishing | **Implemented for Instagram, Threads + TikTok** | Scheduler, retries, unpublish, publish log; YouTube/Facebook record `skipped`. TikTok video needs no public URL; TikTok photo does. |
| Background scheduling/jobs | **Implemented** | `posts.json` is the live schedule; scheduler in `server.ts` |
| Authentication/authorization | Optional | `APP_PASSWORD` gate (session cookie) for LAN use; no real accounts — see gap #22 |
| Public access | Implemented | Cloudflare named tunnel (`relate-social`) → `localhost:3000`, run as a systemd **user** service (`relate-tunnel`) with `Linger=yes` |
| Legal pages | Implemented | `public/terms-of-service.html`, `public/privacy-policy.html` — linked in the TikTok app listing |
| Audit demo video | Implemented | `video/capture/capture-demo.ts` (Puppeteer, real UI) + Remotion composition → `video/out/tiktok-demo.mp4` |
| Tests / CI | **104 `node:test` cases** | `pnpm test`; no CI workflow yet. One case needs a display (`WAYLAND_DISPLAY`) and skips by default |
| Production server build | **Implemented** | `pnpm build:server` → `server.js`, run with `pnpm start` |
| Analytics / metrics | Simulated | Random values stored in localStorage |

---

## 3. Quick start

Requirements: Node.js 20+ (developed on Node 24) and pnpm 12 (pinned via
`packageManager`).

```bash
pnpm install
cp .env.example .env        # Windows: copy .env.example .env
# fill platform credentials — see ../platform-setup.md

pnpm dev:server             # terminal 1 — Express on :8787
pnpm dev                    # terminal 2 — Vite on :3000
```

Open <http://localhost:3000> → sidebar **API connections** → connect a platform →
**Test API Connection**.

Scripts:

| Script | Behaviour |
| --- | --- |
| `pnpm dev` | Vite dev server on `:3000`, host `0.0.0.0`, proxies `/auth` + `/api` + `/gate` to `:8787` |
| `pnpm dev:server` | `tsx watch server.ts` (Express OAuth + media backend) |
| `pnpm build` | `vite build` (frontend only → `dist/`) |
| `pnpm build:server` | `esbuild server.ts --bundle --platform=node --format=esm` → `server.js` |
| `pnpm start` | Runs the bundled backend (`node server.js`) |
| `pnpm preview` | Serves the built frontend |
| `pnpm lint` | `tsc --noEmit` (type check; no ESLint configured) |
| `pnpm test` | `node --import tsx --test tests/*.test.ts` (104 cases) |
| `pnpm clean` | Removes `dist/` and `server.js` |

Full setup, provider portal configuration and the HTTPS tunnel are documented in
[../platform-setup.md](../platform-setup.md) and in [05-development.md](./05-development.md).

---

## 4. System topology

```
Browser — React 19 SPA (Vite dev server :3000)
   │
   │  same-origin requests:
   │    /api/*   → storage, connections, verify, disconnect, posts, publish
   │    /auth/*  → OAuth start + callback (new tab)
   │    /gate/*  → password gate
   │  proxied by Vite (vite.config.ts) to :8787
   ▼
Express OAuth backend — server.ts (:8787)
   ├─ Meta Graph API            facebook.com / graph.facebook.com
   │    Facebook Pages + Instagram via Page
   ├─ Instagram API             instagram.com / api.instagram.com / graph.instagram.com
   │    Standalone "Instagram Login" flow
   ├─ Threads API               threads.net / graph.threads.net
   ├─ TikTok Open API v2        tiktok.com / open.tiktokapis.com  (OAuth 2.0 + PKCE)
   │    Content Posting API — direct post (video upload, photo pull)
   └─ YouTube Data API v3       accounts.google.com / oauth2.googleapis.com / googleapis.com
        │
        ├─ .secrets/connections.json     tokens (git-ignored, 0600)
        ├─ .secrets/oauth-states.json    in-flight PKCE/state (survives tsx watch)
        └─ <DATA_DIR>/media/YYYY-MM-DD/  uploaded media files
```

Key consequence: **OAuth redirect URIs point at `APP_URL` (the Vite origin,
usually `:3000`), never at `:8787`.** The callback hits Vite and is proxied to
Express. See [01-architecture.md](./01-architecture.md).

---

## 5. Repository map

| Path | Role |
| --- | --- |
| `server.ts` | Entire backend: config, OAuth flows, token refresh, verify, media API, publishing, scheduler (≈4.7k lines) |
| `src/App.tsx` | Application shell, post state, filtering, modal orchestration, drop handling |
| `src/main.tsx` | React root |
| `src/types/index.ts` | All shared domain types (including `PlatformPublishResult`) |
| `src/constants/platforms.ts` | Platform capabilities, brand palette, limits, 1 GB cap |
| `src/utils/mediaUtils.ts` | File validation, dimension/duration probing, `MediaItem` creation |
| `src/utils/mediaStorage.ts` | Server-disk ↔ IndexedDB ↔ localStorage media persistence |
| `src/utils/postApi.ts` | Typed client for the post/publish API (`fetchPosts`, `startPublish`, `pollUntilSettled`, …) |
| `src/utils/explainError.ts` | Turns raw provider/backend error strings into a headline + actionable steps |
| `src/components/Sidebar.tsx` | Left rail: calendar/manager/library/bulk entries, outlet filters, API connections |
| `src/components/CalendarToolbar.tsx` | Status tabs, platform counts, format filter, caption/tag search |
| `src/components/DateBar.tsx` | Date navigation and the month/week/day switch |
| `src/components/Calendar/` | `MonthView`, `WeekView`, `DayView`, `PostCard` |
| `src/components/Composer/UnifiedComposerModal.tsx` | Main post editor with per-platform overrides |
| `src/components/BulkUpload/BulkCampaignModal.tsx` | Batch media → cadence-based series |
| `src/components/MediaLibrary/MediaLibraryModal.tsx` | Library browser, upload, delete, JSON manifest, folder browser |
| `src/components/PostManager/` | `PostManagerModal` (delivery state, Check / Publish now / Remove from platforms) and `PostDetailModal` (per-channel results, activity log) |
| `src/components/DeviceSimulator/` | Post detail modal + five native channel mockups |
| `src/components/Settings/ApiSettingsModal.tsx` | OAuth connect/test/disconnect UI |
| `src/components/PlatformIcon.tsx` | Inline SVG brand icons |
| `src/index.css` | Tailwind v4 import, base typography, `.relate-card` helper |
| `docs/platform-setup.md` | Provider app registration walkthrough |
| `public/tiktok*.txt` | TikTok developer URL-verification files (must stay public) |
| `public/terms-of-service.html`, `public/privacy-policy.html` | Legal pages linked in the TikTok app listing |
| `public/assets/aistudio/…md` | AI Studio design-system seed (colors/typography/card spec) |
| `docs/ui-ref/` | PowerCal `.figcraft` UI reference (brand, foundations, components, desktop, mobile, flow) — read `docs/ui-ref/README.md` before using it |
| `video/capture/capture-demo.ts` | Puppeteer capture of the real UI for the TikTok audit demo |
| `video/src/` | Remotion v4 composition (`TikTokDemo`, 1920×1080 @ 30 fps) |
| `.env.example` | Documented environment variables |
| `vite.config.ts` | React + Tailwind plugins, proxy, allowed tunnel hosts, HMR switch, TikTok verification trailing-slash fix |
| `metadata.json` | AI Studio app metadata (includes an unused Gemini capability flag) |

---

## 6. Core concepts

| Term | Meaning |
| --- | --- |
| **Platform tab** | One of `instagram`, `facebook`, `threads`, `tiktok`, `youtube`. |
| **Connection group** | Backend key that owns a token: `meta` (Facebook), `instagram` (standalone IG Login), `threads`, `tiktok`, `youtube`. Facebook and Instagram-via-Page share `meta`; standalone IG uses `instagram`. |
| **ScheduledPost** | The persisted planning unit. One post targets many platforms and may carry a `platformOverrides` entry per platform. |
| **Platform override** | Per-channel caption, hashtags, time, format, plus IG first comment / TikTok sound title. |
| **Universal media** | Media stored on disk under `<DATA_DIR>/media/YYYY-MM-DD/`, shared across browsers/builds. |
| **Fallback media** | IndexedDB (`RelateSocialMediaDB`) when the backend is unreachable, then localStorage metadata. |
| **Delivery result** | Per-platform `success` / `failed` / `skipped` stored on the post by the backend. `skipped` means "this build does not send it"; `failed` means the provider refused. |
| **Published** | A post whose platforms all report `success` — the backend has the platform's own post id. |
| **Skipped** | A platform this build does not send to (YouTube, Facebook Page). It is never reported as a success. |

Deeper reading:

1. [01-architecture.md](./01-architecture.md) — runtime, ports, request lifecycles, config resolution.
2. [02-backend-oauth.md](./02-backend-oauth.md) — every endpoint, each provider flow, token refresh, security.
3. [03-frontend.md](./03-frontend.md) — component tree, state, feature flows, styling.
4. [04-data-and-storage.md](./04-data-and-storage.md) — types, localStorage/IndexedDB, media API contracts, URL lifecycle.
5. [05-development.md](./05-development.md) — environment, provider setup, tunnel, verification checklist, troubleshooting.
6. [06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md) — bugs, security notes, extension recipes, conventions.

---

## 7. Non-obvious facts an agent must know

- **Publishing runs in the backend, not the browser.** `POST /api/posts/:id/publish`
  starts a delivery job that keeps running after the tab closes; the browser
  polls `GET /api/posts/:id` until the status settles. Instagram, Threads and
  TikTok are really sent; YouTube and Facebook Page record `skipped`.
- **A publish is only a success when the provider returned an id.** Never infer
  success from the absence of an error.
- **TikTok video needs no public URL** — the file is streamed from disk to
  TikTok's upload endpoint. TikTok photo posts do need one, because TikTok
  only accepts photos by pulling them from a URL.
- **The backend is unauthenticated by default** and holds tokens in plaintext on
  disk; `APP_PASSWORD` adds an optional password gate. It is intended for
  local/trusted use.
- **`APP_URL` controls callbacks**, not the Vite port constant. Meta and TikTok
  require HTTPS in real deployments.
- **Uploads return the server item** (`saveMediaItemToStorage` resolves with the
  stored `MediaItem`), and a load-time migration repoints posts saved with dead
  `blob:` URLs at their library match. See 04 §6.
- **"Today" is `new Date()`**, not a hardcoded date.
- **Meta tokens are never auto-refreshed**; users must reconnect on expiry.
- **The Express server binds all interfaces** (`app.listen(PORT)`), and the media
  and connection endpoints have no auth.
- **`metadata.json`'s Gemini capability flag is scaffold residue**; there is no
  `@google/genai` or `motion` dependency any more.
