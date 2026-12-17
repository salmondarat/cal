# Design

## Context

See `proposal.md` for motivation and `specs/*/spec.md` for required behavior.

Current constraints found in the repo:

- Frontend is React 19 + Vite + TypeScript, with a single `src/App.tsx` that
  owns calendar state and conditional modals. There is no router and no state
  library. Styling uses CSS variables in `src/index.css` plus Tailwind v4.
- Backend is Express (`server.ts` + `server/*`), TypeScript, with JSON file
  persistence. Posts live in `<DATA_DIR>/posts.json` and are mirrored to
  `localStorage`; connections live in `.secrets/connections.json`.
- Drag-and-drop is native HTML5 DnD (`application/x-relate-post`), not a
  library.
- `APP_PASSWORD` gate wraps every route except `/gate/*`,
  `/api/gate/status`, and `/api/public-media/*`.
- Tests use `node:test` against pure modules and the exported Express `app`.
- The project has no existing OpenSpec capability specs.

## Goals / Non-Goals

**Goals:**

- Add the new modules without a rewrite and without breaking the existing
  social composer, calendar, media, OAuth, or publish pipeline.
- One reactive workspace snapshot shared by all modules, so a change in Tasks
  is visible in Planner and Calendar without a reload.
- Local-first operation against the existing local server, with atomic writes,
  versioned migrations, and portable export/import/backup.
- Keep the public booking surface isolated from workspace data and credentials.

**Non-Goals:**

- Multi-user accounts, real-time collaboration, or a hosted cloud database.
- Third-party calendar sync (Google/Outlook), email delivery, push
  notifications, or native mobile apps.
- Rich inline text spans in notes (bold/italic mixed inside a paragraph) in
  this change; block-level formatting and Markdown are in scope.
- Replacing the existing publish pipeline or post data model.

## Decisions

### 1. Feature-module frontend with a hash router

Add `react-router-dom` with `HashRouter` and split `src/App.tsx` into:

```
src/features/shell/        navigation, layout, quick capture, shortcuts
src/features/calendar/     unified calendar + personal events
src/features/planner/      day/week planner, time blocks, review
src/features/notes/        page tree, block editor, backlinks
src/features/tasks/        task list, detail, recurrence UI
src/features/projects/     project detail, list/board/timeline
src/features/booking/      availability, public booking, management
src/features/search/       global search + command palette
src/features/social/       existing calendar/composer/media/post UI, wrapped
src/workspace/             store, API client, selectors, shared types
```

`HashRouter` is chosen because the Express backend does not serve the SPA and
production hosting would otherwise need a catch-all rewrite for deep links.
Alternatives: path-based React Router (rejected: requires host rewrite),
hand-rolled hash router (rejected: reimplements nested routes, history, and
focus handling). Modules are lazy-loaded with `React.lazy` to keep the initial
bundle near its current size.

The existing social UI is moved behind a `social` route without changing its
components' behavior. `App.tsx` becomes the shell provider; existing modals
remain mounted from the shell so their state survives module switches.

### 2. Server-owned workspace store, browser-mirrored

Add `<DATA_DIR>/workspace/workspace.json` as the authoritative store, with
`<DATA_DIR>/workspace/backups/` for automatic backups. The server loads it once
into memory, serves a snapshot, and serializes mutations through one write
queue. Each write goes to a temp file in the same directory, then `fsync` +
`rename` to make it atomic. The browser keeps an optimistic mirror in a
`WorkspaceStore` built on React 19's `useSyncExternalStore`.

Why not IndexedDB as the authority: bookings must be enforced server-side,
export/import and backups are simpler with files, and the existing posts store
is already server-side. Why not SQLite: it adds a native dependency for a
single-user, modest dataset; the JSON store is behind a repository interface so
a later migration to SQLite does not change the API. Why not a browser-only
store: public booking tokens and cross-tab conflict checks need one arbiter.

### 3. Entity model and revisions

All entities share:

```ts
type EntityBase = {
  id: string;              // <type>-<timestamp>-<random>
  type: EntityType;
  revision: number;        // starts at 1, increments on every accepted write
  createdAt: string;       // ISO UTC
  updatedAt: string;       // ISO UTC
  archivedAt?: string;     // soft delete
};
```

Entity types: `note`, `block` (owned by a note), `task`, `project`,
`milestone`, `event`, `block-time` (planner), `booking`, `availability`,
`post-link` (metadata only; the post itself stays in `posts.json`), `settings`.
Collections are stored in one `workspace.json` alongside `schemaVersion` and a
global `revision`.

