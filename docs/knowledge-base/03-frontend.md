# 03 — Frontend

Scope: React SPA under `src/`. React 19, Vite 8, TypeScript, Tailwind CSS v4,
lucide-react icons. No router, no state library, no date library, no UI kit.

---

## 1. Entry and component tree

```
index.html
└─ src/main.tsx (createRoot)
   └─ App.tsx                         shell + all top-level state
      ├─ Sidebar.tsx                  left rail: calendar/manager/library/bulk,
      │                                outlet filters, API connections, disk usage
      ├─ header                       range title, period counts, "New post"
      ├─ CalendarToolbar.tsx          status tabs, platform counts, format, search
      ├─ DateBar.tsx                  prev/Today/next, month-week-day switch
      ├─ main
      │  ├─ MonthView.tsx             7-column month grid
      │  │  └─ PostCard.tsx           draggable post chip
      │  ├─ WeekView.tsx              Monday-start week × 3 time bands
      │  └─ DayView.tsx               hourly timeline 08:00–21:00
      ├─ UnifiedComposerModal.tsx     create/edit post + "Publish now"
      ├─ DeviceSimulatorModal.tsx     post detail + publish
      │  └─ DeviceSimulator.tsx       phone frame + 5 channel chromes
      ├─ BulkCampaignModal.tsx        batch → cadence series
      ├─ ApiSettingsModal.tsx         OAuth connect/test/disconnect
      ├─ MediaLibraryModal.tsx        library + upload + JSON manifest + folder browser
      ├─ PostManagerModal.tsx         delivery state, Check / Publish now / Remove from platforms
      ├─ PostDetailModal.tsx          per-channel results + activity log
      └─ toast                       fixed bottom-right notification
```

Modals stay mounted and early-return `null` when closed. This matters for any
state initialized once from props (see simulator quirk, §9).

---

## 2. App state and handlers

State in `src/App.tsx`:

| State | Type | Persistence |
| --- | --- | --- |
| `posts` | `ScheduledPost[]` | The backend owns the live schedule (`posts.json`); localStorage `relate_social_scheduled_posts_v2` is a mirror, written on every change |
| `storedMedia` | `MediaItem[]` | Loaded once from `getAllStoredMedia()`; not reloaded after |
| `backendOnline` | `boolean \| null` | ephemeral; `null` until the first probe resolves |
| `scheduler` | `SchedulerInfo \| null` | from `GET /api/posts` — tick, grace, max attempts, supported platforms |
| `timezone` | `string` | the backend's zone, shown next to the date bar |
| `currentDate` | `Date` | ephemeral |
| `viewMode` | `'month' \| 'week' \| 'day'` | ephemeral |
| `statusTab` | `'all' \| 'scheduled' \| 'draft' \| 'attention'` | ephemeral |
| `selectedPlatforms` | `Set<PlatformId>` | ephemeral |
| `selectedFormat` | `MediaFormat \| 'all'` | ephemeral |
| `searchQuery` | `string` | ephemeral |
| modal flags | booleans | ephemeral |
| `editingPost` | `ScheduledPost \| null` | ephemeral |
| `quickAddDate`, `quickAddTime` | strings | ephemeral |
| `detailPost` | `ManagedPost \| null` | ephemeral — the open post-detail card |
| `activeSimulatorPost` | `ScheduledPost \| null` | ephemeral |
| `gateLocked` | `boolean` | ephemeral — from `GET /api/gate/status` |
| `toastMessage` | object | auto-clears after 4 s |

Handlers:

| Handler | Behaviour |
| --- | --- |
| `handleMovePost` | Rewrites `scheduledDate` (+ optional time) of one post, toast |
| `handleDropMediaFiles` | Validates each file, processes + saves media, creates a prefilled scheduled post (`instagram`, `tiktok`, `youtube`) |
| `handleSavePost` | Upserts locally, then `PUT /api/posts/:id`; falls back to "saved in this browser only" when the backend is offline |
| `handleScheduleBulkPosts` | Prepends generated posts |
| `handleDeletePost` | Removes post; closes simulator if it was open on it |
| `handlePublishNow` | **Real publish.** `PUT /api/posts/:id` → `POST /api/posts/:id/publish` → polls `GET /api/posts/:id` until the status settles. Reports success/partial/failure per platform and explains the error |
| `handleUnpublish` | `POST /api/posts/:id/unpublish` — takes the published media back down (Instagram/Threads; TikTok says it cannot) |
| `handleOpenDetail` | Opens the post-detail card and refreshes it from the server |
| `handleQuickAdd` | Opens composer with a date/time |
| `handleEditPost` | Opens composer with the existing post |
| `handlePreviewPost` | Opens simulator |
| `handlePrev` / `handleNext` | Move by month/week/day from `viewMode` |
| `handleToday` | Sets date to `new Date()` |

