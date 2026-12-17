# Spec Delta

## Purpose

Defines the local-first persistence contract for the whole workspace: one
authoritative store, safe autosave, versioned migrations, and portable export,
import, backup, and restore that never lose user data.

## ADDED Requirements

### Requirement: Single workspace store

All workspace entities and settings SHALL persist to one application-owned local
data store that survives browser reloads and server restarts. Writes SHALL be
atomic so that an interrupted write leaves the previous valid state rather than
a truncated store.

#### Scenario: Surviving a restart

- **WHEN** the user creates a note and a task, then restarts the application
- **THEN** both entities are present after restart

#### Scenario: Interrupted write

- **WHEN** a store write is interrupted before completion
- **THEN** the next load reads the last complete valid state without corruption

### Requirement: Autosave and failure reporting

Changes SHALL be persisted within two seconds of the edit, or immediately for
explicit save actions. A failed save SHALL be reported to the user, SHALL be
retried while the application remains open, and SHALL NOT discard the in-memory
change.

#### Scenario: Autosaved edit

- **WHEN** the user edits a task title and waits for the saving indicator to clear
- **THEN** the new title is present after a reload

#### Scenario: Transient save failure

- **WHEN** a save fails because the store is temporarily unavailable
- **THEN** the user is told the change is not yet saved, the change remains in the editor, and a later retry succeeds

### Requirement: Schema versioning and migrations

The store SHALL carry a schema version. On load, the application SHALL apply
forward migrations in order, SHALL be idempotent when a migration has already
run, and SHALL create a backup before migrating. A store written by a newer
unsupported version SHALL be opened read-only with a clear message rather than
being rewritten.

#### Scenario: Migrating an older store

- **WHEN** the application opens a store with an older schema version
- **THEN** it backs up the store, applies the required migrations, and records the new version

#### Scenario: Re-running a migration

- **WHEN** the application restarts after a successful migration
- **THEN** no migration is applied twice and entity counts are unchanged

#### Scenario: Newer unsupported store

- **WHEN** the application opens a store whose schema version is newer than it supports
- **THEN** it refuses to write, reports the incompatibility, and leaves the file untouched

### Requirement: Workspace export

The user SHALL be able to export the entire workspace as one portable file
containing every entity, links, settings, schema version, and export timestamp.
Export SHALL exclude OAuth tokens, API secrets, the workspace password, and
server logs. Media SHALL be represented by metadata and references by default,
with an option to include media files.

#### Scenario: Exporting data only

- **WHEN** the user exports the workspace without media
- **THEN** the file contains all entities and settings, media entries carry references without file bytes, and no secrets are present

#### Scenario: Exporting with media

- **WHEN** the user chooses to include media
- **THEN** the export contains the referenced media files and the import can resolve them

### Requirement: Workspace import

Import SHALL support replace and merge modes, SHALL validate the bundle and
schema version before writing, and SHALL show a summary of what will change.
Import SHALL be all-or-nothing, and a failed import SHALL leave the existing
workspace unchanged.

#### Scenario: Replace import

- **WHEN** the user imports a valid bundle in replace mode and confirms
- **THEN** the workspace matches the bundle and a pre-import backup exists

#### Scenario: Merge import with collisions

- **WHEN** the user imports a bundle in merge mode and an entity id already exists
- **THEN** the existing entity is kept or updated according to the chosen collision rule, and no duplicate id is created

#### Scenario: Invalid bundle

- **WHEN** the user imports a file that fails validation
- **THEN** the import is rejected with the reason and the current workspace is unchanged

### Requirement: Backup and restore

The application SHALL create automatic local backups on a configurable schedule,
SHALL retain a bounded number of recent backups, and SHALL create a safety
backup before any restore. Restoring SHALL require confirmation and SHALL report
the restored backup's timestamp.

#### Scenario: Automatic backup rotation

- **WHEN** the number of automatic backups exceeds the retention limit
- **THEN** the oldest automatic backup is removed and the newest is retained

#### Scenario: Restoring a backup

- **WHEN** the user restores a selected backup and confirms
- **THEN** a safety backup of the current state is created first and the workspace is replaced by the selected backup

### Requirement: Legacy data compatibility

Existing browser-stored posts and the server post store SHALL remain loadable
after the upgrade. The migration SHALL present each existing post once in the
unified calendar and SHALL NOT duplicate or alter publishing state.

#### Scenario: Existing local posts

- **WHEN** the workspace starts with posts stored only in the browser's existing local storage
- **THEN** those posts are migrated into the workspace and shown once on the calendar

#### Scenario: Existing server posts

- **WHEN** the server post store already contains scheduled and published posts
- **THEN** the calendar shows them with their existing status and the publishing pipeline continues to use the server copy

### Requirement: Multi-tab conflict handling

Workspace entities SHALL carry a revision. A save from a tab based on an older
revision SHALL be rejected as a conflict instead of overwriting newer content,
and the user SHALL be shown both versions and choose how to resolve them.

#### Scenario: Stale save from a second tab

- **WHEN** a note is edited in tab A and tab B saves an older revision
- **THEN** tab B receives a conflict, the newer revision is preserved, and the user can keep either version

#### Scenario: Normal single-tab save

- **WHEN** the user edits an entity in one tab with the current revision
- **THEN** the save succeeds and the revision increases by one
