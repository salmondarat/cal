# Tasks

## 1. Foundation

- [x] 1.1 Add `react-router-dom` and `fflate` to `package.json` and confirm `pnpm install` succeeds and `pnpm lint` still passes on the untouched app.
- [x] 1.2 Create shared workspace contracts in `src/types/workspace.ts` (entity base, entity types, links, settings, snapshot, export manifest) and confirm `pnpm lint` reports no type errors.
- [x] 1.3 Implement centralized date/time helpers in `src/workspace/dates.ts` (local date keys, all-day vs timed, DST-safe day math) and verify unit tests cover spring-forward, fall-back, and month-end cases.
- [x] 1.4 Implement the recurrence engine in `src/workspace/recurrence.ts` for daily, weekly, selected-weekday, and monthly rules, and verify unit tests cover next-occurrence, month-end, and duplicate-completion cases.
- [x] 1.5 Add workspace entity tints and shared primitives (module header, empty state, chip, field, dialog) to `src/index.css`, and verify the existing calendar screens still render with unchanged social colors.
- [x] 1.6 Document the entity model and date conventions in `docs/knowledge-base/04-data-and-storage.md`, and verify the document matches the implemented types.

## 2. Workspace repository and API

- [x] 2.1 Create `server/workspace/store.ts` with schema version, in-memory snapshot, atomic temp-write + fsync + rename, and a serialized write queue; verify an API test reads back a created entity after a simulated interrupted write.
- [x] 2.2 Add the migration runner with pre-migration backups and read-only handling for newer schema versions; verify tests cover older-store migration, idempotent restart, and newer-store refusal.
- [x] 2.3 Add workspace CRUD routes (`GET /api/workspace`, `POST/PATCH/DELETE /api/workspace/entities/:type[/:id]`) with `baseRevision` checks and `409` conflicts; verify API tests cover create, update, stale update, soft delete, and purge.
- [x] 2.4 Add repository-level link normalization and backlink derivation; verify unit tests cover project-task links, note backlinks, and unlink-without-delete behavior.
- [x] 2.5 Add backup creation and retention helpers in `server/workspace/backups.ts`; verify tests create more backups than the retention limit and confirm the oldest is removed.
- [x] 2.6 Update `docs/knowledge-base/01-architecture.md` and `04-data-and-storage.md` with the workspace store, API, revision rules, and backup paths; verify each documented command/path exists in the code.

## 3. Client store and shell

- [x] 3.1 Implement `src/workspace/store.ts` with optimistic updates, a debounced save queue (600 ms, 2 s flush), rollback on `409`, and `BroadcastChannel` refresh; verify unit tests cover optimistic apply, rollback, and queued retry.
- [x] 3.2 Implement the workspace API client and snapshot loader in `src/workspace/api.ts`; verify a test hydrates a store from a mocked snapshot and reports a failed save without dropping the edit.
- [x] 3.3 Add `HashRouter`, route table, and lazy module loading; verify direct navigation to each module URL restores that module and `pnpm build` produces split chunks.
- [x] 3.4 Build the shell navigation, active-module state, and session restoration; verify a reload after choosing Planner restores Planner and its last date.
- [ ] 3.5 Implement global quick capture (task/note/event/planner block) from every module; verify creating a task from Notes adds it to Tasks and the planner backlog.
- [ ] 3.6 Implement keyboard shortcuts and the focus-safe handler; verify typing a shortcut key inside the note editor inserts text and does not navigate.
- [ ] 3.7 Implement overlay focus trap, Escape dismissal, and focus return; verify with keyboard-only navigation that focus returns to the trigger after closing.
- [ ] 3.8 Implement the narrow-viewport navigation surface and verify a 360 px viewport reaches every module without horizontal scrolling.
- [ ] 3.9 Move the existing social calendar/composer/media/settings surfaces behind the `social` route without behavior changes; verify the existing post/OAuth/media tests still pass and a manual composer smoke test succeeds.
- [ ] 3.10 Update `docs/knowledge-base/03-frontend.md` with the shell, routes, store, and shortcuts; verify the documented shortcuts match the implementation.

## 4. Notes

