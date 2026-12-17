# Proposal

## Why

Relate Social today is a strong single-purpose tool: a social-media scheduling
calendar with a composer, media library, and real publishing. But the work that
surrounds a content calendar — notes, plans, tasks, projects, meetings — lives in
separate apps, so the calendar shows only half of a person's actual time. This
change expands the existing app in place into a single-user, local-first
"super calendar" workspace that combines calendar, scheduling, notes, planning,
tasks, and projects, without giving up the working social-scheduling pipeline.

## What Changes

- Introduce a unified workspace shell with module navigation (Calendar, Planner,
  Notes, Tasks, Projects, Social) while preserving every existing social flow.
- Add **Notes**: a Notion-style page tree with a block/markdown editor,
  backlinks, tags, and pinning. Notes can be attached to calendar days, projects,
  and tasks.
- Add **Tasks**: first-class tasks with status, priority, due date/time,
  checklists/subtasks, recurrence, tags, and optional project/note links.
- Add **Projects**: project containers with status, health, milestones, linked
  tasks/notes, and list/board/timeline views.
- Add **Planner**: a daily/weekly planning surface that combines an agenda,
  time blocks, an unscheduled backlog, and a daily review/reflection flow.
- Add a **Unified Calendar**: one time surface that aggregates social posts,
  personal events, task due dates, project milestones, planner blocks, and
  bookings, with month/week/day/agenda views and drag-to-reschedule semantics
  per entity type.
- Add **Booking** (cal.com-style): availability rules, shareable booking links,
  and confirmed bookings that become calendar events. Local-first; no external
  calendar account required.
- Add **Global Search** and a command palette across notes, tasks, projects,
  events, posts, and settings, with keyboard-first quick capture.
- Add a **Local-first data layer**: one versioned workspace store on disk
  (server-owned) mirrored in the browser, autosave, schema migrations, and
  user-initiated export/import and backup/restore of the entire workspace.
- Keep social scheduling and publishing behavior compatible; the existing post
  store remains the delivery source of truth while posts become one entity type
  in the unified calendar.
- **Non-goals:** real-time multiplayer/team collaboration, cloud accounts,
  mobile native apps, AI generation, and third-party calendar sync (Google/
  Outlook) in this change. The data model leaves room for them later.

## Capabilities

### New Capabilities

- `workspace-shell`: application frame, module navigation, layout/state
  persistence, quick capture, keyboard shortcuts, and cross-module entry points.
- `workspace-notes`: page tree, block editor, markdown, tags, backlinks,
  pinning, and note-to-entity links.
- `workspace-tasks`: task lifecycle, priorities, due dates, subtasks,
  recurrence, tags, and task-to-project/note links.
- `workspace-projects`: project lifecycle, health/status, milestones,
  list/board/timeline views, and linked work.
- `workspace-planner`: daily/weekly agenda, time blocks, unscheduled backlog,
  and daily review/reflection.
- `workspace-calendar`: unified multi-entity calendar with views, filters,
  drag reschedule, conflict awareness, and social-post integration.
- `workspace-booking`: availability rules, public booking links, booking
  lifecycle, and booking-to-event conversion.
- `workspace-search`: global search, filters, ranking, and command-palette
  actions across workspace entities.
- `workspace-sync`: local-first persistence, versioned schema migrations,
  autosave, export/import, and backup/restore.

### Modified Capabilities

- None. The project has no existing OpenSpec capability specs; existing social
  scheduling behavior is preserved and integration requirements are captured in
  `workspace-calendar` rather than restated as a new baseline spec.

## Impact

- **Frontend:** `src/App.tsx` is refactored from a single calendar screen into a
  module router/shell; new feature modules under `src/features/*`; shared design
  tokens and components; new hooks for the workspace store.
- **Backend:** new Express routers for workspace entities, export/import, search,
  and booking; existing `/api/posts`, publishing, OAuth, media, and gate routes
  remain compatible. New on-disk workspace store beside the existing data dir.
- **Data:** a versioned workspace schema (pages/blocks, tasks, projects,
  milestones, events, planner blocks, bookings, availability, settings, links),
  migration runner, and a portable export bundle.
- **Public surface:** new unauthenticated (token-scoped) booking routes; existing
  password gate continues to protect the workspace.
- **Dependencies:** no new runtime service required; reuse React/Vite/Express.
  New client libraries only if the design proves they are needed (e.g. drag and
  drop), otherwise use native pointer events.
- **Tests/docs:** new unit/API tests for store, migrations, recurrence, calendar
  aggregation, booking rules, and export/import; knowledge-base updates.
- **Compatibility:** no breaking change to existing post creation, scheduling,
  publishing, OAuth, or media behavior. Existing localStorage/server post data
  must continue to load and migrate into the unified calendar view.
