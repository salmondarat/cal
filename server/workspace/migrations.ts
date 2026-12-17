// Ordered forward schema migrations for the workspace store.
//
// A migration upgrades a snapshot from the previous version to its own
// `version`. The store runs them in ascending order only when the stored
// version is older than the build's version; a snapshot already at or beyond a
// migration is left untouched, which makes restarts idempotent.

import type { WorkspaceSnapshot } from '../../src/types/workspace.ts';

export interface WorkspaceMigration {
  /** Schema version this migration upgrades the store to. */
  version: number;
  /** Pure transform from the previous version to this one. */
  migrate: (snapshot: WorkspaceSnapshot) => WorkspaceSnapshot;
}

export interface MigrationResult {
  snapshot: WorkspaceSnapshot;
  /** Target versions of the migrations that actually ran, in order. */
  applied: number[];
}

/**
 * Applies every migration newer than the snapshot's version, in ascending
 * order, up to and including `targetVersion`.
 *
 * A snapshot that already reached `targetVersion` yields an empty `applied`
 * list and is returned unchanged, so a second load never re-runs a migration.
 */
export function runMigrations(
  snapshot: WorkspaceSnapshot,
  migrations: WorkspaceMigration[],
  targetVersion: number,
): MigrationResult {
  let current = snapshot;
  const applied: number[] = [];
  const ordered = [...migrations].sort((a, b) => a.version - b.version);

  for (const migration of ordered) {
    if (migration.version > targetVersion) break;
    if (current.schemaVersion >= migration.version) continue;
    current = migration.migrate(current);
    current = { ...current, schemaVersion: migration.version };
    applied.push(migration.version);
  }

  // Keep the recorded version in step with the build when the last migration
  // lands on the target; this is a no-op for a well-formed migration chain.
  if (current.schemaVersion < targetVersion) {
    current = { ...current, schemaVersion: targetVersion };
  }

  return { snapshot: current, applied };
}

/**
 * Built-in migration chain. Version 1 is the initial schema, so there is
 * nothing to migrate from yet. Future schema bumps append an entry here and
 * raise `WORKSPACE_SCHEMA_VERSION`; the store applies the gaps in order.
 */
export const WORKSPACE_MIGRATIONS: WorkspaceMigration[] = [];
