# Connecting real platform APIs (Meta, Threads, TikTok, YouTube)

> **This deployment** serves the app at `https://relate.internalc.my.id` through a
> named Cloudflare Tunnel (`relate-social` → `localhost:3000`). All callbacks below
> use `APP_URL`, so the dashboards must register the `https://relate.internalc.my.id/...`
> variants, not localhost. Keep `pnpm dev:server`, `pnpm dev`, and
> `cloudflared tunnel run relate-social` running while testing.
>
> **Current state of that hostname (re-created 2026-11-05): live.**
> `relate.internalc.my.id` previously returned NXDOMAIN — the Cloudflare zone
> existed but the CNAME had been deleted, and no `cloudflared` was installed here.
> It is now rebuilt on this machine: tunnel `relate-social`
> (`~/.cloudflared/727b1301-f52d-48c1-a347-2d7ab90629f9.json`, never commit it)
> with ingress → `http://localhost:3000`, CNAME routed, and `/api/publish/readiness`
> reporting `publicReachable: true`. The binary is the userspace release at
> `~/.local/bin/cloudflared` (the `pacman` package needs a sudo password).
> The tunnel now runs as a systemd **user** service (`relate-tunnel`) with
> `Linger=yes`, so it survives logout and reboot — see §5.
>
> **The app itself is not durable.** `pnpm dev` on port 3000 is an ordinary
> process: if it stops, the tunnel stays up but points at nothing.

## 0. URI map — what to paste into each dashboard

`APP_URL` is the only variable. Register **both** columns if you test over
localhost as well as over the tunnel; the redirects are built as
`${APP_URL}/auth/<platform>/callback`, so the right-hand column is what this
deployment actually sends.

| Platform | Dashboard field | `APP_URL=http://localhost:3000` | This deployment |
| --- | --- | --- | --- |
| Meta (FB+IG) | Facebook Login → **Valid OAuth Redirect URIs** | `http://localhost:3000/auth/meta/callback` | `https://relate.internalc.my.id/auth/meta/callback` |
| Threads | Threads API → **Valid OAuth Redirect URIs** | `https://redirectmeto.com/http://localhost:3000/auth/threads/callback` | `https://relate.internalc.my.id/auth/threads/callback` |
| Instagram Login | Instagram → **Valid OAuth Redirect URIs** | `http://localhost:3000/auth/instagram/callback` | `https://relate.internalc.my.id/auth/instagram/callback` |
| TikTok | **Advanced settings → Redirect URI** | `http://localhost:3000/auth/tiktok/callback` | `https://relate.internalc.my.id/auth/tiktok/callback` |
| YouTube | **Authorized redirect URIs** | `http://localhost:3000/auth/google/callback` | `https://relate.internalc.my.id/auth/google/callback` |

Scopes each app must be allowed to request (the backend asks for exactly these):

| Platform | Scopes |
| --- | --- |
| Meta | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`, `read_insights` |
| Threads | `threads_basic`, `threads_content_publish`, `threads_delete`, `threads_manage_replies` |
| Instagram Login | `instagram_business_basic`, `instagram_business_content_publish` |
| TikTok | `user.info.basic`, `video.list`, `video.publish`, `video.upload` |
| YouTube | `youtube.readonly`, `youtube.upload` |

Two "allowed origins" lists are easy to miss, and both bite later:

- **Meta** — *Settings → Advanced → Allowed domains for JavaScript SDK* and
  *Deauth → Deauthorize URL*: add `relate.internalc.my.id`. Also set
  *App Review → Permissions and features* so the scopes above are not silently
  trimmed to what Development mode allows.
- **TikTok** — *Products → Content Posting API* must be **enabled on the app**, and
  for **photo** posts the media host must be registered under
  **Settings → URL properties** (Domain `relate.internalc.my.id`, or the
  `https://relate.internalc.my.id/api/public-media/` prefix) and verified —
  photos are `PULL_FROM_URL`-only, so TikTok refuses them with
  `url_ownership_unverified` otherwise. Videos use `FILE_UPLOAD` and skip all of it.

TikTok app state as it actually is: the app runs in **production** mode with the
**Content Posting API enabled**, redirect URI
`https://relate.internalc.my.id/auth/tiktok/callback`, and the scopes
`user.info.basic`, `video.list`, `video.publish`, `video.upload` in use.

**Domain verification gotcha.** TikTok's URL Properties needs a file served at
`https://<domain>/<token>.txt` whose body is
`tiktok-developers-site-verification=<token>`. TikTok's verifier fetches that
path **with a trailing slash**, and Vite's SPA fallback answers any unknown path
with `index.html` at HTTP 200 — so verification failed with "we couldn't find
your verification signature" even though the exact path served the right bytes.
`vite.config.ts` now normalises `/tiktok<token>.txt/` back to `.txt` before
static serving.

