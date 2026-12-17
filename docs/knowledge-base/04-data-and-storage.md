# 04 — Data Models and Storage

Scope: shared TypeScript contracts, every persistence layer, media API payloads,
and the lifecycle of media URLs. Code: `src/types/index.ts`,
`src/types/workspace.ts`, `src/workspace/dates.ts`, `src/workspace/recurrence.ts`,
`server/workspace/{store,migrations,backups,entities,api,links}.ts`,
`src/utils/mediaStorage.ts`, `src/utils/mediaUtils.ts`, `server.ts` media section.

---

## 1. Domain types

All types live in `src/types/index.ts`.

```ts
type PlatformId = 'instagram' | 'facebook' | 'threads' | 'tiktok' | 'youtube';
type MediaFormat = 'image' | 'video' | 'carousel' | 'text';
type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed';
type PlatformPublishStatus = 'success' | 'failed' | 'skipped';
type CalendarViewMode = 'month' | 'week' | 'day';
```

### MediaItem

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | `media-<timestamp>-<rand>` for new files, or `<date>/<name>` for server items |
| `name` | string | original filename |
| `url` | string | Blob URL, `data:` URL, remote URL, or `/api/storage/media/file?...` |
| `size` | number | bytes |
| `type` | string | MIME type |
| `width`, `height` | number? | probed for images/videos |
| `duration` | number? | video seconds (fallback 15 if probing fails) |
| `fileRef` | File? | original file, used for server upload; stripped before IndexedDB write |
| `uploadedAt` | string? | ISO timestamp |
| `thumbnailUrl` | string? | declared but currently unused |
| `serverManaged` | boolean? | true for items loaded from the universal store |
| `folderDate` | string? | `YYYY-MM-DD` folder for server items |

### PlatformCustomization (per-channel override)

```ts
{
  caption: string;
  hashtags: string[];
  scheduledTime: string;   // HH:mm
  format: MediaFormat;
  firstComment?: string;   // Instagram UI only; stored, never sent (no comment API call yet)
  soundTitle?: string;     // TikTok only in the UI
  collaborator?: string;   // declared, no UI
  videoThumbnailUrl?: string; // declared, no UI
}
```

### ScheduledPost

```ts
{
  id: string;                       // `post-<ts>`, `post-drop-<ts>`, `campaign-post-<ts>-<i>`
  title: string;
  campaignName?: string;            // set by bulk builder only
  scheduledDate: string;            // YYYY-MM-DD
  scheduledTime: string;            // HH:mm
  platforms: PlatformId[];
  format: MediaFormat;              // base format
  media: MediaItem[];
  baseCaption: string;
  baseHashtags: string[];
  platformOverrides: Partial<Record<PlatformId, PlatformCustomization>>;
  platformAccounts?: Partial<Record<PlatformId, string>>;  // e.g. Instagram Login user id
  status: PostStatus;
  createdAt: string;                // ISO
  publishAt?: string;               // absolute ISO instant, derived by the backend
  timezone?: string;                // the backend's zone, used to compute publishAt
  results?: Partial<Record<PlatformId, PlatformPublishResult>>;
  attempts?: number;
  nextTryAt?: string;
  lastError?: string;
  publishedAt?: string;
  deletedAt?: string;               // removed from the platforms, still listed
}
```

Status semantics:

- `draft` and `scheduled` are planned; `publishing` is a running delivery job;
  `published` means every platform reported `success`; `partial` means some
  channels succeeded and others failed; `failed` means nothing was sent
  successfully (which includes the "all platforms skipped" case).
- The **backend** transitions a post through these states — the scheduler and
  the publish job live in `server.ts`. The browser mirrors them.
- `results[platform].status` is the ground truth: `success` (the provider
  accepted it and returned an id), `failed` (it tried and the provider said no),
  or `skipped` (this build does not send to that platform).

### Other types

- `PlatformConfig` — id, name, brand colors, char/hashtag limits, supported
  formats (with aspect ratios), peak times. Source of truth: `src/constants/platforms.ts`.
- `PlatformApiCredentials` — UI-only credential view model (platform id,
  `isConnected`, masked `accessToken`, `accountId`, `permissions`, environment,
  `lastTested`). Never persisted.
- `BulkCampaignSeriesConfig` — declared but **not wired**; the bulk modal uses
  local component state instead.

---

## 2. Persistence layers