- [ ] 4.1 Implement the page tree with create, rename, nest, reorder, archive, restore, and purge; verify reducer tests cover nesting, restore position, and purge.
- [ ] 4.2 Build the block editor with paragraph, heading, list, to-do, quote, code, callout, and divider blocks; verify insert, reorder, convert, and delete persist across a store round-trip.
- [ ] 4.3 Add Markdown typing shortcuts and single-page Markdown export; verify tests cover heading/list shortcuts and exported block order/nesting.
- [ ] 4.4 Add page tags, internal page links, and the derived backlink panel; verify adding a link creates the backlink and removing it clears the backlink.
- [ ] 4.5 Add note links to dates, projects, and tasks, including unlink-without-delete; verify a linked note appears on the date/entity and survives unlinking.
- [ ] 4.6 Add autosave status and save-failure reporting in the note editor; verify a forced save failure keeps the edit and shows the error.
- [ ] 4.7 Add note tests for empty-title validation, deep nesting, and archive retention; verify `pnpm test` passes the new note suite.
- [ ] 4.8 Document notes in `docs/knowledge-base/03-frontend.md` and a new `docs/notes.md`; verify the Markdown export instructions work as written.

## 5. Tasks

- [ ] 5.1 Implement task creation, title validation, status lifecycle, completion timestamps, priority, and normalized tags; verify API and reducer tests cover each transition and empty-title rejection.
- [ ] 5.2 Add optional due date/time with all-day rules and rejection of time-without-date; verify tests cover all-day placement and the invalid input.
- [ ] 5.3 Implement subtasks/checklists and derived parent progress; verify tests cover 50% progress, open subtasks after parent completion, and deletion.
- [ ] 5.4 Wire the recurrence engine into task completion so exactly one next occurrence is created; verify a duplicate completion request still yields one occurrence.
- [ ] 5.5 Build task list views with combined status/priority/project/tag/date filters and persisted sort/view state; verify reload restores the same filtered view.
- [ ] 5.6 Expose dated tasks to the calendar selector and undated tasks to the planner backlog; verify a dated task appears on its date and an undated task appears only in the backlog.
- [ ] 5.7 Add task API/reducer tests for revision conflicts and archived-task visibility; verify `pnpm test` passes the new task suite.
- [ ] 5.8 Document task states, recurrence, and filters in `docs/tasks.md`; verify the documented examples match the UI labels.

## 6. Projects

- [ ] 6.1 Implement project creation, status, start/target dates, validation, and archive; verify tests reject target-before-start and keep linked work after archive.
- [ ] 6.2 Implement derived health (overdue milestones/tasks, target proximity) with manual override and override removal; verify tests cover On track, At risk, and Off track cases.
- [ ] 6.3 Implement milestones with due dates, completion timestamps, and overdue flags; verify tests cover overdue and completion.
- [ ] 6.4 Implement task/note linking and unlink-without-delete; verify linking shows in both project and owning module and unlinking preserves the entity.
- [ ] 6.5 Implement progress calculation excluding Cancelled tasks and showing not-started for zero eligible tasks; verify tests cover 50%, zero-eligible, and all-done cases.
- [ ] 6.6 Build project list/board/timeline views and persist the selected view; verify board grouping and timeline placement with dated tasks/milestones.
- [ ] 6.7 Build project detail with inline task completion and progress refresh; verify completing a task there updates Tasks and the progress value.
- [ ] 6.8 Expose project target dates and milestones to the calendar and add the project filter; verify filtering the calendar to a project shows only its entries.
- [ ] 6.9 Document project health and progress rules in `docs/projects.md`; verify the formulas match the tests.

## 7. Planner