On load, `App` asks the backend for the schedule first (`GET /api/posts`) and
pushes any browser-only posts up with `POST /api/posts/sync` when the server
has none. If the backend is unreachable, the browser copy is used and the app
still loads — with a banner saying nothing will publish on time.

Derived data:

- `countsByPlatform` — one increment per platform per post.
- `filteredPosts` — platform ∩ format ∩ case-insensitive search over `title`,
  `baseCaption`, `baseHashtags`. Status is filtered by the **status tab**, not
  by the search.
- `totalStorageBytes` — sum of media sizes across the library, falling back to
  post media when the library is empty.

---

## 3. Sidebar, toolbar and date bar

**Sidebar** (`Sidebar.tsx`) is the left rail:

1. Nav entries: Social calendar, Manage posts (with an "attention" count),
   Media library, Device preview, Bulk campaign.
2. An **Outlets** section — one button per platform with its icon and post
   count, toggling the platform filter.
3. **API connections** at the bottom, plus a "This week" card with the
   scheduled/draft counts and the free space on disk.

**CalendarToolbar** (`CalendarToolbar.tsx`) shows the status tabs (All /
Scheduled / Drafts / Attention) with their counts, the outlet filter chips,
format pills and a search field.

**DateBar** (`DateBar.tsx`) carries the date navigation, the month/week/day
switch, and the backend's timezone.

---

## 4. Calendar views and drag & drop

### Month view

- Monday-start 7-column grid (`Mon`…`Sun`); pads leading days from the
  previous month and trailing days to complete the final row.
- Date strings come from `localDateString()` (`src/utils/localDate.ts`), not
  `toISOString()` — so a cell never shifts by a day because of the timezone.
- Posts are grouped by exact `scheduledDate`.
- `PostCard` becomes `compact` when a day has more than two posts.
- Drop targets accept both a dragged post and OS files; a floating "Drop to
  schedule" pill appears without shifting layout.

### Week view

- Monday-start.
- Three bands: Morning 08:00–12:00, Afternoon 12:00–17:00, Evening 17:00–22:00.
- A post is shown in a band by its hour (hour < 12, 12–16, ≥ 17).
- Dropping a **post** into a band rewrites the time to the band default
  (`09:30`, `13:30`, `19:00`), not the original time.
- Minimum grid width 700 px with horizontal scroll on small screens.

### Day view

- Hours 08:00 through 21:00, one row each; posts matched by exact hour.
- Dropping a post or files sets the time to `HH:00`.
- Empty rows expose a `+` quick-add.

### Drag payload

`PostCard` writes the post id to both `application/x-relate-post` and
`text/plain` (`PostCard.tsx:35-41`). Cells check `dataTransfer.files` first
(OS drop), then read the id. `handleDragLeave` uses `relatedTarget` containment
to avoid flicker.

### Post card

Shows the time, a status badge (Draft / Scheduled / Publishing / Published /
Partial / Failed), the title, one-line caption, the channel names with a
platform dot stack, and a media-type icon that falls back to the first media
item's MIME type when `post.format` is not decisive. A failed or partial post
also shows the error headline from `explainError()`. Clicking the card opens the
post-detail modal. The `compact` variant (many posts in one day) shows only
the time and the title.

---

## 5. Unified composer

`UnifiedComposerModal.tsx` is the main editor.

Form state: title, date, time, target platforms, base format, media list, base
caption, base hashtags, per-platform overrides, active platform tab, upload
state.

Default new post: `instagram`, `tiktok`, `youtube`; format `image`; hashtags
`['#B2BSaaS', '#TechInnovation']`; date = today (ISO date string); time `10:00`.

Sections:

1. **Target channels** — 2×5 grid; at least one platform must remain selected.
2. **Media ingestion** — click/drag files, validate ≤ 1 GB, real upload
   progress, `processFileToMediaItem`, `saveMediaItemToStorage`; auto-format:
   >1 item → `carousel`, one video → `video`, otherwise `image`. Also a picker
   for existing library items.