| Data | Primary store | Fallback | Survives reload | Survives backend restart | Shared across browsers |
| --- | --- | --- | --- | --- | --- |
| Scheduled posts + delivery state | `<DATA_DIR>/posts.json` | browser `localStorage` mirror | Yes | Yes | Yes (same backend) |
| Workspace entities + settings | `<DATA_DIR>/workspace/workspace.json` | — | Yes | Yes | Yes (same backend) |
| Workspace backups | `<DATA_DIR>/workspace/backups/*.json` | — | Yes | Yes | Yes (same backend) |
| Media (backend up) | Disk date folders | — | Yes | Yes | Yes |
| Media (backend down) | IndexedDB | localStorage metadata only | Yes* | — | No |
| OAuth tokens | `.secrets/connections.json` | — | Yes | Yes | Only through the same backend |
| In-flight OAuth state | `.secrets/oauth-states.json` | — | Yes | Yes | — |
| Publish audit log | `<DATA_DIR>/logs/publish.jsonl` | — | Yes | Yes | — |

\* Metadata survives, but see the Blob URL caveat in §6.

The browser is a **mirror** of the schedule, not the source of truth. On load it
asks `GET /api/posts`; if the backend has no posts but the browser has some,
they are pushed up with `POST /api/posts/sync`. The backend wins when both
exist.

### Workspace store

The planning modules share one server-owned JSON document instead of a table
per entity.

| Item | Value |
| --- | --- |
| Snapshot file | `<DATA_DIR>/workspace/workspace.json` |
| Backups | `<DATA_DIR>/workspace/backups/` |
| Schema version | `WORKSPACE_SCHEMA_VERSION` in `server/workspace/store.ts` (currently `1`) |
| Write path | clone snapshot → mutate → bump `revision`/`savedAt` → temp file → `fsync` → `rename` |
| Concurrency | one promise queue; mutations never interleave |
| Backup naming | `<label>-<timestamp>.json`, e.g. `auto-2026-11-15T08-30-00-123Z.json` |

- **Atomic writes.** `writeSnapshotAtomic` writes a hidden temp file in the same
  directory, fsyncs it, then renames over `workspace.json`. A crash before the
  rename leaves the previous file and no half-written store; leftover temp files
  are ignored by the loader.
- **Migrations.** `server/workspace/migrations.ts` holds the ordered forward
  chain (`WORKSPACE_MIGRATIONS`). On first load, an older snapshot is copied to
  `backups/pre-migrate-v<N>-<timestamp>.json`, migrated in ascending order, and
  written back. A restart at the current version runs nothing, so migrations are
  idempotent.
- **Read-only guard.** A snapshot whose `schemaVersion` is newer than this
  build, or a file that cannot be parsed, is loaded read-only: reads work,
  `isReadOnly()` is true, `readOnlyReason()` explains why, and every write
  throws `WorkspaceReadOnlyError` (routes answer `503` with `readOnly: true`).
  The file is never rewritten.
- **Backups and retention.** `createBackup` copies the snapshot and, when given
  a `retention` limit, rotates the automatic backups (`auto-…`) so only the
  newest N remain. Safety copies (`pre-migrate-…`, `manual`, and later
  `pre-import` / `pre-restore`) are exempt, because they exist to undo a
  destructive operation. `listBackups` returns entries newest first; filenames
  that do not match `<label>-<timestamp>.json` are ignored.
- **Links are derived.** `server/workspace/links.ts` builds the link list and
  the `toType:toId` index from the entity arrays on load; nothing stores a
  backlink, so an edit cannot leave a stale one behind.

### HTTP surface and revision rules

| Route | Behaviour |
| --- | --- |
| `GET /api/workspace` | `WorkspaceSnapshot` plus `readOnly` and `readOnlyReason` |
| `GET /api/workspace/entities/:type` | one collection; `settings` returns the settings entity |
| `POST /api/workspace/entities/:type` | `201` with the created entity; server owns `id`/`type`/`revision`/timestamps |
| `PATCH /api/workspace/entities/:type/:id` | `200` with the updated entity; `409` + `current` on a stale `baseRevision` |
| `DELETE /api/workspace/entities/:type/:id` | soft delete (`archivedAt`); `?purge=true` removes permanently |
| `GET /api/workspace/entities/settings` | the settings entity |
| `PATCH /api/workspace/entities/settings/settings` | settings edit under the same `baseRevision` guard |

- `baseRevision` is required for `PATCH` and `DELETE` (JSON body, or
  `?baseRevision=` for `DELETE`); a missing value is a `400`, not a silent
  overwrite.
- A mismatch returns `409` with `current`, the server's entity, so the client
  can keep either version (multi-tab conflict handling).
