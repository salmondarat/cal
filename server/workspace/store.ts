// Authoritative workspace store, server-owned and browser-mirrored.
//
// One JSON file holds every workspace entity plus settings and schema version.
// Writes are atomic (temp file + fsync + rename) so a crash mid-write leaves the
// previous valid store untouched, and every mutation is funnelled through one
// serialized queue so two requests can never interleave their JSON.
//
// On load the store reconciles the on-disk schema version:
//   - older than this build  → back up the file, run forward migrations, write
//     the new version (idempotent on restart);
//   - newer than this build  → open read-only and refuse all writes, leaving the
//     file untouched;
//   - unreadable             → open read-only so data is never silently lost.
//
// The store keeps the snapshot in memory after the first load. Callers mutate a
// cloned draft and the store persists it; they never touch the cached object.

import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.ts';
import type {
  EntityCollectionKey,
  SettingsEntity,
  WorkspaceEntityCollections,
  WorkspaceSnapshot,
} from '../../src/types/workspace.ts';
import { createPreMigrationBackup } from './backups.ts';
import { runMigrations, WORKSPACE_MIGRATIONS, type WorkspaceMigration } from './migrations.ts';

/** On-disk schema version this build understands. */
export const WORKSPACE_SCHEMA_VERSION = 1;

const COLLECTION_KEYS: EntityCollectionKey[] = [
  'notes',
  'blocks',
  'tasks',
  'projects',
  'milestones',
  'events',
  'plannerBlocks',
  'bookings',
  'availabilities',
  'postLinks',
];

/** Thrown when a write is attempted against a read-only store. */
export class WorkspaceReadOnlyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceReadOnlyError';
  }
}

export interface WorkspacePaths {
  dir: string;
  file: string;
  backups: string;
}

/** Filesystem layout of the workspace under a data directory. */
export function workspacePaths(dataDir: string): WorkspacePaths {
  const dir = path.join(dataDir, 'workspace');
  return {
    dir,
    file: path.join(dir, 'workspace.json'),
    backups: path.join(dir, 'backups'),
  };
}

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Empty collections in the shape the snapshot expects. */
export function emptyCollections(): WorkspaceEntityCollections {
  return {
    notes: [],
    blocks: [],
    tasks: [],
    projects: [],
    milestones: [],
    events: [],
    plannerBlocks: [],
    bookings: [],
    availabilities: [],
    postLinks: [],
  };
}

/** Default settings entity for a fresh workspace. */
export function createDefaultSettings(timestamp: string): SettingsEntity {
  return {
    id: 'settings',
    type: 'settings',
    revision: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    ownerDisplayName: '',
    timezone: localTimezone(),
    weekStartsOn: 1,
    defaultModule: 'calendar',
    defaultCalendarView: 'month',
    backupRetention: 10,
    bookingEnabled: false,
  };
}

/** A fresh, valid snapshot with no entities. */
export function createEmptySnapshot(
  schemaVersion = WORKSPACE_SCHEMA_VERSION,
  now: Date = new Date(),
): WorkspaceSnapshot {
  const timestamp = now.toISOString();
  return {
    schemaVersion,
    revision: 0,
    savedAt: timestamp,
    settings: createDefaultSettings(timestamp),
    entities: emptyCollections(),
  };
}

/**
 * Coerces an arbitrary parsed value into a complete snapshot. Missing or
 * malformed collections become empty rather than crashing the server, so a
 * hand-edited or partially-written store still loads.
 */
export function normalizeSnapshot(raw: unknown, fallbackVersion = WORKSPACE_SCHEMA_VERSION): WorkspaceSnapshot {
  const record = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const base = createEmptySnapshot(fallbackVersion);
  const entities = emptyCollections();
  for (const key of COLLECTION_KEYS) {
    const value = record.entities?.[key];
    if (Array.isArray(value)) entities[key] = value;
  }
  const settings = record.settings && record.settings.type === 'settings'
    ? (record.settings as SettingsEntity)
    : base.settings;
  return {
    schemaVersion: Number.isFinite(record.schemaVersion) ? record.schemaVersion : fallbackVersion,
    revision: Number.isFinite(record.revision) ? record.revision : 0,
    savedAt: typeof record.savedAt === 'string' ? record.savedAt : base.savedAt,
    settings,
    entities,
  };
}

/**
 * Reads and normalizes a snapshot file. Returns null when the file is missing
 * or unparseable, so callers can fall back to a fresh workspace.
 */
export function readSnapshotFile(file: string, fallbackVersion = WORKSPACE_SCHEMA_VERSION): WorkspaceSnapshot | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeSnapshot(parsed, fallbackVersion);
  } catch {
    return null;
  }
}

/**
 * Writes a snapshot atomically: temp file in the same directory, fsync the
 * bytes, then rename over the target. A failure before the rename leaves the
 * previous file intact and removes the half-written temp file.
 */
export function writeSnapshotAtomic(file: string, snapshot: WorkspaceSnapshot): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.workspace.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
  );
  const data = JSON.stringify(snapshot, null, 2);
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // The temp file may already be gone; nothing to clean up.
    }
    throw error;
  }
  // Best-effort directory fsync so the rename itself survives a power loss.
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    // Directory fsync is not supported on every platform; the rename is still atomic.
  }
}

interface DiskState {
  exists: boolean;
  raw: Record<string, any> | null;
  corrupt: boolean;
}