3. **Title, date, time.**
4. **Base caption + hashtags** — Enter adds a tag, dedupe, suggestion chips.
5. **Per-platform overrides** — tab per selected platform:
   - caption (textarea value falls back to base caption until edited),
   - time,
   - format (options from `PLATFORMS[id].supportedFormats`),
   - Instagram only: automated first comment,
   - TikTok only: sound/audio title.
   Overrides are created lazily by `updatePlatformOverride` and initialized from
   the base values *at first edit*; later base changes do not propagate.

Footer: Cancel / Save Draft / Schedule Across Channels, plus **Publish now**,
which saves and starts a real publish (it needs the backend to be online).
"Device Preview" builds the post and opens the simulator without saving.

Validation is **enforced** at save and publish time via `blockingIssues`: a
complete date and time, media attached (unless the only channel is a Threads
Text Thread), no browser-only media (a file that never reached shared storage
cannot be sent), the per-channel caption limit, and format matching the
attached files. The first blocking issue is shown under the form.

---

## 6. Bulk campaign builder

`BulkCampaignModal.tsx` turns N media files into N posts.

Inputs: campaign name, channels, start date (default hardcoded `2026-10-22`),
daily time (default `11:00`), cadence, hashtag list, media queue.

Cadences (`calculatePostDate`):

- `daily` — start + index days,
- `every-2-days` — start + index×2 days,
- `mon-wed-fri` — walk forward counting Mondays, Wednesdays, Fridays,
- `weekly` — start + index×7 days.

For each media item it creates one `ScheduledPost` titled
`"<Campaign> · Part <n> (<file>)"`, format `video` when the file is video else
`image` (never carousel), base caption built from the campaign name, and
**hardcoded overrides for Instagram, TikTok and YouTube** regardless of which
channels are selected (`BulkCampaignModal.tsx:157-176`). The schedule button is
disabled until at least one media item exists.

---

## 7. Media library

`MediaLibraryModal.tsx`:

- Storage line: "Media on this machine" plus the free space reported by
  `fs.statfs` on the data directory. There is no 1 GB pool — only the per-file
  1 GB limit is enforced by the server.
- Two tabs: **Stored** (everything the server holds — uploads in the date
  folders plus imported collections) and **Local Folders** (folders indexed on
  the accessing device, browsed in place without copying).
- Upload multiple files → process + persist; prepend to the library.
- Delete one item (storage only; posts keep referencing it).
- Clear all with `window.confirm` → deletes every date-folder file (server mode)
  or clears IndexedDB.
- Export metadata manifest as JSON (`data:` URL download).
- Import a JSON array; every item is validated, dead `blob:` URLs are skipped
  and duplicates are dropped by id.
- Filter All / Videos / Images and search by filename.
- "Schedule Post" calls `onSelectMediaForPost(item)` and closes; the composer
  then seeds itself with that item.

---

## 8. Post manager

`PostManagerModal.tsx` is where delivery is visible. For each post it shows
the status, the scheduled time, and the per-platform result, plus:

- **Check** — runs `POST /api/posts/:id/validate` (media on shared storage, the
  public download URL, the account, the caption length) and lists the results.
  Nothing is sent.
- **Publish now** / **Retry** — starts a real publish and polls until it
  settles.
- **Remove from platforms** — deletes the published copies. Instagram and
  Threads can be removed; for TikTok the API has no delete endpoint and the
  app says so.

`PostDetailModal.tsx` shows one post in depth: the per-channel result
(`success` / `failed` / `skipped`), the full error text, and the activity trail
from `GET /api/publish/log`.

---

## 8. API settings modal

`ApiSettingsModal.tsx` — tabs for all five platforms with connected dots.

On open: `GET /api/connections`; if unreachable, shows "OAuth backend is not
running". Connection mapping:

| Tab | Source | Notes |
| --- | --- | --- |
| Facebook | `meta` | Account label uses page name when available |
| Instagram | `instagram` first, else `meta` with an `@` account name | Standalone wins |
| Threads | `threads` | |
| TikTok | `tiktok` | |
| YouTube | `youtube` | Account field shows channel title, not ID |

Connect flow:

1. Probe the start route with `redirect:'manual'` to surface config errors (400).
2. `window.open(oauthPath, '_blank')`; blocked popups produce an error.
3. Start polling `/api/connections` every 1.5 s.
4. Success when the connection group appears; also success via the
   `relate-oauth` `postMessage` from the callback page.
