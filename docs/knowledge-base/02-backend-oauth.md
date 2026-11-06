# 02 — Backend: OAuth, Tokens, Verification, Media API, Publishing

Scope: `server.ts` (≈4.7k lines). It is the only server-side code in the
repository and owns every secret-bearing operation.

---

## 1. Structure

Sections are separated by `// ----------` comments. The map below is by region;
the line numbers drift as the file changes, so treat them as orientation.

| Region | Content |
| --- | --- |
| Config & constants | Ports, app IDs, Graph version, fallback chains |
| Access gate | `APP_PASSWORD` check, session cookie, `/gate/login`, `/api/gate/status` |
| Token store | `StoredConnection`, `loadStore`, `saveStore`, multi-Instagram map |
| OAuth state | In-memory map + durable `.secrets/oauth-states.json` |
| Meta | Facebook + Instagram-via-Page |
| TikTok | OAuth 2.0 + PKCE |
| YouTube | Google OAuth 2.0 |
| Threads | Threads API |
| Instagram Login | Standalone Instagram flow |
| Universal media storage | Date-folder disk store and endpoints |
| Thumbnails | `sharp` resize + WebP cache |
| Browser-playable video | ffmpeg remux/re-encode + cached stream |
| Local folder library | Indexed folders, thumbnails, streaming |
| Folder browsing | Browse roots, `GET /api/fs/dirs`, native picker, device import |
| Shared API | health, connections, verify, disconnect |
| Publishing | Media URLs, post store, audit log, caption assembly, Graph helpers, TikTok publishing, orchestration, scheduler |
| Publishing API | `/api/posts*`, `/api/publish/*` |

There is no router module, middleware layer, or database.

---

## 2. Token store

File: `.secrets/connections.json`, created with mode `0600` (best-effort; Windows
does not enforce POSIX modes). `saveStore` rewrites the whole JSON object.

```ts
interface StoredConnection {
  accessToken: string;
  tokenType: string;              // meta_long_lived_user | tiktok_access_token |
                                  // google_oauth | threads_long_lived_user | ig_long_lived_user
  expiresAt?: number;             // epoch ms
  accountIds: string[];
  accountNames: string[];         // display names / @handles
  scopes: string[];               // granted scopes
  connectedAt: string;            // ISO
  refreshToken?: string;          // TikTok, YouTube, (not Meta/Threads/IG)
  metaPages?: { id; name; accessToken; instagramId?; instagramUsername? }[];
}
```

Store keys (`type Store`): `meta`, `tiktok`, `youtube`, `threads`, `instagram`.
Facebook has **no key of its own** — it is `meta`. Instagram can exist twice:
inside `meta.metaPages[].instagram*` (Page-linked) and as `instagram`
(standalone Login). Standalone Instagram accounts are additionally kept in an
`instagramAccounts` map (keyed by IG user id) with an `activeInstagramId`
pointer, so several Login accounts can be connected at once.

`publicConnections()` strips `accessToken`, `refreshToken`
and `metaPages`, returning only:

```ts
{ connected: true, maskedToken, accountIds, accountNames, scopes,
  connectedAt, expiresAt }
```

Masking: tokens ≤ 12 chars → first 3 + `...`; longer → first 8
+ `...` + last 4.

---

## 3. Endpoint reference

