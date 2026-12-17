import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createEmptySnapshot,
  createWorkspaceStore,
  readSnapshotFile,
  WORKSPACE_SCHEMA_VERSION,
  writeSnapshotAtomic,
} from '../server/workspace/store.ts';
import type { TaskEntity } from '../src/types/workspace.ts';

function makeDataDir(): string {
  const root = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();
  return fs.mkdtempSync(path.join(root, 'cal-ws-store-'));
}

function makeTask(id: string, overrides: Partial<TaskEntity> = {}): TaskEntity {
  const ts = '2026-11-15T08:00:00.000Z';
  return {
    id,
    type: 'task',
    revision: 1,
    createdAt: ts,
    updatedAt: ts,
    title: 'Write the store',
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
    ...overrides,
  };
}

test('a created entity reads back after a fresh store reload', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });

  await store.mutate((draft) => {
    draft.entities.tasks.push(makeTask('task-1'));
  });

  // A brand-new store instance (as after a process restart) reads the file back.
  const reloaded = createWorkspaceStore({ dataDir });
  const snapshot = reloaded.getSnapshot();
  assert.equal(snapshot.schemaVersion, WORKSPACE_SCHEMA_VERSION);
  assert.equal(snapshot.entities.tasks.length, 1);
  assert.equal(snapshot.entities.tasks[0].title, 'Write the store');
  assert.equal(snapshot.revision, 1);
});

test('a first load with no file returns a valid empty snapshot', () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });
  const snapshot = store.getSnapshot();
  assert.equal(snapshot.schemaVersion, WORKSPACE_SCHEMA_VERSION);
  assert.equal(snapshot.revision, 0);
  assert.equal(snapshot.settings.type, 'settings');
  assert.deepEqual(snapshot.entities.tasks, []);
});

test('an interrupted write leaves the previous valid state and no partial store', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });
  await store.mutate((draft) => {
    draft.entities.tasks.push(makeTask('task-a'));
  });

  // Simulate a crash between writing the temp file and the atomic rename.
  const originalRename = fs.renameSync;
  (fs as unknown as { renameSync: typeof fs.renameSync }).renameSync = () => {
    throw new Error('simulated crash before rename');
  };
  try {
    await assert.rejects(
      store.mutate((draft) => {
        draft.entities.tasks.push(makeTask('task-b'));
      }),
    );
  } finally {
    (fs as unknown as { renameSync: typeof fs.renameSync }).renameSync = originalRename;
  }

  // Nothing was renamed over the good file, so the last complete state loads.
  const stored = readSnapshotFile(store.paths.file);
  assert.ok(stored);
  assert.deepEqual(stored.entities.tasks.map((task) => task.id), ['task-a']);
  assert.equal(stored.revision, 1);

  // A leftover handwritten temp file is ignored by the loader.
  fs.writeFileSync(path.join(store.paths.dir, '.workspace.stale.tmp'), '{"entities": {');
  const reloaded = createWorkspaceStore({ dataDir });
  assert.deepEqual(reloaded.getSnapshot().entities.tasks.map((task) => task.id), ['task-a']);
});

test('concurrent mutations are serialized without lost updates', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });

  await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      store.mutate((draft) => {
        draft.entities.tasks.push(makeTask(`task-${index}`));
      }),
    ),
  );

  const snapshot = createWorkspaceStore({ dataDir }).getSnapshot();
  assert.equal(snapshot.entities.tasks.length, 10);
  assert.equal(snapshot.revision, 10);
  assert.deepEqual(
    snapshot.entities.tasks.map((task) => task.id).sort(),
    Array.from({ length: 10 }, (_, index) => `task-${index}`).sort(),
  );
});

test('replaceSnapshot persists the whole snapshot and preserves its revision', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });

  const replacement = createEmptySnapshot();
  replacement.revision = 42;
  replacement.entities.tasks.push(makeTask('task-restored'));

  await store.replaceSnapshot(replacement);

  const reloaded = createWorkspaceStore({ dataDir }).getSnapshot();
  assert.equal(reloaded.revision, 42);
  assert.deepEqual(reloaded.entities.tasks.map((task) => task.id), ['task-restored']);
});

test('a truncated store falls back instead of crashing the load', () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });
  store.paths.dir && fs.mkdirSync(store.paths.dir, { recursive: true });
  fs.writeFileSync(store.paths.file, '{"schemaVersion": 1, "entities": {"tasks": [');

  const reloaded = createWorkspaceStore({ dataDir });
  assert.equal(reloaded.getSnapshot().entities.tasks.length, 0);
});

test('readSnapshot returns a detached copy', async () => {
  const dataDir = makeDataDir();
  const store = createWorkspaceStore({ dataDir });
  await store.mutate((draft) => {
    draft.entities.tasks.push(makeTask('task-copy'));
  });

  const copy = store.readSnapshot();
  copy.entities.tasks.pop();
  assert.equal(store.getSnapshot().entities.tasks.length, 1);
  assert.equal(store.readSnapshot().entities.tasks.length, 1);
});

test('writeSnapshotAtomic leaves no temp files behind', () => {
  const dataDir = makeDataDir();
  const file = path.join(dataDir, 'workspace', 'workspace.json');
  writeSnapshotAtomic(file, createEmptySnapshot());
  const leftovers = fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});