5. Failure when the tab closes first or after 90 s.

Displayed account ID and token fields are **read-only**; the token is the masked
string from the server. "Reveal" only toggles visibility of that masked value.
Scopes render as chips. "Test API Connection" calls `/api/verify/:platform` and
prints identity or a warning. "Disconnect" posts to
`/api/disconnect/<group>` and refreshes state. "Done" closes; `App` passes no
save callback, so nothing is persisted client-side.

---

## 9. Device simulator

`DeviceSimulatorModal` splits the view: left = post metadata, target channels,
media list, publish; right = phone mockup.

`DeviceSimulator` renders an iPhone-16-Pro-style frame with a dynamic island,
status bar and five chromes:

- **Instagram** — account header, square media, carousel controls/dots, like
  toggle, caption expand/collapse, hashtags, optional first comment, scheduled
  time.
- **TikTok** — full-bleed player, action rail, rotating vinyl, caption, tags,
  sound title.
- **YouTube Shorts** — player, action column, channel row with Subscribe,
  post title.
- **Facebook** — card layout, page identity, 4:3 media, reaction/action rows.
- **Threads** — thread line, avatar, caption, tags, media, reply rail.

It resolves content per platform: override caption/hashtags/format/time, falling
back to base values. Video playback and mute toggle are local; like counts are
local UI state. Publishing calls `onPublishNow` — the **real** backend publish
described in §2 — and then reports which channels accepted it, or explains the
failure with the steps from `explainError()`.

Simulator quirk: both the modal and the inner simulator initialize the selected
platform once from the post prop. Because they stay mounted while closed, opening
a later post can retain the previous platform selection; opening a post whose
`platforms` do not include it can show a chrome with no corresponding tab.

All handles/avatars/metrics inside the mockups are static placeholders
(`relate.sales`, `@relatesales`, `@RelateCRM`, fixed follow counts), not the
connected account.

---

## 10. Visual system

- Tailwind v4 via `@tailwindcss/vite`; no `tailwind.config.*`. Utilities are
  written inline, often with arbitrary values.
- Fonts: Inter (Google Fonts link in `index.html`), system fallback in
  `index.css`.
- Palette:
  - page background `#fcfcfc`, text `#000000`
  - brand/near-black `#020520`, deep navy `#0f1f3d`
  - action blue `#0000ee` (links/primary), accent `#1890ff`
  - emerald for connected/published, red for destructive, neutral grays for chrome
- Radii: cards/inputs 8 px, modals 12 px, chips 6–8 px, pills 10 px.
- `.relate-card` = blue-tinted panel (`rgba(24,144,255,.05)` background,
  `rgba(24,144,255,.16)` border, 8 px radius, soft shadow). Used for composer
  sections, simulator info and settings panels.
- Icon set: lucide-react throughout; brand marks are inline SVG in
  `PlatformIcon.tsx` (color and mono variants).
- Layout is full-width with responsive padding; calendar card is bordered and
  rounded; modals use a dimmed backdrop with `max-h-[92vh]` and internal scroll.
- Some utility classes come from plugins that are **not installed**
  (`animate-in`, `fade-in`, `slide-in-from-bottom-3`, `scrollbar-none`,
  `scrollbar-thin`, `xs:` breakpoint). They are effectively no-ops; built-in
  `animate-spin` / `animate-pulse` do work.
- Design seed (colors, type scale, card spec) is mirrored in
  `public/assets/aistudio/relate-modern-sales-crm-for-b2b-companies_7735f738.md`.

---

## 11. Frontend conventions

- Function components typed as `React.FC<Props>` with a local `interface Props`.
- Relative imports (`../types`, `../../constants/platforms`); the `@` alias is
  unused.
- All shared domain types in `src/types/index.ts`; all platform facts in
  `src/constants/platforms.ts` — do not duplicate limits/colors in components.
- Modal-local state stays inside the modal; only posts, library, filters, date,
  view mode and active post are lifted to `App`.
- Toast messages are the primary feedback mechanism; there is no alert library.
- Dates are strings `YYYY-MM-DD` (always built with `localDateString()`);
  times are `HH:mm`.
- The frontend never talks to a platform directly — every publish goes through
  the backend.
- No frontend test harness and no Storybook; `pnpm lint` is only `tsc`. The
  backend route tests live in `tests/` and run with `pnpm test`.
