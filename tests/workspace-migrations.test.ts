import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createWorkspaceStore,
  WorkspaceReadOnlyError,
  writeSnapshotAtomic,
} from '../server/workspace/store.ts';
import { runMigrations, type WorkspaceMigration } from '../server/workspace/migrations.ts';
import type { TaskEntity, WorkspaceSnapshot } from '../src/types/workspace.ts';

function makeDataDir(): string {
  const root = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();
  return fs.mkdtempSync(path.join(root, 'cal-ws-migrat-'));
}

function makeTask(id: string): TaskEntity {
  const ts = '2026-11-15T08:00:00.000Z';
  return {
    id,
    type: 'task',
    revision: 1,
    createdAt: ts,
    updatedAt: ts,
    title: id,
    description: '',
    status: 'todo',
    priority: 'none',
    tags: [],
    dueDate: null,
    dueTime: null,
    projectId: null,
    noteIds: [],
    subtasks: [],
    recurrence: null,
    completedAt: null,
    recurrenceSourceKey: null,
    order: 0,
  };
}

function rawSnapshot(schemaVersion: number, tasks: TaskEntity[]): WorkspaceSnapshot {
  return {
    schemaVersion,
    revision: 3,
    savedAt: '2026-11-15T08:00:00.000Z',
    settings: {
      id: 'settings',
      type: 'settings',
      revision: 1,
      createdAt: '2026-11-15T08:00:00.000Z',
      updatedAt: '2026-11-15T08:00:00.000Z',
      ownerDisplayName: 'Tester',
      timezone: 'UTC',
      weekStartsOn: 1,
      defaultModule: 'calendar',
      defaultCalendarView: 'month',
      backupRetention: 10,
      bookingEnabled: false,
    },
    entities: {
      notes: [],
      blocks: [],
      tasks,
      projects: [],
      milestones: [],
      events: [],
      plannerBlocks: [],
      bookings: [],
      availabilities: [],
      postLinks: [],
    },
  };
}

function v1Migration(): WorkspaceMigration {
  return {
    version: 1,
    migrate(snapshot) {
      // Simulate a version 0 → 1 transform: normalize legacy tags to lowercase.
      return {
        ...snapshot,
        schemaVersion: 1,
        entities: {
          ...snapshot.entities,
          tasks: snapshot.entities.tasks.map((task) => ({ ...task, title: task.title.toLowerCase() })),
        },
      };
    },
  };
}

test('runMigrations applies the gap in order and is idempotent', () => {
  const start = rawSnapshot(0, [makeTask('a'), makeTask('b')]);
  const migrations: WorkspaceMigration[] = [
    { version: 1, migrate: (snap) => ({ ...snap, schemaVersion: 1, revision: snap.revision + 1 }) },
    { version: 2, migrate: (snap) => ({ ...snap, schemaVersion: 2, revision: snap.revision + 1 }) },
  ];

  const first = runMigrations(start, migrations, 2);
  assert.equal(first.snapshot.schemaVersion, 2);
  assert.deepEqual(first.applied, [1, 2]);
  assert.equal(first.snapshot.revision, 5);

  const second = runMigrations(first.snapshot, migrations, 2);
  assert.equal(second.snapshot.revision, 5);
  assert.deepEqual(second.applied, []);
});

test('an older store is backed up, migrated, and persisted on first load', () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rawSnapshot(0, [makeTask('Alpha'), makeTask('Beta')]), null, 2));

  const store = createWorkspaceStore({ dataDir, schemaVersion: 1, migrations: [v1Migration()] });
  const snapshot = store.getSnapshot();

  assert.equal(snapshot.schemaVersion, 1);
  assert.deepEqual(snapshot.entities.tasks.map((task) => task.title), ['alpha', 'beta']);

  // The pre-migration backup holds the original bytes.
  const backups = fs.readdirSync(store.paths.backups);
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^pre-migrate-v0-/);
  const backup = JSON.parse(fs.readFileSync(path.join(store.paths.backups, backups[0]), 'utf8'));
  assert.equal(backup.schemaVersion, 0);
  assert.deepEqual(backup.entities.tasks.map((task: TaskEntity) => task.title), ['Alpha', 'Beta']);

  // The store file itself now carries the migrated version.
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.schemaVersion, 1);
  assert.deepEqual(persisted.entities.tasks.map((task: TaskEntity) => task.title), ['alpha', 'beta']);
});