- Routes throw `EntityNotFoundError` / `EntityConflictError` **inside** the
  store mutation; the store aborts before writing, so a failed request never
  bumps the global revision.
- A write to a read-only store returns `503` with `{ error, readOnly: true }`.

### localStorage keys

| Key | Content | Written by |
| --- | --- | --- |
| `relate_social_scheduled_posts_v2` | `ScheduledPost[]` | `App.tsx`, on every `posts` change |
| `relate_media_metadata_list` | `MediaItem[]` (no binary data) | last-resort media fallback |

Writes are wrapped in `try/catch`, but only `console.warn`/`console.error`; there
is no quota management, pruning, or schema migration. The `_v2` suffix is the
only versioning; old keys are not read.

### IndexedDB

- Database: `RelateSocialMediaDB`, version `1`.
- Object store: `media_assets`, keyPath `id`, no indexes.
- Rows are `MediaItem` values with `fileRef` removed.
- Used only when `/api/storage/info` is unreachable.
- `serverMode` in `mediaStorage.ts` caches the availability probe: a successful
  probe is sticky for the page lifetime, a failed one is retried after 10 s, so
  a backend started later is picked up without a reload.

### Backend secrets

| File | Shape | Notes |
| --- | --- | --- |
| `.secrets/connections.json` | `{ meta?, instagram?, threads?, tiktok?, youtube?: StoredConnection }` plus `instagramAccounts` and `activeInstagramId` | plaintext; mode 0600 on write |
| `.secrets/oauth-states.json` | `{ [state]: { platform, codeVerifier?, redirectUri } }` | in-flight flows only |
| `.secrets/session.key` | 32 random bytes, hex | signing key for the gate session cookie |
| `.secrets/media-signing.key` | 32 random bytes, hex | HMAC key for the signed public-media links |

All are git-ignored (`.gitignore` lists `.secrets/`). See
[02-backend-oauth.md](./02-backend-oauth.md) §2 for `StoredConnection`.

---

## 3. Media file layout

```
<DATA_DIR>/
  media/
    2026-10-22/
      launch-teaser.mp4
      launch-teaser-1.mp4     ← collision suffix
    2026-10-23/
      hero.png
  imports/
    <collection>/…            ← files imported from another device
  thumbnails/                 ← cached WebP thumbnails
  streams/                    ← cached browser-playable copies
  library-roots.json          ← indexed folders
  posts.json                  ← the live schedule
  logs/publish.jsonl          ← publish audit trail
  workspace/
    workspace.json            ← all workspace entities + settings
    backups/
      auto-2026-11-15T08-30-00-123Z.json
      pre-migrate-v0-2026-11-15T08-30-00-123Z.json
```

- `DATA_DIR` = `RELATE_DATA_DIR` (resolved against the backend's cwd) or the
  per-OS default: `~/.local/share/RelateSocial` on Linux (XDG),
  `~/Library/Application Support/RelateSocial` on macOS,
  `%LOCALAPPDATA%\RelateSocial` on Windows. An older
  `~/AppData/Local/RelateSocial` tree was migrated and left as a symlink.
- Only folders matching `^\d{4}-\d{2}-\d{2}$` are visible to the API. Other
  folders are ignored, never deleted.
- The date folder is the **server's local date** (`getFullYear`/`getMonth`/
  `getDate`), not a UTC date: inline media from `POST /api/posts` lands in
  `<DATA_DIR>/media/<local date>/`. Tests and scripts must compare against the
  same local-date convention (`localDateString`), not
  `toISOString().slice(0, 10)`.
- Allowed extensions: `.jpg .jpeg .png .webp .gif .mp4 .webm .mov`.
- Per-file limit: 1,073,741,824 bytes (1 GB). There is **no total quota** on
  the server. The UI shows "Media on this machine" with stored bytes plus the
  volume's real free space (`fs.statfs` on `DATA_DIR`, reported by
  `/api/storage/info` as `diskFreeBytes`/`diskTotalBytes`); the bar is disk
  usage, not a quota.
- Files may be added manually if they follow the folder/naming rules; the API
  lists any file, assigning `application/octet-stream` to unknown extensions.

---

## 4. Media API contracts

### `GET /api/storage/info`

```json
{
  "dataDir": "/home/operator/.local/share/RelateSocial",
  "mediaDir": "/home/operator/.local/share/RelateSocial/media",
  "exists": true,
  "dateFolders": 3,
  "totalFiles": 12,
  "totalBytes": 48201344,
  "maxFileBytes": 1073741824,
  "diskFreeBytes": 412345678901,
  "diskTotalBytes": 999468475000
}
```