| Method + path | Purpose | Auth |
| --- | --- | --- |
| `GET /api/health` | Which credentials are configured, Graph version, redirect base | none |
| `GET /api/connections` | Masked live connection state for all groups | none |
| `GET /auth/meta/start` → `/auth/meta/callback` | Facebook Login (Pages + IG via Page) | none |
| `GET /auth/threads/start` → `/auth/threads/callback` | Threads OAuth | none |
| `GET /auth/instagram/start` → `/auth/instagram/callback` | Standalone Instagram Login | none |
| `GET /auth/tiktok/start` → `/auth/tiktok/callback` | TikTok OAuth + PKCE | none |
| `GET /auth/google/start` → `/auth/google/callback` | Google OAuth (YouTube) | none |
| `POST /api/verify/:platform` | Real identity handshake; refreshes if needed | none |
| `POST /api/disconnect/:platform` | Delete one stored connection group | none |
| `POST /api/instagram/active` | Choose which Instagram Login account is active | none |
| `POST /gate/login` · `GET /api/gate/status` | Password gate (both exempt from the gate) | none |
| `GET /api/storage/info` | Data dir, counts, 1 GB cap, free disk space | none |
| `GET /api/storage/media/dates` | `[{date, files, bytes}]`, newest first | none |
| `GET /api/storage/media?date=…` | File metadata for one date folder | none |
| `GET /api/storage/media/file?date=&name=` | Stream a file | none |
| `POST /api/storage/media?date=&name=` | Raw-body upload | none |
| `DELETE /api/storage/media?date=&name=` | Delete a file | none |
| `GET /api/storage/thumbnail` · `…/video-thumbnail` · `…/stream` · `…/stream/status` | Cached thumbnail / browser-playable copy | none |
| `GET /api/fs/dirs` · `GET /api/fs/folder-picker` | Folder listing, native picker capability | locality check |
| `GET|POST /api/library/roots` · `DELETE /api/library/roots/:id` | Indexed folders | locality check |
| `GET /api/library/list|file|thumbnail|video-thumbnail|stream|stream/status` | Browse and read indexed folders | locality check |
| `POST /api/library/pick-folder` | Open the native folder dialog on the backend machine | locality check |
| `GET|POST|DELETE /api/imports` · `GET /api/imports/files` | Device folder import | none |
| `GET /api/public-media/:token` | HMAC-signed media link (6h) for Meta and TikTok to download | signature |
| `GET /api/posts` · `GET /api/posts/:id` | Server-side schedule with delivery state + warnings | none |
| `POST /api/posts` | Create one post (inline base64 media allowed, `publish: true` to send now) | none |
| `PUT /api/posts/:id` | Create/update a post (status is only `draft` or `scheduled`) | none |
| `POST /api/posts/sync` | Bulk-import posts from a browser's localStorage | none |
| `DELETE /api/posts/:id` | Remove from the schedule (does not unpublish) | none |
| `POST /api/posts/:id/publish` | Start a delivery job; replies `202`, poll the post | none |
| `POST /api/posts/:id/validate` | Pre-flight checks without sending | none |
| `POST /api/posts/:id/unpublish` | Delete published media from Instagram/Threads (TikTok has no delete endpoint) | none |
| `POST /api/posts/:id/reset-platform` | Clear one channel's result so it can be sent again | none |
| `POST /api/posts/:id/refresh-links` | Re-sign the public media links for a post | none |
| `GET /api/publish/log?limit=&postId=` | Tail of `logs/publish.jsonl` | none |
| `GET /api/publish/readiness` | Public URL probe, scheduler config, connected accounts | none |

Accepted `:platform` values for verify: `facebook`, `instagram`, `threads`,
`tiktok`, `youtube`. For disconnect: `meta`, `instagram`, `threads`, `tiktok`,
`youtube`.

Delivery state lives in `<RELATE_DATA_DIR>/posts.json`; the scheduler ticks every
`SCHEDULE_TICK_SECONDS` (20) and publishes posts whose `publishAt` has passed,
unless they are more than `SCHEDULE_GRACE_MINUTES` (120) late — those are marked
`failed`. `server.ts` groups all of this under `Publishing` section headers.

The readiness probe fetches `${publicBaseUrl}/api/gate/status`, **not**
`/api/health`: the gate always lets `/api/gate/status` through, so the probe
measures the tunnel rather than the app's own authentication.

`GET /api/health` shape:

```json
{
  "metaConfigured": true,
  "tiktokConfigured": true,
  "youtubeConfigured": true,
  "threadsConfigured": true,
  "instagramLoginConfigured": true,
  "graphVersion": "v26.0",
  "redirectBase": "https://…"
}
```