- [ ] 7.1 Build the daily plan combining time blocks, tasks, events, posts, milestones, bookings, and linked notes in chronological/all-day order; verify a mixed-day test renders the expected order.
- [ ] 7.2 Implement time block create/edit/move/resize/delete with start-before-end validation and optional task/project/note links; verify tests cover valid/invalid blocks and link display.
- [ ] 7.3 Build the seven-day week view with drag scheduling and date assignment; verify dragging a backlog task to Thursday sets Thursday as its due date and removes it from backlog.
- [ ] 7.4 Implement the unscheduled backlog with project/priority/tag filters; verify a scheduled task leaves the backlog and a filtered backlog shows only matching tasks.
- [ ] 7.5 Implement daily review with one linked note per date and edit-without-duplication; verify reopening a date shows saved answers and saving twice updates the same note.
- [ ] 7.6 Implement carry-over of incomplete past items without duplication; verify carrying a task to today changes its due date and removes it from yesterday.
- [ ] 7.7 Verify planner/calendar consistency in both directions through store selectors; add tests for block move reflected in planner and task move reflected in calendar.
- [ ] 7.8 Document the planner, review, and carry-over behavior in `docs/planner.md`; verify the documented flow matches the UI.

## 8. Unified calendar

- [ ] 8.1 Implement the aggregation selector covering posts, events, tasks, milestones, planner blocks, and confirmed bookings with one entry per entity/date; verify tests cover mixed days and no duplicates after edits.
- [ ] 8.2 Build month, week, day, and agenda views with navigation, today control, date selection, and persisted view state; verify each view renders a fixed fixture and reload restores it.
- [ ] 8.3 Implement personal event CRUD with all-day/timed, location, description, links, and start/end validation; verify create, edit, delete, and invalid-range tests pass.
- [ ] 8.4 Implement reschedule adapters for events, tasks, milestones, planner blocks, and social posts, including `publishAt` refresh for posts and no silent booking moves; verify adapter unit tests and a posts API integration test.
- [ ] 8.5 Implement combined entity/project/platform/tag/status filters with visible counts and session persistence; verify filter combinations and counts in tests.
- [ ] 8.6 Implement overlap detection that ignores all-day vs timed pairs and remains informational; verify overlapping timed entries are flagged and all-day/timed pairs are not.
- [ ] 8.7 Implement social post refresh from the posts API without discarding unsaved local edits, reporting conflicts when both sides changed; verify tests cover status refresh and local-edit conflict.
- [ ] 8.8 Implement quick create from a date cell for task/event/note/time block; verify the created entity appears on that date.
- [ ] 8.9 Add DST and timezone tests for calendar placement and post publish timezone preservation; verify spring-forward and fall-back fixtures.
- [ ] 8.10 Document the unified calendar, reschedule semantics, and conflict rules in `docs/calendar.md`; verify the adapter table matches the code.

## 9. Search and command palette

- [ ] 9.1 Build the memoized search index over notes, tasks, projects, events, planner blocks, posts, bookings, milestones, and settings; verify title, body, and tag matches plus incremental updates after a save.
- [ ] 9.2 Implement ranking (title over body, prefix over substring, recency tie-break) and filters by type/project/tag/status/date range; verify ranking and combined-filter tests.
- [ ] 9.3 Implement the command registry and palette actions (create task/note/event/block, navigate, search, export, settings) with keyboard execution; verify "new task" opens quick capture and "Open Planner" navigates.
- [ ] 9.4 Implement arrow/Enter/Escape navigation, active-result announcement, recent items on empty query, and no-results state; verify keyboard-only selection and empty states.
- [ ] 9.5 Enforce search privacy by excluding tokens, secrets, password, and out-of-store files; verify a token-fragment search returns nothing.
- [ ] 9.6 Document search ranking, filters, and palette commands in `docs/search.md`; verify the command list matches the registry.

## 10. Booking