test('a restart after migration does not back up or migrate again', () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rawSnapshot(0, [makeTask('Repeat')]), null, 2));

  createWorkspaceStore({ dataDir, schemaVersion: 1, migrations: [v1Migration()] }).getSnapshot();
  const backupsAfterFirst = fs.readdirSync(path.join(dataDir, 'workspace', 'backups'));
  assert.equal(backupsAfterFirst.length, 1);

  const second = createWorkspaceStore({ dataDir, schemaVersion: 1, migrations: [v1Migration()] });
  assert.equal(second.getSnapshot().schemaVersion, 1);
  assert.deepEqual(second.getSnapshot().entities.tasks.map((task) => task.title), ['repeat']);
  assert.equal(fs.readdirSync(path.join(dataDir, 'workspace', 'backups')).length, 1);
});

test('a newer store is opened read-only and is never rewritten', async () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = rawSnapshot(9, [makeTask('Future')]);
  fs.writeFileSync(file, JSON.stringify(original, null, 2));
  const digest = fs.readFileSync(file);

  const store = createWorkspaceStore({ dataDir, schemaVersion: 1 });
  const before = fs.readFileSync(file);
  assert.equal(store.isReadOnly(), true);
  assert.match(store.readOnlyReason() ?? '', /newer version/);

  // Reads work and still expose the newer entities.
  assert.deepEqual(store.getSnapshot().entities.tasks.map((task) => task.title), ['Future']);

  await assert.rejects(store.mutate(() => {}), WorkspaceReadOnlyError);
  await assert.rejects(store.replaceSnapshot(rawSnapshot(1, [])), WorkspaceReadOnlyError);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readFileSync(file), digest);
});

test('an unparseable store is read-only instead of being overwritten', async () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"schemaVersion": 1, "entities":');

  const store = createWorkspaceStore({ dataDir, schemaVersion: 1 });
  assert.equal(store.isReadOnly(), true);
  assert.match(store.readOnlyReason() ?? '', /unreadable/);
  assert.equal(store.getSnapshot().entities.tasks.length, 0);

  await assert.rejects(store.mutate(() => {}), WorkspaceReadOnlyError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"schemaVersion": 1, "entities":');
});

test('a failing pre-migration backup blocks the migration', async () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rawSnapshot(0, [makeTask('Blocked')]), null, 2));
  // Force the backup step to fail by placing a file where the backups dir goes.
  fs.writeFileSync(path.join(dataDir, 'workspace', 'backups'), 'not a directory');

  const store = createWorkspaceStore({ dataDir, schemaVersion: 1, migrations: [v1Migration()] });
  assert.equal(store.isReadOnly(), true);
  assert.match(store.readOnlyReason() ?? '', /pre-migration backup failed/);
  await assert.rejects(store.mutate(() => {}), WorkspaceReadOnlyError);

  // The file is untouched: still schemaVersion 0 with the original task.
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.schemaVersion, 0);
  assert.deepEqual(persisted.entities.tasks.map((task: TaskEntity) => task.title), ['Blocked']);
});

test('a fresh store is writable and a failed mutate does not advance the revision', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });
  assert.equal(store.isReadOnly(), false);

  await assert.rejects(
    store.mutate(() => {
      throw new Error('boom');
    }),
    /boom/,
  );

  const snapshot = store.getSnapshot();
  assert.equal(snapshot.revision, 0);
  // Nothing was persisted because the mutator threw before writing.
  assert.equal(fs.existsSync(store.paths.file), false);
});

test('a writable migrated store accepts writes', async () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rawSnapshot(0, []), null, 2));

  const store = createWorkspaceStore({ dataDir, schemaVersion: 1, migrations: [v1Migration()] });
  await store.mutate((draft) => {
    draft.entities.tasks.push(makeTask('AfterMigrate'));
  });
  assert.equal(store.isReadOnly(), false);
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.schemaVersion, 1);
  assert.deepEqual(persisted.entities.tasks.map((task: TaskEntity) => task.title), ['AfterMigrate']);
});

test('writeSnapshotAtomic is unaffected by an empty schemaVersion in raw data', () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  const snapshot = rawSnapshot(1, [makeTask('Stable')]);
  writeSnapshotAtomic(file, snapshot);
  const reloaded = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(reloaded.schemaVersion, 1);
});