Links are stored on the entity that owns the relationship (`projectId`,
`noteIds`, `taskIds`, `linkedEntityId` on planner blocks) and are normalized
into a link index on load. Backlinks are derived, never stored twice.

Write API: `PATCH /api/workspace/entities/:type/:id` with `baseRevision`.
The server accepts only when `baseRevision === current.revision`, increments
the revision, and returns the updated entity. A mismatch returns `409` with the
current server entity, which the client surfaces as a conflict rather than
overwriting. Deletes are soft (`archivedAt`) unless the user purges a note or
backup.

### 4. Client store and autosave

`WorkspaceStore` holds:

- `snapshot` (entities, settings, schemaVersion, revision),
- per-entity `pending` mutations and a save queue,
- `conflicts` and `lastError` for UI.

Edits apply optimistically, then debounce 600 ms per entity (hard flush at 2 s)
to the API. On `409`, the optimistic value is rolled back and the conflict is
shown with both versions. `BroadcastChannel('workspace')` notifies other tabs of
accepted writes, so tabs refresh rather than holding stale snapshots. A tab's
stale save is still rejected by revision, which is the authoritative guard.

### 5. Client-side selectors for aggregation and search

The unified calendar, planner, and search are selectors over the in-memory
snapshot plus the existing posts snapshot. This keeps filtering and drag
interactions instant and avoids a server round-trip per view. Posts are merged
by post id; social fields remain read-only to the workspace store, and edits
route through the existing `/api/posts` endpoints.

Search builds a memoized inverted index over title, body, tags, and type, with
prefix and recency scoring. It updates incrementally as entities change. If the
store ever exceeds a practical size (roughly >20k entities or >50 MB), the
repository interface can be backed by a server-side index without changing the
UI contract. Command actions are registered by each module under a shared
registry, so the palette does not import every feature.

### 6. Calendar reschedule adapters

The calendar renders one generic entry type and delegates moves to an adapter
per entity:

| Entity | Move behavior |
| --- | --- |
| `event` | update start/end, preserving duration |
| `task` | update due date (or due date-time when dropped on a time slot) |
| `milestone` | update due date |
| `block-time` | update start/end, preserving duration |
| `post` | PATCH `/api/posts/:id` with new date/time, then refresh `publishAt` |
| `booking` | not movable; opens the reschedule flow |

This keeps view code free of entity branches and makes the semantics testable
as pure functions.

### 7. Notes editor: block list, not a rich-text engine

Notes are an ordered list of typed blocks. Each editable block uses a
`textarea` (or an input for headings/to-do labels) with Markdown shortcuts on
space/Enter and a read-mode Markdown renderer for inline emphasis. This avoids
contenteditable selection bugs and a ProseMirror/TipTap dependency while still
meeting the block editor, Markdown, nesting, and backlink requirements.
Alternatives: TipTap (rejected for this change: large surface and migration
cost), raw Markdown editor (rejected: does not meet per-block operations).

### 8. Recurrence and date handling

Implement a small pure recurrence module for the required subset (daily,
weekly, selected weekdays, monthly) with explicit month-end and DST tests. Do
not add an RRULE library. Booking timezone conversion uses `Intl.DateTimeFormat`
with `timeZone` and stores instants in UTC; local calendar dates stay
`YYYY-MM-DD` as the existing app already does. All date math is centralized in
`src/workspace/dates.ts` and `server/workspace/time.ts` so the planner,
calendar, tasks, and booking share one interpretation.

### 9. Public booking surface

Public booking lives in the SPA at `/#/book/<token>` and calls
`/api/public/booking/*`. The Express gate is extended to exempt only that
prefix. The React root checks the route before the workspace lock screen, so a
visitor never needs the password. The server:

- stores only a SHA-256 hash of the token,
- returns only owner display name, event title/description, durations, slots,
  and enabled visitor fields,
- computes and confirms slots server-side in one mutex-protected transaction,
- rate-limits public requests in memory.

Alternative: a server-rendered HTML page (rejected: duplicates the design
system and static asset serving; the SPA route is already isolated by API
contract). Confirmed bookings create linked `event` entities; deleting such an
event is blocked in favor of cancelling the booking.

### 10. Export, import, and migrations

Export is a zip produced with `fflate`:

```
workspace.json        entities, links, settings, schemaVersion, exportedAt
media/...             only when "include media" is selected
manifest.json         file counts, sizes, checksums
```

The default export omits media bytes and records references. Secrets
(`.secrets/*`, `APP_PASSWORD`, OAuth tokens, logs) are never included. Import
validates schema and checksums into a staging directory, shows a summary, then
swaps atomically in replace mode or applies deterministic merge rules in merge
mode (incoming wins only when its `updatedAt` is newer; otherwise keep local and
report the id). A pre-import backup is always written.