Audit reality check for TikTok: until the Content Posting API audit passes,
TikTok only lets the app post to **private** accounts — every publish returns
`unaudited_client_can_only_post_to_private_accounts`, and published posts stay
restricted to private viewing. Publishing still runs the whole real pipeline, so
verify with a private account and request the Content Posting API audit to make
posts public.

`server.ts` is a small local OAuth backend that owns all secrets and access tokens.
The browser never sees app secrets; the connection status of **all five platforms**
in **Settings → API connections** is read live from `/api/connections`.

Tokens are stored in `.secrets/connections.json` (git-ignored) and auto-refreshed
where the platform supports it (TikTok, YouTube, Threads). Meta user tokens are
long-lived (~60 days) and require reconnect on expiry/revocation — same approach
as Postiz.

## 1. Register Meta apps (Facebook + Instagram, and Threads as a separate app)

In Meta's current dashboard, use cases **cannot be combined** into one app: an app
created with "Facebook Login" cannot add the Threads API later ("Add more use
cases" only shows compatible ones). So create **two apps**:

**App A — "Relate Social" (Facebook Login):**
1. <https://developers.facebook.com/apps> → **Create App** → use case
   **"Authenticate and request data from users with Facebook Login"**.
   (Business step: "I don't want to connect a business portfolio yet".
   Requirements/App Review: skip — admins/testers get everything in Development mode.)
2. **Settings → Basic** → copy **App ID** / **App Secret** into `.env`
   (`META_APP_ID`, `META_APP_SECRET`).
3. **Facebook Login → Settings → Valid OAuth Redirect URIs**:
   ```
   http://localhost:3000/auth/meta/callback
   ```
4. Instagram works through this app via Page discovery
   (`/me/accounts?fields=instagram_business_account`) with `instagram_basic` —
   the IG professional account must be linked to a Page you administer.
   (The separate "Instagram API with Instagram Login" app type is NOT needed.)

**App B — "Relate Social Threads" (Threads API + Instagram Login):**
1. Create App again → use cases **"Access the Threads API"** and
   **"Manage messaging & content on Instagram"** (these two CAN share an app).
2. Copy its **App ID** / **App Secret** into `.env` as `THREADS_APP_ID`,
   `THREADS_APP_SECRET` (falls back to META_* if you leave them empty).
   `IG_APP_ID`/`IG_APP_SECRET` default to the same THREADS_* pair.
3. **Threads API → Valid OAuth Redirect URIs** (HTTPS required —
   `redirectmeto.com` proxies localhost):
   ```
   https://redirectmeto.com/http://localhost:3000/auth/threads/callback
   ```
4. **Instagram → Valid OAuth Redirect URIs** (Instagram Login):
   ```
   http://localhost:3000/auth/instagram/callback
   ```
5. **Threads API → App roles → Threads testers**: add your Threads account and
   **accept the invite in the Threads app/website**, otherwise consent is refused.
6. Scopes requested: `threads_basic`, `threads_content_publish`,
   `threads_manage_replies` and `instagram_business_basic`,
   `instagram_business_content_publish` — testers can grant these without App Review.

The **Instagram tab offers two connect options**: *Instagram Login* (log in with
the IG account itself, no personal Facebook account needed — token on
`graph.instagram.com`, refreshable via `ig_refresh_token`) or *Facebook Page*
(IG discovered through the Meta connection in App A). Both can coexist;
standalone wins in the tab status.

**Multiple Instagram accounts:** the app stores every Instagram Login account in
`.secrets/connections.json` (`instagramAccounts`, keyed by IG user id). To add one:

1. Register the account as an **Instagram tester** in App B and accept the invite
   from that Instagram account.
2. In the app, Instagram tab → **Add another account** (the authorize URL sends
   `force_reauth=true`, so the login screen always appears).
3. Accounts from a different account center may require a separate browser
   profile/incognito window; accounts in the same account center can be switched
   on the login screen.
4. Settings lists every account — **Use** sets the default (active) account, the
   composer's *Instagram account* dropdown sets it per post
   (`ScheduledPost.platformAccounts.instagram`).

For both apps: **App roles → Roles** — the creator is automatically Administrator,
which is enough; the "Create test users" (simulated accounts) page can be ignored,
especially while Meta shows "ability to create test users is disabled temporarily".

## 2. Register a TikTok app (Open API v2 — Content Posting API)

1. <https://developers.tiktok.com/> → **Register an app** with a developer account.
2. App type **Web App**. Enable **Login with TikTok** and request scopes:
   `user.info.basic`, `video.list`, `video.publish`, `video.upload` (request them
   now even if posting comes later — otherwise every publish feature needs a new app).
3. Copy **Client key** / **Client secret** into `.env` (`TIKTOK_CLIENT_KEY`,
   `TIKTOK_CLIENT_SECRET`).
4. **Authorization → Redirect URI**, exactly:
   ```
   http://localhost:3000/auth/tiktok/callback
   ```
   In this deployment the live URI is
   `https://relate.internalc.my.id/auth/tiktok/callback` — register both.
5. **Products → Content Posting API**: enable it on the app, and under
   **Settings → URL Properties** add the domain that serves your media
   (`relate.internalc.my.id`) and verify ownership by serving
   `https://<domain>/<token>.txt` with the body
   `tiktok-developers-site-verification=<token>`. See the trailing-slash gotcha
   in §0.
6. Notes: the backend uses OAuth v2 with **PKCE (S256)** automatically; the token
   response's **refresh_token is stored** and used on `Test API Connection` when
   the 24h access token expires.
7. Until the Content Posting API audit passes, the connected account has to be
   **private** and the posts stay private. (If you later add Business API
   posting, that uses a *separate* app under `business-api.tiktok.com` —
   different client key.)

### Publishing to TikTok from this app

| Path | Endpoints | Public URL needed? |
| --- | --- | --- |
| Video | `POST /v2/post/publish/video/init/` (`FILE_UPLOAD`) → chunked `PUT` of the file from disk (16 MB chunks) → poll `POST /v2/post/publish/status/fetch/` until `PUBLISH_COMPLETE` | No — the bytes go from the operator's disk straight to TikTok |
| Photo | `POST /v2/post/publish/content/init/` with `media_type: PHOTO`, `post_mode: DIRECT_POST`, `post_info.title`/`description` | Yes — TikTok only accepts photos by pulling them from a URL, so the app serves signed `/api/public-media/:token` links |

Limits the backend enforces before sending: video title ≤ 2200 characters (the
number TikTok documents), photo title ≤ 90, photo description ≤ 4000, JPEG and
WebP only for photos, 1080p maximum, 4 GB maximum, and the account's own
`max_video_post_duration_sec` (read from
`/v2/post/publish/creator_info/query/` and checked with the existing ffprobe
path). A publish never reports success without a TikTok id — the `publish_id`
is recorded, and the permalink is built from the published post id.

TikTok's API error codes are translated into plain sentences by the server, so
the operator sees e.g. "TikTok only lets an app that has passed its audit post
to public accounts" instead of TikTok's raw text. Known mappings include
`unaudited_client_can_only_post_to_private_accounts`,
`url_ownership_unverified` and `video_pull_failed`.

TikTok has **no delete endpoint** in this API, so "Remove from platforms" says
so for TikTok. Instagram and Threads media can be deleted (Threads needs the
`threads_delete` scope).

## 3. Register a Google Cloud OAuth client (YouTube)

1. <https://console.cloud.google.com/> → project → **APIs & Services → Library**
   → enable **YouTube Data API v3**.
2. **OAuth consent screen**: type **External**, add your account under **Test users**.
3. **Credentials → Create Credentials → OAuth client ID → Web application**,
   authorized redirect URI exactly:
   ```
   http://localhost:3000/auth/google/callback
   ```
4. Copy into `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
5. Scopes: `youtube.readonly` + `youtube.upload` (upload requested up front so
   publishing later won't force a re-consent).
6. `access_type=offline&prompt=consent` → a **refresh token is stored** and used
   automatically; expired 1-hour access tokens refresh silently on verify.

## 4. Connect every platform (in-app)

```bash
pnpm dev:server   # terminal 1 — OAuth backend :8787 (reload-safe state file)
pnpm dev          # terminal 2 — Vite :3000, proxies /auth + /api
```

Open the app → header **API Keys**, then per tab:

1. **Facebook** → *Connect via Meta OAuth* → approve → popup closes automatically.
2. **Instagram** — shares the Meta connection you just made; its tab turns green
   only if a Page with a connected IG account was found.
3. **Threads** → *Connect via Meta OAuth* (separate consent on threads.net).
4. **TikTok** → *Connect via TikTok OAuth*.
5. **YouTube** → *Connect via Google OAuth*.
6. On each tab click **Test API Connection** — it hits the real API
   (`/me` + pages/IG for Meta, `graph.threads.net/v1.0/me`, `user/info` for TikTok,
   `channels?mine=true` for YouTube) and prints the actual identity.

## 5. Keep the tunnel running (Linux, no sudo)

`cloudflared tunnel run` in a terminal dies with the shell. A **user** systemd
unit makes it survive logout and boot, and needs no root because it runs as you.
This is what is installed on the operator's machine today, with
`loginctl enable-linger` already applied:

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/relate-tunnel.service <<'EOF'
[Unit]
Description=Relate Social Cloudflare Tunnel
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=%h/.local/bin/cloudflared tunnel --config %h/.cloudflared/config.yml run relate-social
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now relate-tunnel
loginctl enable-linger "$USER"   # keeps user units alive when nobody is logged in
```

The tunnel is durable; **the app behind it is not**. `pnpm dev` (Vite on
port 3000) is an ordinary process — if it stops, the tunnel stays connected but
points at nothing.

Verify, in this order — each step answers a different failure:

```bash
systemctl --user status relate-tunnel --no-pager     # connector running?
getent hosts relate.internalc.my.id                  # DNS record present?
curl -i https://relate.internalc.my.id/              # 200 → tunnel → Vite
curl -i https://relate.internalc.my.id/api/gate/status  # 200 JSON → /api proxy works
curl -isS http://localhost:8787/api/publish/readiness \
  | tail -1                                            # publicReachable: true
```

The readiness probe deliberately asks `/api/gate/status` — a path the password
gate always lets through — so it measures the tunnel rather than the app's own
authentication. Probing `/api/health` there would read a 401 as "unreachable"
whenever `APP_PASSWORD` is set.

A `530 Error 1033 | DNS points to the wrong tunnel` means the CNAME targets an
older tunnel id: re-run `cloudflared tunnel route dns relate-social
relate.internalc.my.id`. `publicReachable: false` with everything else fine means
`pnpm dev` or `pnpm dev:server` is down — the tunnel only carries traffic, it does
not start the app.

Logs: `journalctl --user -u relate-tunnel -f`, or `~/.cloudflared/tunnel.log` if
you ran it by hand.

## Universal media storage (date folders)

Media uploaded through the app is stored **outside the project** so every build,
port, and browser shares one library. The base directory follows the platform
convention — `~/.local/share/RelateSocial` on Linux (XDG),
`~/Library/Application Support/RelateSocial` on macOS,
`%LOCALAPPDATA%\RelateSocial` on Windows:

```
<data dir>/media/YYYY-MM-DD/<original-filename>
```

- `YYYY-MM-DD` folders are the app's naming convention — `/api/storage/*` only
  scans folders matching that pattern and ignores anything else.
- Override the base directory with `RELATE_DATA_DIR` in `.env`.
- Frontend probes `/api/storage/info` on load: backend up → universal store
  (streamed from disk); backend down → per-browser IndexedDB fallback.
- Collisions get `-1`, `-2`… suffixes. Types: jpg/jpeg/png/webp/gif/mp4/webm/mov,
  max 1GB per file.
- The live schedule is `<data dir>/posts.json`; the publish audit trail is
  `<data dir>/logs/publish.jsonl`.

## Backend endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | which credentials are configured |
| `GET /api/connections` | masked live connection state (used by the modal) |
| `GET /auth/meta/start` → `/auth/meta/callback` | Meta OAuth (long-lived, `/me/permissions` recorded) |
| `GET /auth/threads/start` → `/auth/threads/callback` | Threads OAuth (`th_exchange_token`, 60-day) |
| `GET /auth/tiktok/start` → `/auth/tiktok/callback` | TikTok OAuth with PKCE + refresh token stored |
| `GET /auth/google/start` → `/auth/google/callback` | Google OAuth, refresh token stored |
| `POST /api/verify/:platform` | real handshake (auto-refreshes tiktok/youtube/threads) |
| `POST /api/disconnect/:platform` | `meta`, `threads`, `tiktok` or `youtube` |
| `GET/POST/DELETE /api/storage/...` | universal media (see above) |
| `GET/PUT/DELETE /api/posts[/:id]` | server-side schedule; `POST /api/posts/sync` imports a browser's localStorage posts |
| `POST /api/posts/:id/publish` | start a delivery job (returns `202`, poll `GET /api/posts/:id`) |
| `POST /api/posts/:id/validate` | pre-flight checks: media, public URL, account, caption length |
| `POST /api/posts/:id/unpublish` | delete the published media from Instagram/Threads (TikTok has no delete endpoint and says so) |
| `GET /api/publish/log` · `GET /api/publish/readiness` | audit trail and scheduler/public-URL status (the probe hits `/api/gate/status`, not `/api/health`, so it still works behind the password gate) |
| `GET /api/public-media/:token` | HMAC-signed, 6h media link Meta and TikTok download from |
| `POST /gate/login` · `GET /api/gate/status` | password gate; both are exempt from the gate itself, as is `/api/public-media/*` |

## Publishing checklist

1. The backend must be running (`pnpm dev:server`) — the scheduler lives there,
   not in the browser.
2. `APP_URL` (or `PUBLIC_MEDIA_BASE_URL`) must be a public HTTPS host that routes
   back to this machine. With the Cloudflare tunnel:
   `cloudflared tunnel run <name>` (or the systemd user unit `relate-tunnel`),
   ingress pointing at `http://localhost:3000`.
   **TikTok video posts are exempt** — the file is streamed straight to TikTok
   and needs no public URL. TikTok *photo* posts are not: they are
   `PULL_FROM_URL`-only and need both the tunnel and a verified domain.
3. The file must be in shared media storage or a scanned library root —
   Manage posts → **Check** proves Meta can download it before anything is sent.
4. Instagram needs the *Instagram API with Instagram Login* app to hold approved
   Content Publishing access, and the account must be reachable by that app.
5. TikTok needs the **Content Posting API** enabled on the app. Until the audit
   passes, the connected account must be private and the posts stay private.

## Troubleshooting

- **"Given URL is not allowed"** (Meta): redirect URI must match character for
  character, callback goes through Vite (:3000), never :8787.
- **Threads error about redirect**: the Threads product must list the
  `https://redirectmeto.com/...` URI, and your browser must allow the
  redirectmeto redirect (it's an HTTPS proxy for localhost).
- **TikTok `scope_permission_missed`**: the scope wasn't enabled on the app in
  the developer portal — add it there, then reconnect.
- **TikTok "we couldn't find your verification signature"**: TikTok's verifier
  fetched the file with a trailing slash and Vite's SPA fallback answered with
  `index.html` at HTTP 200. `vite.config.ts` normalises `/tiktok<token>.txt/`
  back to `.txt` — make sure the dev server was restarted after that change and
  that the file is still in `public/`.
- **TikTok `url_ownership_unverified`** on a photo post: the domain serving the
  media is not registered under *Products → URL Properties*. Add
  `relate.internalc.my.id` and verify ownership, or publish the video instead —
  video uploads go byte-for-byte to TikTok and need no public link.
- **TikTok `unaudited_client_can_only_post_to_private_accounts`**: the Content
  Posting API audit has not passed yet. Switch the TikTok account to private
  (Settings → Privacy → Account privacy → Private) and publish again; the post
  stays private until the audit passes.
- **Empty Instagram list**: IG account not linked to any administered Page, or
  you connected with an account that isn't an app tester.
- **Meta "session has been invalidated"**: consent was revoked (password change,
  app permissions) — reconnect; FB/IG tokens are not auto-refreshed by design.
- **`invalid_rapt`** (Google, Workspace accounts): admin must approve the OAuth
  app; otherwise reconnect from a personal account.
- **Publish fails with "your public address is not reachable (Cloudflare error
  530)"**: the tunnel connector is down or stale. A `cloudflared` process can sit
  connected to nothing — kill it and start the systemd unit again
  (`systemctl --user restart relate-tunnel`), then re-run
  Manage posts → Check. `GET /api/publish/readiness` shows the same verdict.
  Remember the tunnel only carries traffic: if `publicReachable` is false while
  the connector is running, `pnpm dev` or `pnpm dev:server` is down.
- **`API access blocked.` (Graph code 200) on every call, including a plain
  profile read**: Meta is refusing this app↔account pair, before your request
  reaches any publishing logic. Confirm with `POST /api/verify/instagram` — if
  even `/me` fails, the fix is on the Meta side: check App Dashboard →
  Instagram API with Instagram Login → use-case access level (Standard Access
  only allows accounts holding an Admin/Developer/Tester role in the app;
  publishing for everyone needs Advanced Access review), check Business Support
  Home for an enforcement flag on the account, and reconnect to get a fresh
  token. Quote the `fbtrace_id` recorded in `logs/publish.jsonl` when reporting
  it — several developers reported this appearing suddenly in October 2026 with
  no code change.

## Legal pages

`public/terms-of-service.html` and `public/privacy-policy.html` are plain-language
pages that state where data is stored (locally), what goes to TikTok/Meta/
Cloudflare, the signed-link behaviour, that the app has no analytics or
tracking cookies, and the TikTok no-delete limitation. Both are linked in the
TikTok app listing. The contact line points at the app and at the operator of
`relate.internalc.my.id` — there is no public email address.