Quirk: `threadsConfigured` checks `META_APP_ID && META_APP_SECRET`,
even though the Threads flow checks `THREADS_*` (which itself
falls back to `META_*`). In practice both are equivalent under the fallback.

---

## 4. OAuth state and callbacks

Start routes:

1. Validate credentials (`missingConfig` for Meta/TikTok/Google; explicit 400 for
   Threads/Instagram).
2. `state = crypto.randomBytes(16).toString('hex')`.
3. `rememberState(state, { platform, codeVerifier?, redirectUri })`.
4. 302 to the provider authorize URL.

`pendingStates` is a `Map`; every mutation rewrites `.secrets/oauth-states.json`.
On boot, the file is rehydrated. `consumeState` deletes the
entry on read (single-use), so a **backend restart between start and callback is
survivable**, but replaying a callback is not.

Callback pages are generated by `callbackHtml`:

- Human-readable success/failure heading and detail (tags stripped and the
  remainder escaped).
- `window.opener.postMessage({ type:'relate-oauth', platform, ok, message }, '*')`.
- Auto-close after 1.5 s.

Provider callback branches check `pending.platform` to prevent state mixing.

---

## 5. Provider flows

### 5.1 Meta — Facebook Pages + Instagram via Page

Credentials: `META_APP_ID`, `META_APP_SECRET`.

Requested scopes:

```
pages_show_list, pages_read_engagement, pages_manage_posts,
instagram_basic, instagram_content_publish, business_management, read_insights
```

Sequence:

1. Authorize: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`.
2. Exchange code: `POST https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`
   (client id/secret, redirect URI, code).
3. Upgrade to long-lived user token:
   `GET …/oauth/access_token?grant_type=fb_exchange_token&…&fb_exchange_token=…`.
4. Read identity: `/me?fields=id,name`.
5. Discover Pages: `/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}`.
6. For pages without an IG account, try
   `/{page-id}/connected_instagram_account?fields=id,username` using the page token;
   failures are ignored (page simply has no IG professional account).
7. Read actually granted scopes from `/me/permissions` (the consent dialog lets
   users uncheck); fall back to the requested list.
8. Persist `store.meta` with the long-lived **user** token, page IDs/names, the
   full `metaPages` (including page access tokens), and an expiry of
   `expires_in` or **59 days**.

Notes:

- Facebook tab and Instagram-via-Page both read `store.meta`.
- `metaPages` is the only place Page tokens live; they are never exposed to the
  browser.
- **No refresh implementation exists for Meta.** After expiry/revocation the user
  must reconnect (by design, per `docs/platform-setup.md`).
- Scopes can be granted during Development mode for admins/testers without App
  Review.

### 5.2 Threads

Credentials: `THREADS_APP_ID` / `THREADS_APP_SECRET` (fallback to Meta).

Scopes: `threads_basic`, `threads_content_publish`, `threads_delete`,
`threads_manage_replies`. `threads_delete` is what makes "Remove from
platforms" work for a Threads post; without it the backend refuses with a
sentence telling the operator to reconnect and approve the permission.

Redirect URI: Threads requires HTTPS. If `APP_BASE` starts
with `http://`, the backend uses
`https://redirectmeto.com/${APP_BASE}/auth/threads/callback`; otherwise it uses
`${APP_BASE}/auth/threads/callback`. This proxy URL must be registered in the
Threads product.

Sequence:

1. `https://www.threads.net/oauth/authorize`.
2. `POST https://graph.threads.net/oauth/access_token` (authorization_code).
3. Long-lived exchange: `GET https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=…&access_token=…`.
4. Identity: `GET https://graph.threads.net/v1.0/me?fields=id,username,threads_profile_picture_url`.
5. Store as `threads_long_lived_user`, expiry `expires_in` or **58 days**.

Refresh: `GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=…`.

### 5.3 Instagram — standalone "Instagram Login"