Migrations are an ordered array of `{ version, migrate(store) }` in the server
repository. On load, if `storedVersion < current`, the server copies the store to
`backups/pre-migrate-<version>-<timestamp>.json`, applies migrations in order,
and writes the new version. If `storedVersion > current`, it opens read-only.

Legacy posts are mirrored, not duplicated: the workspace stores a `post-link`
entity keyed by post id for notes/links, while the calendar merges the
authoritative `posts.json` entry. Browser-only posts are imported once into
`posts.json` on first run, then removed from local storage after the server
confirms.

### 11. Testing strategy

- Pure unit tests (`node:test`) for recurrence, date/DST handling, progress and
  health derivation, conflict detection, search ranking, slot computation,
  export validation, and merge rules.
- API tests against the exported Express `app` with a temporary
  `RELATE_DATA_DIR` for CRUD, revisions/409, migrations, export/import,
  booking concurrency (two simultaneous requests), and gate exemption.
- Existing post/OAuth/media tests must keep passing unchanged.
- Date-sensitive tests must use the same convention as the code they exercise:
  local date keys (`localDateString`) for local-date folders such as
  `<DATA_DIR>/media/<date>/`, ISO UTC instants for `publishAt`. `tests/posts-api.test.ts`
  previously derived the expected inline-media folder from
  `toISOString().slice(0, 10)` and failed whenever the server's local date was
  ahead of UTC (for example 01:40 WIB); it now reads the `folderDate` from the
  API response and checks it against `localDateString()`.
- UI verification is a scripted manual smoke checklist, since no browser test
  runner is currently installed; adding one is a separate change.

### 12. Styling and accessibility

Reuse the existing tokens and primitives; new modules add `--type-*` tints for
entity types (note/task/project/event/booking) alongside the existing channel
palette. All interactive controls are keyboard reachable, overlays trap and
restore focus, and color is never the only signal for status or conflicts.

## Risks / Trade-offs

- **Single JSON store grows with notes** → cap per-note size, keep media out of
  the store, monitor file size, and keep the repository interface so SQLite can
  replace it without API changes.
- **Plain-text block editor feels less capable than Notion** → Markdown
  shortcuts and rendered read mode in v1; rich inline spans are a follow-up.
- **Client-side search over a full snapshot** → acceptable at single-user
  scale; move the index server-side behind the same interface if volume grows.
- **SPA public booking page ships the workspace bundle** → the API exposes no
  workspace data to the public route, and the gate exemption is prefix-scoped;
  a server-rendered page can replace the shell later without changing the API.
- **Revision conflicts frustrate multi-tab users** → broadcast accepted writes
  so tabs refresh quickly; conflicts show both versions with a one-click choice.
- **DST and month-end recurrence bugs** → pure centralized date module with
  explicit transition and month-end tests before UI work.
- **Legacy dual source (localStorage + posts.json) can duplicate posts** →
  idempotent import keyed by post id, server copy authoritative, and a test
  that runs the migration twice.
- **Export/import zip dependency** → `fflate` is small and works in Node and the
  browser; checksums and staging protect against partial imports.
- **No offline write queue** → "local-first" here means the local server owns
  the data; if it is unreachable, edits stay in memory with a visible retry
  error. A durable outbox can be added later without changing the specs.

## Migration Plan

1. Add the workspace repository, schema, atomic writes, backups, and read/write
   API alongside the existing posts API. No UI change; ship dark.
2. Add the client store and shell/hash routes with the existing social calendar
   as the default route. Verify no regression in composer, publishing, media,
   OAuth, and gate behavior.
3. Enable Notes and Tasks, then Projects and Planner; each reads/writes the
   same store and appears in the calendar selector.
4. Add unified calendar aggregation and reschedule adapters; keep the existing
   month/week/day social views available in the Social module.
5. Add search/command palette, then availability and public booking behind a
   settings toggle.
6. Add export/import, automatic backups, and the legacy-post migration; run the
   full test suite and the manual smoke checklist.
7. Rollback: disable new routes via a workspace setting and keep the existing
   `App.tsx` social path; the workspace store is additive. If a migration is
   bad, restore the pre-migration backup. Schema migrations are forward-only
   and never rewrite a newer store.
8. Deploy with `pnpm install` (new client/router/zip dependencies), `pnpm lint`,
   `pnpm test`, `pnpm build`, and `pnpm build:server`; no database or external
   service is required.