`dataDir` is the absolute path of the data directory (Windows: `C:\Users\…\AppData\Local\RelateSocial`).

### `GET /api/storage/media/dates`

```json
[{ "date": "2026-10-23", "files": 4, "bytes": 120034 }, …]
```

Sorted newest first. Returns `[]` when the media directory does not exist.

### `GET /api/storage/media?date=YYYY-MM-DD`

- 400 if `date` is missing/invalid.
- `[]` if the folder does not exist.
- Otherwise:

```json
[{
  "date": "2026-10-23",
  "name": "hero.png",
  "size": 204800,
  "type": "image/png",
  "modifiedAt": "2026-10-23T04:12:00.000Z",
  "url": "/api/storage/media/file?date=2026-10-23&name=hero.png"
}]
```

Only regular files are listed (directories skipped).

### `GET /api/storage/media/file?date=…&name=…`

- Streams the file with the MIME map, `Content-Length`,
  `Cache-Control: no-cache`.
- 400 for invalid date/name; 404 for missing file.

### `POST /api/storage/media?date=…&name=…`

- Body: **raw bytes** (`express.raw({ type:'*/*', limit:'1GB' })`).
- `date` required and must match `YYYY-MM-DD`.
- `name` is sanitized; if absent it becomes `upload-<timestamp>` (which then
  fails extension validation, so clients should always send a name with a valid
  extension).
- 400 for unsupported extension or empty body; 413 if over 1 GB; 201 on success:

```json
{
  "date": "2026-10-23",
  "name": "hero-1.png",
  "size": 204800,
  "type": "image/png",
  "modifiedAt": "2026-10-23T04:12:00.000Z",
  "url": "/api/storage/media/file?date=2026-10-23&name=hero-1.png"
}
```

Collisions are resolved by appending `-1`, `-2`, … before the extension.

### `DELETE /api/storage/media?date=…&name=…`

- 400 for invalid date/name; 200 `{ "deleted": "2026-10-23/hero.png" }` otherwise.
- 500 with the OS error message if unlink fails.

### Safety primitives

| Function | Rule |
| --- | --- |
| `safeFolder` | must be a string matching `YYYY-MM-DD` |
| `safeFileName` | ≤ 180 chars; invalid chars (`[^A-Za-z0-9._ -]`) → `_`; leading dots stripped |
| `resolveInMediaDir` | resolved path must start with `<mediaDir> + sep` |
| MIME map | fixed whitelist used for both upload validation and responses |

Traversal attempts (`../`, absolute paths, alternate separators that resolve
outside) are rejected by the prefix check. Uploads still buffer the whole file in
memory, so a 1 GB upload costs ~1 GB of backend RAM.

---

## 5. Client-side media pipeline

`src/utils/mediaUtils.ts`:

- `validateFileSize(file)` → rejects > 1 GB with a formatted message.
- `detectMediaType(file)` → image/video/unknown (exported, not currently used).
- `processFileToMediaItem(file)`:
  - `URL.createObjectURL(file)` for immediate preview,
  - generates id `media-<ts>-<rand>`,
  - keeps `fileRef`,
  - probes dimensions (image) or duration/dimensions (video);
    video metadata failure defaults to 15 seconds.
- `formatBytes` — binary units, one decimal by default.

`src/utils/mediaStorage.ts`:

| Function | Behaviour |
| --- | --- |
| `getMediaStorageInfo` | 2 s-timeout probe of `/api/storage/info` |
| `saveMediaItemToStorage(item, date?)` | server upload → IndexedDB → localStorage metadata; **resolves with the item the caller should keep** |
| `getAllStoredMedia()` | server scan (date folders **plus** `GET /api/imports/files`) → IndexedDB → localStorage |
| `deleteStoredMediaItem(id)` | server delete when id contains `/` (or `import:`), else IndexedDB |
| `clearAllStoredMedia()` | delete every server file, or clear IndexedDB |
| `exportMediaManifestJSON(media)` | downloads a JSON manifest via a `data:` URL |

Server upload path:

- `fileRef` → `arrayBuffer()` posted as a Blob.
- `data:` URL → decoded to bytes and posted with an extension derived from the
  MIME type.
- Remote `http(s)` URLs are **not** copied; they stay as remote references.

`saveMediaItemToStorage` resolves with the **server** item in backend mode
(`id: "<date>/<name>"`, `serverManaged: true`, `folderDate` set, and the stable
`/api/storage/media/file?…` URL). Callers store that returned item, so a new
upload never keeps its temporary Blob URL.