function readDisk(file: string): DiskState {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { exists: false, raw: null, corrupt: false };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, raw: null, corrupt: true };
    }
    return { exists: true, raw: parsed as Record<string, any>, corrupt: false };
  } catch {
    return { exists: true, raw: null, corrupt: true };
  }
}

export interface WorkspaceStoreOptions {
  /** Data directory that contains `workspace/`. Defaults to the app data dir. */
  dataDir?: string;
  /** Schema version this store expects. Defaults to the current version. */
  schemaVersion?: number;
  /** Forward migration chain. Defaults to the built-in chain. */
  migrations?: WorkspaceMigration[];
  /** Clock injection for deterministic tests. */
  now?: () => Date;
}

export interface WorkspaceStore {
  readonly paths: WorkspacePaths;
  /** True when the on-disk store cannot be safely written by this build. */
  isReadOnly(): boolean;
  /** Why the store is read-only, or null when it is writable. */
  readOnlyReason(): string | null;
  /** The cached snapshot. Treat as immutable; use `readSnapshot` to mutate. */
  getSnapshot(): WorkspaceSnapshot;
  /** A deep copy of the cached snapshot, safe to mutate. */
  readSnapshot(): WorkspaceSnapshot;
  /** Apply a mutation to a cloned draft and persist it atomically. */
  mutate<T>(mutator: (draft: WorkspaceSnapshot) => T | Promise<T>): Promise<T>;
  /** Replace the whole snapshot (import/restore) and persist it. */
  replaceSnapshot(next: WorkspaceSnapshot): Promise<void>;
  /** Drop the cache and read the file again. */
  reload(): WorkspaceSnapshot;
}

/**
 * Builds a store bound to one data directory. The default singleton uses the
 * configured app data dir; tests pass a temp directory for isolation.
 */
export function createWorkspaceStore(options: WorkspaceStoreOptions = {}): WorkspaceStore {
  const schemaVersion = options.schemaVersion ?? WORKSPACE_SCHEMA_VERSION;
  const migrations = options.migrations ?? WORKSPACE_MIGRATIONS;
  const paths = workspacePaths(options.dataDir ?? DATA_DIR);
  const now = options.now ?? (() => new Date());
  let cache: WorkspaceSnapshot | null = null;
  let blocked: string | null = null;

  // One promise chain serializes every mutation, so writes never interleave.
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function loadFromDisk(): WorkspaceSnapshot {
    const disk = readDisk(paths.file);

    if (!disk.exists) {
      return createEmptySnapshot(schemaVersion, now());
    }

    if (disk.corrupt || !disk.raw) {
      blocked = `The workspace store at ${paths.file} is unreadable. It is open read-only so the file is not overwritten.`;
      return createEmptySnapshot(schemaVersion, now());
    }

    const storedVersion = Number.isFinite(disk.raw.schemaVersion)
      ? disk.raw.schemaVersion
      : schemaVersion;
    const loaded = normalizeSnapshot(disk.raw, schemaVersion);
    loaded.schemaVersion = storedVersion;

    if (storedVersion > schemaVersion) {
      blocked = `This workspace was written by a newer version (schema ${storedVersion}). This build supports schema ${schemaVersion} and will not rewrite it.`;
      return loaded;
    }

    if (storedVersion < schemaVersion) {
      // Copy the store before anything is written; if the backup cannot be
      // written, refuse to migrate rather than risk unrecoverable data.
      try {
        createPreMigrationBackup(paths, storedVersion, paths.file, now());
      } catch (error) {
        blocked = `The workspace needs a schema migration, but the pre-migration backup failed: ${(error as Error).message}`;
        return loaded;
      }
      const { snapshot } = runMigrations(loaded, migrations, schemaVersion);
      writeSnapshotAtomic(paths.file, snapshot);
      return snapshot;
    }

    return loaded;
  }

  function ensureLoaded(): WorkspaceSnapshot {
    if (!cache) cache = loadFromDisk();
    return cache;
  }

  function assertWritable(): void {
    ensureLoaded();
    if (blocked) throw new WorkspaceReadOnlyError(blocked);
  }

  async function mutate<T>(mutator: (draft: WorkspaceSnapshot) => T | Promise<T>): Promise<T> {
    return enqueue(async () => {
      assertWritable();
      const draft = structuredClone(cache!);
      const result = await mutator(draft);
      draft.revision = (draft.revision ?? 0) + 1;
      draft.savedAt = now().toISOString();
      writeSnapshotAtomic(paths.file, draft);
      cache = draft;
      return result;
    });
  }

  async function replaceSnapshot(next: WorkspaceSnapshot): Promise<void> {
    return enqueue(async () => {
      assertWritable();
      const snapshot = structuredClone(next);
      writeSnapshotAtomic(paths.file, snapshot);
      cache = snapshot;
    });
  }

  function reload(): WorkspaceSnapshot {
    cache = null;
    blocked = null;
    return ensureLoaded();
  }

  return {
    paths,
    isReadOnly: () => {
      ensureLoaded();
      return blocked !== null;
    },
    readOnlyReason: () => {
      ensureLoaded();
      return blocked;
    },
    getSnapshot: ensureLoaded,
    readSnapshot: () => structuredClone(ensureLoaded()),
    mutate,
    replaceSnapshot,
    reload,
  };
}

/** Store bound to the configured app data directory. */
export const workspaceStore = createWorkspaceStore();