Credentials: `IG_APP_ID` / `IG_APP_SECRET` → fallback `THREADS_*` → `META_*`.

Scopes: `instagram_business_basic`, `instagram_business_content_publish`.

Sequence:

1. `https://www.instagram.com/oauth/authorize`.
2. `POST https://api.instagram.com/oauth/access_token` (form-encoded, authorization_code).
3. Long-lived: `GET https://graph.instagram.com/${GRAPH_VERSION}/access_token?grant_type=ig_exchange_token&client_secret=…&access_token=…`.
4. Identity: `GET https://graph.instagram.com/${GRAPH_VERSION}/me?fields=user_id,username`.
5. Store as `ig_long_lived_user`, expiry `expires_in` or **58 days**.

Refresh: `GET https://graph.instagram.com/access_token?grant_type=ig_refresh_token&access_token=…`
(note: no version segment and no client secret).

This flow requires no personal Facebook account. It can coexist with the
Page-linked Instagram discovered through Meta; the Settings UI shows the
standalone connection as authoritative when present (`ApiSettingsModal.tsx:91`).

### 5.4 TikTok — Open API v2

Credentials: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.

Scopes: `user.info.basic`, `video.list`, `video.publish`, `video.upload`.

PKCE: `verifier = crypto.randomBytes(32).toString('base64url')`;
`challenge = sha256(verifier)` base64url; method `S256`. The verifier is stored
with the OAuth state until the callback.

Sequence:

1. `https://www.tiktok.com/v2/auth/authorize/` with `client_key`, `response_type=code`,
   scopes, redirect URI, state, `code_challenge`, `code_challenge_method=S256`.
2. `POST https://open.tiktokapis.com/v2/oauth/token/` (client key/secret, code,
   `grant_type=authorization_code`, redirect URI, `code_verifier`).
3. Profile: `GET https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name`.
4. Store access + **refresh token**, expiry `expires_in` or 24 h.

Refresh: same token endpoint with `grant_type=refresh_token`.

The live app runs in **production** mode with the **Content Posting API**
enabled. Until its audit passes, TikTok only lets the app post to **private**
accounts and the published posts stay private — the backend surfaces that as
`unaudited_client_can_only_post_to_private_accounts` in plain language.

### 5.5 YouTube — Google OAuth 2.0

Credentials: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

Scopes: `https://www.googleapis.com/auth/youtube.readonly`,
`https://www.googleapis.com/auth/youtube.upload` (upload requested up-front).

Sequence:

1. `https://accounts.google.com/o/oauth2/v2/auth` with
   `access_type=offline&prompt=consent` (guarantees a refresh token).
2. `POST https://oauth2.googleapis.com/token` (authorization_code).
3. `GET https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true`.
4. If the account owns **no channel**, the connection is rejected with a clear
   message.
5. Store channel IDs/titles, access + refresh token, expiry `expires_in` or 1 h.

Refresh: `POST https://oauth2.googleapis.com/token` with `grant_type=refresh_token`.

Workspace accounts may hit `invalid_rapt` if the OAuth app is not admin-approved.

---

## 6. Token refresh

`freshAccessToken(storeKey)` is called by verification **and** by publishing:

- Refresh when `expiresAt - now < 5 minutes`.
- Otherwise return the stored access token.
- After refresh, persist the new access token, optional new refresh token, and
  `expiresAt = now + expires_in` (default 1 h if omitted).

| Group | Refresh mechanism | Requires refresh token |
| --- | --- | --- |
| `meta` | **Not supported** — reconnect | — |
| `threads` | `th_refresh_token` | No (uses long-lived access token) |
| `instagram` | `ig_refresh_token` | No (uses long-lived access token) |
| `tiktok` | `refresh_token` grant at token endpoint | Yes |
| `youtube` | `refresh_token` grant at Google token endpoint | Yes |

If a required refresh token is missing, the call throws a reconnect message.