---

## 6. URL lifecycle — the caveat and its repair

1. User drops `video.mp4`.
2. `processFileToMediaItem` produces `url = blob:http://localhost:3000/<uuid>`.
3. `saveMediaItemToStorage` uploads the bytes to disk and resolves with the
   **server item** (stable URL, `serverManaged: true`).
4. The composer stores that returned item inside the `ScheduledPost`.

Result: a post saved through the current code carries a valid server URL and
survives a reload.

The residual gap is **media uploaded while the backend was down**: the
IndexedDB fallback stores Blob URL strings, not files, so such a post still
references a dead `blob:` URL and cannot be published (the composer blocks it
with "live only in this browser"). A load-time migration in `App.tsx` repairs
what it can — it matches each `blob:` media item against the library by
name + size and repoints it at the server URL. Files that were never uploaded
stay broken until they are re-uploaded.

Media selected from the library picker (server-managed items) never has this
problem because those items already carry a stable server URL.

See [06-known-gaps-and-recipes.md](./06-known-gaps-and-recipes.md) for the
remaining recipe.

---

## 7. Limits and failure modes

| Limit | Value | Enforced where |
| --- | --- | --- |
| Per-file media size | 1 GB | client validation + server raw limit |
| Total backend media | unbounded | — |
| UI storage gauge | disk usage, not a quota | display only |
| JSON body (non-media) | 4 MB | `express.json({ limit: '4mb' })` |
| TikTok photo title / description | 90 / 4000 characters | server, before sending |
| TikTok video title | 2200 characters | server caption limit |
| localStorage | browser-specific (~5 MB) | not handled beyond `console.warn` |
| Library manifest import | unbounded | can import `data:` URLs and bloat localStorage |
| Platforms per post | ≥ 1 (UI), no upper bound | composer |
| Media per post | no cap | composer/bulk |

Failure behaviour:

- Backend down at load → media falls back per browser; the app still works.
- Backend down mid-session → upload/delete errors are logged; upload falls back
  to IndexedDB (`saveMediaItemToStorage` catches and continues).
- Deleting media does not clean up posts that reference it.
- Clearing the library deletes every server file under valid date folders,
  regardless of which posts use them.

---

## 8. Workspace entity model

The planning modules share one contract file, `src/types/workspace.ts`. The
social types in `src/types/index.ts` are unchanged: a social post stays
authoritative in `posts.json` and the workspace only carries a `post-link`
entity that points at it.

### 8.1 Entity base

```ts
interface EntityBase<T extends EntityType> {
  id: string;               // <type>-<timestamp>-<random>
  type: T;                  // entity type literal
  revision: number;         // 1 on create, +1 on every accepted write
  createdAt: IsoDateTime;   // ISO 8601 UTC
  updatedAt: IsoDateTime;   // ISO 8601 UTC
  archivedAt?: IsoDateTime; // soft delete; unset means active
}
```

- `revision` is the optimistic-concurrency token. A write carries the revision
  it was based on; a mismatch is rejected instead of overwriting newer content.
- `archivedAt` is always a soft delete. Restoring clears it; `?purge=true` on
  the delete route removes the entity permanently.

### 8.2 Entity types

| `type` | Entity | Collection key | Owns |
| --- | --- | --- | --- |
| `note` | `NoteEntity` | `notes` | page-tree position, tags, attached dates |
| `block` | `BlockEntity` | `blocks` | one editor block inside a note |
| `task` | `TaskEntity` | `tasks` | status, priority, due date/time, subtasks, recurrence, `projectId` |
| `project` | `ProjectEntity` | `projects` | status, health override, dates, linked `taskIds`/`noteIds` |
| `milestone` | `MilestoneEntity` | `milestones` | due date and completion inside a project |
| `event` | `EventEntity` | `events` | personal calendar event and its links |
| `block-time` | `PlannerBlockEntity` | `plannerBlocks` | planner time block and one optional linked entity |
| `booking` | `BookingEntity` | `bookings` | booked slot, visitor fields, linked calendar event |
| `availability` | `AvailabilityEntity` | `availabilities` | windows, overrides, buffers, public token hash |
| `post-link` | `PostLinkEntity` | `postLinks` | workspace metadata for one `posts.json` post |
| `settings` | `SettingsEntity` | — (`snapshot.settings`) | workspace preferences |

`EntityType` includes `settings` as well. Settings are addressed like an
entity for revisions and search but stored once, not in a collection.

### 8.3 Notes and blocks