- [ ] 10.1 Implement availability configuration (weekly windows, timezone, date overrides, buffers, notice, horizon, durations) with activation validation; verify tests cover each rule and incomplete activation.
- [ ] 10.2 Implement server-side slot computation from rules, buffers, notice, horizon, bookings, and blocking entries with owner/visitor timezone conversion; verify unit tests for each constraint and timezone.
- [ ] 10.3 Add tokenized public routes (`/api/public/booking/:token`, submit, cancel) with hashed tokens, field allow-listing, rate limiting, and gate exemption scoped to the prefix; verify unauthorized workspace endpoints remain gated and invalid tokens return not-found.
- [ ] 10.4 Implement atomic booking creation with double-booking prevention under concurrent requests; verify a two-request test confirms exactly one booking and one unavailable result.
- [ ] 10.5 Implement cancel and reschedule flows that atomically release/claim slots and update the linked calendar event; verify cancellation removes the event and reschedule moves it.
- [ ] 10.6 Block independent deletion of booking-linked events and route the owner to cancel the booking; verify the calendar reports the required action.
- [ ] 10.7 Build the public SPA route `/#/book/<token>` before the workspace lock screen and the owner booking-management views (upcoming/past/cancelled); verify a visitor can book without the password and the owner sees the booking.
- [ ] 10.8 Add the `.ics` calendar file for confirmed bookings with correct start/end/title/timezone; verify the generated file parses and matches the booking.
- [ ] 10.9 Document availability, public links, privacy, and booking lifecycle in `docs/booking.md`; verify the documented public URL pattern matches the route.

## 11. Sync, export, import, and backups

- [ ] 11.1 Implement data-only export using `fflate` with entities, links, settings, schema version, timestamp, and secret exclusion; verify the export test inspects the zip and finds no token/password values.
- [ ] 11.2 Implement include-media export with referenced media files and checksums; verify the archive contains the media files and the manifest matches.
- [ ] 11.3 Implement staged import validation (schema, checksum, required fields) with a change summary and all-or-nothing replace mode; verify an invalid bundle leaves the workspace byte-identical and a valid replace creates a pre-import backup.
- [ ] 11.4 Implement merge mode with deterministic id collision rules (newer `updatedAt` wins, otherwise keep local and report); verify duplicate-id and mixed-age tests.
- [ ] 11.5 Implement automatic backups, retention rotation, manual backup, and restore with a pre-restore safety backup and confirmation; verify restore replaces the workspace and reports the backup timestamp.
- [ ] 11.6 Implement the legacy post migration from browser storage into `posts.json`, keyed by post id, and verify running it twice creates no duplicates and preserves publish state.
- [ ] 11.7 Add migration/export/import/backup tests for crash-safety and newer-schema refusal; verify the full new suite passes.
- [ ] 11.8 Document export/import/backup and recovery in `docs/backup.md`; verify the documented restore steps work against a test backup.

## 12. Integration and release verification

- [ ] 12.1 Verify cross-module consistency end to end: create a note/task/project/event/block, link them, confirm calendar/planner/search views agree after a reload.
- [ ] 12.2 Verify social scheduling is unchanged end to end: compose, schedule, drag, publish-now/dry-run path, post manager, media library, and settings; record the result in the smoke checklist.
- [ ] 12.3 Run `pnpm lint`, `pnpm test`, `pnpm build`, and `pnpm build:server`; confirm every command exits 0 and record the output.
- [ ] 12.4 Run the manual smoke checklist at 360 px, 768 px, and desktop widths for every module, including keyboard-only navigation and overlay focus behavior.
- [ ] 12.5 Update `README.md`, `docs/knowledge-base/README.md`, and the affected knowledge-base chapters with the new modules and entry points; verify every linked file exists.
- [ ] 12.6 Review the final diff for secret leakage, gate exemptions, and stale feature flags; confirm `.secrets/`, exports, and backups remain excluded from git.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result and remove temporary smoke artifacts.

## Notes

- 2026-11-15 — timezone-fragile test fixed. `tests/posts-api.test.ts`
  ("inline base64 media is stored to today and referenced") built the expected
  media folder from `new Date().toISOString().slice(0, 10)` (a UTC date), while
  `server/posts-api.ts` writes the folder for the **server's local date**
  (`getFullYear`/`getMonth`/`getDate`). In any zone ahead of UTC the two differ
  for part of the day, so the suite failed (seen at 01:40 WIB: expected
  `2026-11-14`, stored `2026-11-15`). The assertion now uses the `folderDate`
  returned by the API and verifies it equals `localDateString()`, so it passes
  in both local and `TZ=UTC` runs and still pins the local-date convention.
  No application behavior changed; conventions are recorded in `design.md`
  (§11 testing strategy) and `docs/knowledge-base/04-data-and-storage.md` §3.