There is no proactive background refresh; tokens refresh lazily on
`/api/verify/:platform` and on each publish.

---

## 7. Verification behaviour

`POST /api/verify/:platform` evaluates branches in this
order:

1. **`instagram` with `store.instagram`** → refresh if needed, call
   `graph.instagram.com/me`, return `via: 'Instagram Login'`.
2. **`facebook` or `instagram`** → require `store.meta`, call `/me`, return
   user identity + `pages` + discovered `instagram` accounts. For `instagram`
   with zero discovered accounts, returns HTTP 200 with `ok: false` and a
   `warning`.
3. **`tiktok`** → refresh, call `user/info`, return display name + open_id.
4. **`youtube`** → refresh, call `channels?mine=true`, return first channel and
   the full channel list; 404 when the account owns no channel.
5. **`threads`** → refresh, call `/v1.0/me`, return `@username`.
6. Unknown platform → 404. Any thrown/API error → 502 `{error}`.

Note the precedence: if standalone Instagram is connected, testing "Instagram"
never falls through to the Meta/Page route.

The **Check** button (`POST /api/posts/:id/validate`) reads the Instagram
account with `fields=username,name`. The Instagram User node has no
`user_type` field — asking for it made the read fail outright and made a
working Instagram connection look unreachable in every check.

---

## 8. Publishing (summary)

Detailed contracts and safety rules are in
[06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md) §1. Backend
essentials:

- `SUPPORTED_PUBLISH = ['instagram', 'threads', 'tiktok']`. YouTube and Facebook
  Page return `status: 'skipped'` with an explicit "not implemented in this
  build" error — never a silent success.
- A publish is only `success` when the provider returned an id. For TikTok that
  is the `publish_id` (and the published post id when TikTok returns one).
- **TikTok video**: `POST /v2/post/publish/video/init/` with `source:
  FILE_UPLOAD` → chunked `PUT` of the file straight from disk (16 MB chunks) →
  poll `POST /v2/post/publish/status/fetch/` until `PUBLISH_COMPLETE`. No public
  URL and no tunnel are needed for this path.
- **TikTok photo**: `POST /v2/post/publish/content/init/` with `media_type:
  PHOTO`, `post_mode: DIRECT_POST`, and `source_info.source: PULL_FROM_URL`
  pointing at the app's signed `/api/public-media/:token` links. TikTok only
  accepts photos by pulling them from a URL, so this path needs the tunnel and
  a domain verified in the TikTok app's URL Properties.
- Limits enforced before sending: video title ≤ 2200 characters, photo title
  ≤ 90, photo description ≤ 4000, JPEG and WebP only for photos, 1080p
  maximum, 4 GB maximum, and the account's `max_video_post_duration_sec`
  (checked with the existing ffprobe path).
- TikTok API error codes are translated into plain sentences by
  `tiktokErrorSentence()` — known codes include
  `unaudited_client_can_only_post_to_private_accounts`,
  `url_ownership_unverified` and `video_pull_failed`; an unknown code keeps
  TikTok's own message.
- `POST /api/posts/:id/unpublish` deletes the Instagram and Threads copies.
  TikTok has no delete endpoint in this API, so the response says so instead
  of pretending. Deleting a Threads post needs the `threads_delete` scope.
- Every phase is appended to `<DATA_DIR>/logs/publish.jsonl` and served by
  `GET /api/publish/log`.

---

## 9. Media API (summary)

Detailed contracts and safety rules are in
[04-data-and-storage.md](./04-data-and-storage.md). Endpoint-level essentials:

- Base dir: `RELATE_DATA_DIR`, else `~/.local/share/RelateSocial` (Linux/XDG),
  `~/Library/Application Support/RelateSocial` (macOS) or
  `%LOCALAPPDATA%\RelateSocial` (Windows); media lives in a
  `media` subdirectory.
- Only directories matching `^\d{4}-\d{2}-\d{2}$` are scanned.
- Upload accepts raw bytes (`express.raw({ type: () => true, limit: '…b' })`),
  maximum 1 GB (1,073,741,824 bytes), buffered fully in memory before writing.