```ts
interface NoteEntity extends EntityBase<'note'> {
  title: string;
  parentId: string | null;   // null = root page
  order: number;             // sibling order inside parentId
  tags: string[];
  pinned: boolean;
  dateKeys: LocalDateKey[];  // days this note is attached to (reviews, day notes)
}

type BlockType =
  | 'paragraph' | 'heading' | 'list' | 'todo'
  | 'quote' | 'code' | 'callout' | 'divider';

type ListStyle = 'bullet' | 'numbered';

interface BlockEntity extends EntityBase<'block'> {
  noteId: string;
  blockType: BlockType;
  text: string;
  headingLevel: 1 | 2 | 3;   // headings only
  checked: boolean;          // to-do only
  listStyle: ListStyle;      // list only
  indent: number;            // nesting depth, 0 = top level
  language: string;          // code fence language, '' otherwise
  linkedNoteIds: string[];   // internal page links normalized to note ids
  order: number;             // position inside the note
}
```

A page's content is its `blocks` sorted by `order`; the tree is
`parentId` + `order`. Nothing stores a child list, so a move is one field edit.

### 8.4 Tasks and recurrence

```ts
type TaskStatus = 'todo' | 'in-progress' | 'done' | 'cancelled';
type TaskPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

interface Subtask {
  id: string;
  title: string;
  done: boolean;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}

type RecurrenceRule =
  | { frequency: 'daily'; interval?: number }
  | { frequency: 'weekly'; interval?: number; weekdays?: number[] }
  | { frequency: 'monthly'; interval?: number; dayOfMonth?: number };

interface TaskEntity extends EntityBase<'task'> {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  dueDate: LocalDateKey | null;   // null = unscheduled (planner backlog)
  dueTime: LocalTimeKey | null;   // null with a date = all-day
  projectId: string | null;
  noteIds: string[];
  subtasks: Subtask[];
  recurrence: RecurrenceRule | null;
  completedAt: IsoDateTime | null;
  recurrenceSourceKey: string | null; // <taskId>@<YYYY-MM-DD>
  order: number;
}
```

- A due time without a due date is invalid, not silently repaired.
- Subtask progress is derived (`done` / total); it is never stored on the task.
- `recurrenceSourceKey` records the occurrence a task was spawned from, which
  is what makes a retried completion idempotent.

### 8.5 Projects and milestones

```ts
type ProjectStatus = 'planned' | 'active' | 'paused' | 'completed';
type ProjectHealth = 'on-track' | 'at-risk' | 'off-track';

interface ProjectEntity extends EntityBase<'project'> {
  name: string;
  description: string;
  status: ProjectStatus;
  startDate: LocalDateKey | null;
  targetDate: LocalDateKey | null;
  healthOverride: ProjectHealth | null; // null = use the derived health
  taskIds: string[];
  noteIds: string[];
}

interface MilestoneEntity extends EntityBase<'milestone'> {
  projectId: string;
  name: string;
  dueDate: LocalDateKey | null;
  completedAt: IsoDateTime | null;
  order: number;
}
```

Project progress and derived health are computed from linked tasks and
milestones; neither is stored, so they cannot go stale.

### 8.6 Calendar events and planner blocks

```ts
interface EventEntity extends EntityBase<'event'> {
  title: string;
  start: IsoDateTime;      // UTC instant; day boundaries for all-day events
  end: IsoDateTime;
  allDay: boolean;
  location: string;
  description: string;
  projectId: string | null;
  taskId: string | null;
  noteIds: string[];
  bookingId: string | null; // set when the event represents a booking
}

interface PlannerBlockEntity extends EntityBase<'block-time'> {
  title: string;
  dateKey: LocalDateKey;
  startTime: LocalTimeKey;
  endTime: LocalTimeKey;
  linkedEntityType: 'task' | 'project' | 'note' | null;
  linkedEntityId: string | null;
}
```

A planner block is a wall-clock range on one local date; it becomes an instant
only when something needs one. An event is always stored as instants so the
same event renders correctly in any timezone.

### 8.7 Booking and availability

```ts
type BookingStatus = 'confirmed' | 'cancelled';

interface AvailabilityWindow {
  weekday: number;      // 0 = Sunday … 6 = Saturday
  startTime: LocalTimeKey;
  endTime: LocalTimeKey;
}

interface AvailabilityOverride {
  dateKey: LocalDateKey;
  unavailable: boolean;       // true = closed all day
  windows: AvailabilityWindow[]; // used when unavailable is false
}

interface AvailabilityEntity extends EntityBase<'availability'> {
  ownerDisplayName: string;
  eventTitle: string;
  eventDescription: string;
  timezone: TimeZoneId;        // zone the weekly windows are expressed in
  windows: AvailabilityWindow[];
  overrides: AvailabilityOverride[];
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeMinutes: number;
  horizonDays: number;
  durations: number[];         // allowed meeting lengths; ≥ 1 required to activate
  active: boolean;
  publicTokenHash: string | null; // SHA-256 of the booking token; the token is never stored
}

interface BookingEntity extends EntityBase<'booking'> {
  availabilityId: string | null;
  eventTitle: string;
  durationMinutes: number;
  start: IsoDateTime;
  end: IsoDateTime;
  visitorTimezone: TimeZoneId;
  visitorName: string;
  visitorEmail: string;
  visitorNotes: string;
  status: BookingStatus;
  cancelledAt: IsoDateTime | null;
  calendarEventId: string | null;
}
```

Visitors only ever see the public projection of an availability (display name,
event copy, durations, offered slots, and the enabled visitor fields);
availability and bookings stay in the workspace store.

### 8.8 Social post links

```ts
interface PostLinkEntity extends EntityBase<'post-link'> {
  postId: string;             // id in <DATA_DIR>/posts.json
  projectId: string | null;
  noteIds: string[];
  tags: string[];
}
```

The calendar merges the authoritative post with this entity by `postId`.
Publishing state is never copied into the workspace store.

### 8.9 Settings, snapshot, and export

```ts
interface WorkspaceSettings {
  ownerDisplayName: string;
  timezone: TimeZoneId;
  weekStartsOn: 0 | 1;            // 0 = Sunday, 1 = Monday
  defaultModule: WorkspaceModule;
  defaultCalendarView: CalendarView;
  backupRetention: number;
  bookingEnabled: boolean;
}

interface SettingsEntity extends EntityBase<'settings'>, WorkspaceSettings {}

interface WorkspaceSnapshot {
  schemaVersion: number;
  revision: number;         // global write counter
  savedAt: IsoDateTime;
  settings: SettingsEntity;
  entities: WorkspaceEntityCollections;
}

interface WorkspaceEntityCollections {
  notes: NoteEntity[];
  blocks: BlockEntity[];
  tasks: TaskEntity[];
  projects: ProjectEntity[];
  milestones: MilestoneEntity[];
  events: EventEntity[];
  plannerBlocks: PlannerBlockEntity[];
  bookings: BookingEntity[];
  availabilities: AvailabilityEntity[];
  postLinks: PostLinkEntity[];
}
```

Export contracts live beside them:

```ts
interface ExportManifestFile {
  path: string;             // workspace.json, media/<date>/<name>
  kind: ExportFileKind;     // 'data' | 'media'
  bytes: number;
  sha256: string;           // lowercase hex of the file bytes
}

interface ExportManifest {
  format: 'relate-workspace-export';
  formatVersion: 1;
  schemaVersion: number;
  exportedAt: IsoDateTime;
  includesMedia: boolean;
  entityCounts: Record<EntityCollectionKey, number>;
  files: ExportManifestFile[];
}

interface ExportWorkspaceFile {
  schemaVersion: number;
  revision: number;
  exportedAt: IsoDateTime;
  settings: SettingsEntity;
  entities: WorkspaceEntityCollections;
}

interface WorkspaceExportBundle {
  workspace: ExportWorkspaceFile;
  manifest: ExportManifest;
}
```

### 8.10 Links and backlinks

```ts
type LinkTargetType = EntityType | 'date';

type LinkRelation =
  | 'note-parent' | 'note-link' | 'note-date'
  | 'project-task' | 'project-note'
  | 'task-project' | 'task-note' | 'task-block'
  | 'event-project' | 'event-task' | 'event-note' | 'event-booking'
  | 'block-task' | 'block-project' | 'block-note'
  | 'milestone-project'
  | 'booking-event' | 'post-project' | 'post-note';

interface WorkspaceLink {
  fromType: EntityType;
  fromId: string;
  relation: LinkRelation;
  toType: LinkTargetType;
  toId: string;
}

type LinkIndex = Record<string, WorkspaceLink[]>; // key: `${toType}:${toId}`
```

Rules:

- A relationship is stored on the entity that owns it — `task.projectId`,
  `project.taskIds`, `project.noteIds`, `note.parentId`,
  `block.linkedNoteIds`, `block-time.linkedEntityId`, `event.noteIds`.
- Links are normalized from those fields on load into `LinkIndex`; a backlink
  is a lookup in that index, never a second stored field.