- Allowed extensions: `.jpg .jpeg .png .webp .gif .mp4 .webm .mov`.
- Filenames are sanitized to `[A-Za-z0-9._ -]`, leading dots stripped, max 180
  chars; collisions get `-1`, `-2`, … suffixes.
- Path resolution is constrained to the media root; invalid date/name returns 400.
- Reads stream from disk with a MIME map and `Cache-Control: no-cache`.
- `GET /api/public-media/:token` serves a signed link (HMAC, 6-hour TTL) to the
  existing file resolvers; the signing key lives in
  `.secrets/media-signing.key`.

---

## 10. Security model and known risks

Intended model: **local, single-user, trusted machine**. Nothing below is a
vulnerability in that model, but each matters if the backend is exposed (for
example through the Cloudflare Tunnel used for OAuth).

| Risk | Detail |
| --- | --- |
| No authentication by default | Every `/api/*` and `/auth/*` endpoint is open to anyone who can reach the origin. `APP_PASSWORD` adds an optional password gate (see below) |
| Binds all interfaces | `app.listen(PORT)` listens on `0.0.0.0`, not loopback |
| Token files in plaintext | `.secrets/connections.json`; mode `0600` is best-effort and ignored on Windows |
| Callback HTML | `callbackHtml` strips tags and escapes the remaining text, so provider detail cannot inject markup into the origin-served page |
| `postMessage('*')` | Callback posts to any opener; the modal does not validate `event.origin` |
| Absolute path disclosure | `/api/storage/info` returns the server's absolute data directory |
| Memory pressure | A 1 GB upload is fully buffered in Express memory |
| No CSRF/rate limits | Any page able to POST to the origin can disconnect accounts or verify with stored tokens |
| State file durability | `oauth-states.json` holds in-flight verifier/state values; it is git-ignored but plaintext |

Positive controls: secrets never reach the browser; state is single-use;
filenames/dates are validated; path traversal is blocked; tokens are masked in
all responses; `Cache-Control: no-cache` on media.

**The optional access gate.** Setting `APP_PASSWORD` puts the whole app behind
a password gate: a 30-day HttpOnly `relate_session` cookie bound to the
password hash. Gate-exempt paths are `/gate/*`, `/api/gate/status` and
`/api/public-media/*` — the last one because Meta and TikTok fetch media
without a session. Static files under `public/` are served by Vite and are
public, which is how the TikTok verification file and the legal pages stay
reachable for auditors.

---

## 11. How to extend the backend safely

To add a platform:

1. Add the ID to `PlatformId`, `PLATFORMS`, `ALL_PLATFORM_IDS` and
   `PlatformIcon`.
2. Add a `Store` key and `StoredConnection` handling (usually reuse the shape).
3. Add start/callback routes following an existing provider; always generate and
   consume `state`.
4. Add a verify branch before the fallback 404.
5. Add the ID to the disconnect allow-list and to the frontend mapping objects in
   `ApiSettingsModal` (`OAUTH_START_PATH`, `CONNECTION_GROUP`, `OAUTH_PROVIDER`).
6. If it supports refresh, extend the `freshAccessToken` union and branch.
7. Register the callback `${APP_URL}/auth/<provider>/callback` in the provider
   portal and update `docs/platform-setup.md`.

To implement real publishing, add a `publish<Platform>(post): Promise<PlatformResult>`
next to `publishInstagram()` / `publishTikTok()`, then add the platform to
`SUPPORTED_PUBLISH` and — if the platform supports deletion — extend
`removeFromPlatforms()`. The media files are local paths, so a publisher either
streams the file to the provider (TikTok video does this) or hands over a
publicly reachable media URL (Meta, and TikTok photos). Both mechanisms already
exist: `absForRef()` for local paths and `readyPublicUrls()` for signed links.
The full recipe is in
[06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md) §4.5.