- Unlinking clears the owning field and leaves both entities untouched. A note
  attached to a project stays in Notes; a task unlinked from a project stays in
  Tasks.

---

## 9. Date, time, and recurrence conventions

All date math lives in `src/workspace/dates.ts`; recurrence lives in
`src/workspace/recurrence.ts`. No module reimplements either.

### 9.1 The three value kinds

| Type | Shape | Meaning | Example |
| --- | --- | --- | --- |
| `LocalDateKey` | `YYYY-MM-DD` | wall-clock day in the browser's timezone | `2026-11-15` |
| `LocalTimeKey` | `HH:mm` | wall-clock time of day, 24h | `09:30` |
| `IsoDateTime` | ISO 8601 UTC | a real instant, unambiguous | `2026-11-15T02:30:00.000Z` |

A calendar day is **not** a UTC day. `toDateKey()` uses `getFullYear()` /
`getMonth()` / `getDate()`, never `toISOString().slice(0, 10)`, so 23:45 local
stays on the same day. Instants are produced only when a moment is needed
(`combineLocalDateTime`, `localDateTimeToIso`) and read back with
`isoToDateKey` / `isoToTimeKey`.

### 9.2 All-day versus timed

- A date with no time is all-day: `isAllDay(dueDate, dueTime)`.
- A date with a time is timed: `isTimed(dueDate, dueTime)`.
- A time without a date is invalid: `validateDueDateTime` returns
  `"A due time needs a due date."` rather than dropping the time.
- Calendar overlap checks only compare timed entries; an all-day entry never
  conflicts with a timed one.

### 9.3 Day arithmetic is DST-safe

`addDays(key, n)` converts the key to UTC midnight, shifts by whole days, and
formats the result back. UTC has no DST, so the next key is always the next
calendar day:

| Transition (America/New_York) | Key arithmetic | Local day length |
| --- | --- | --- |
| spring forward, 2026-03-08 | `addDays('2026-03-07', 1) === '2026-03-08'` | 23 h |
| spring forward, 2026-03-08 | `addDays('2026-03-08', 1) === '2026-03-09'` | 24 h |
| fall back, 2026-11-01 | `addDays('2026-11-01', 1) === '2026-11-02'` | 25 h |

Never advance a day by adding 24 hours in milliseconds to a local instant: on
a 23-hour day that lands on the wrong date at some wall times, and on a 25-hour
day it repeats one. Key arithmetic makes the calendar day the unit, so that
class of bug cannot occur. Wall-clock time also keeps its meaning: 09:30 on
2026-03-07 is `14:30Z` (EST) and 09:30 on 2026-03-08 is `13:30Z` (EDT).

### 9.4 Month and week arithmetic

- `addMonths(key, n)` clamps to the target month's length:
  `2026-01-31 + 1 = 2026-02-28`, `2024-01-31 + 1 = 2024-02-29`.
- `addMonths` never overflows into the next month (no "February 31").
- `monthLength(year, month)`, `startOfMonth`, `endOfMonth` handle month grids.
- `startOfWeek(key, weekStartsOn = 1)` defaults to Monday and accepts `0` for
  Sunday; `endOfWeek` is the matching seventh day.

### 9.5 Recurrence

`nextOccurrence(rule, from)` returns the first occurrence **strictly after**
`from`:

| Rule | Next occurrence |
| --- | --- |
| `{ frequency: 'daily', interval: n }` | `from + n` days |
| `{ frequency: 'weekly' }` | `from + 7n` days (same weekday) |
| `{ frequency: 'weekly', weekdays: [1, 4] }` | next Monday or Thursday inside the interval window |
| `{ frequency: 'monthly', interval: n }` | same day `n` months later, clamped |
| `{ frequency: 'monthly', dayOfMonth: 31 }` | 31st, clamped in short months, restored in long ones |

`weekdays` uses `0 = Sunday … 6 = Saturday`. Invalid intervals, weekdays, or
`dayOfMonth` values throw instead of producing a surprise date.

Duplicate completion is prevented by an occurrence key,
`occurrenceKey(taskId, dueDate)` → `task-1@2026-11-15`:

- `planRecurrenceCompletion` returns `{ occurrenceKey, nextDueDate,
  shouldCreateNext, duplicate }`.
- `shouldCreateNext` is false when the next occurrence's key is already in
  `spawnedOccurrenceKeys` (every task's `recurrenceSourceKey`), so a retried
  completion creates exactly one next occurrence.
- The plan is deterministic: the same input always yields the same next date.
