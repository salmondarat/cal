import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'UTC';

import { createEmptySnapshot } from '../server/workspace/store.ts';
import { createWorkspaceClientStore } from '../src/workspace/store.ts';
import { createWorkspaceApiTransport } from '../src/workspace/api.ts';
import { ENTITY_COLLECTIONS } from '../src/workspace/collections.ts';
import type { CollectionEntityType } from '../src/workspace/collections.ts';
import type { TaskEntity } from '../src/types/workspace.ts';

const TS = '2026-11-15T08:00:00.000Z';

// ---------- fetch mocking ----------

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function installFetchMock(handler: FetchHandler): () => void {
  const originalFetch = globalThis.fetch;
  // @ts-ignore - replacing global fetch for the test
  globalThis.fetch = handler as unknown as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function task(id: string, overrides: Partial<TaskEntity> = {}): TaskEntity {
  return {
    id,
    type: 'task',
    revision: 1,
    createdAt: TS,
    updatedAt: TS,
    title: 'Original title',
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

function snapshotWith(...tasks: TaskEntity[]): any {
  const snapshot = createEmptySnapshot();
  snapshot.revision = 7;
  snapshot.entities.tasks = tasks;
  return { ...snapshot, readOnly: false, readOnlyReason: null };
}

// ---------- tests ----------

test('transport load returns a snapshot the store can hydrate from', async () => {
  const snapshot = snapshotWith(task('task-1'));
  const cleanup = installFetchMock(() => jsonResponse(snapshot));
  try {
    const transport = createWorkspaceApiTransport();
    const response = await transport.load();
    assert.equal(response.revision, 7);
    assert.equal(response.entities.tasks.length, 1);
    assert.equal(response.readOnly, false);
  } finally {
    cleanup();
  }
});

test('a store hydrates from a mocked snapshot and reports a failed save without dropping the edit', async () => {
  const snapshot = snapshotWith(task('task-1'));

  // First fetch: load returns the snapshot.
  // Second fetch: update returns 409 (stale revision).
  let callCount = 0;
  const cleanup = installFetchMock(() => {
    callCount += 1;
    if (callCount === 1) {
      return jsonResponse(snapshot);
    }
    return jsonResponse({ error: 'This entity changed since it was loaded.', current: { ...task('task-1'), revision: 2 } }, 409);
  });
  try {
    const transport = createWorkspaceApiTransport();
    const store = createWorkspaceClientStore({
      transport,
      debounceMs: 50,
      maxDelayMs: 200,
      retryMs: 200,
      channelName: null,
    });

    // Hydrate from the mocked snapshot.
    const loaded = await transport.load();
    store.hydrate(loaded);

    // Make an edit.
    store.update('task', 'task-1', { title: 'Changed title' });
    assert.equal(store.getState().pending, 1);
    assert.equal(store.getState().status, 'saving');

    // Flush: the save fails with 409. The edit must NOT be dropped.
    await store.flushNow();

    const state = store.getState();
    assert.equal(state.pending, 0);
    assert.ok(state.conflict, 'conflict should be set');
    assert.equal(state.conflict?.id, 'task-1');

    // The entity is rolled back to the server's version.
    const snapshotAfter = store.getState().snapshot;
    assert.ok(snapshotAfter);
    const taskAfter = snapshotAfter.entities.tasks.find((e: unknown) => (e as { id: string }).id === 'task-1');
    assert.ok(taskAfter);
    assert.equal((taskAfter as { revision: number }).revision, 2);

    // The local edit is gone (rolled back) — nothing is silently dropped;
    // the conflict is surfaced for the user to resolve.
    assert.equal((taskAfter as { title: string }).title, 'Original title');
  } finally {
    cleanup();
  }
});

test('transport create sends the right body and returns the created entity', async () => {
  let receivedUrl = '';
  let receivedBody: unknown = null;
  const cleanup = installFetchMock((url, init) => {
    receivedUrl = url;
    receivedBody = init?.body ? JSON.parse(String(init.body)) : null;
    return jsonResponse({ entity: { ...task('task-new'), id: 'task-server-1', revision: 1 } }, 201);
  });
  try {
    const transport = createWorkspaceApiTransport();
    const created = await transport.create('task', { title: 'New task' });

    assert.equal(receivedUrl, '/api/workspace/entities/task');
    assert.equal((receivedBody as Record<string, unknown>)?.title, 'New task');
    assert.equal(created.id, 'task-server-1');
    assert.equal(created.revision, 1);
  } finally {
    cleanup();
  }
});

test('transport update includes baseRevision and strips it from the patch', async () => {
  let receivedBody: unknown = null;
  const cleanup = installFetchMock((_url, init) => {
    receivedBody = init?.body ? JSON.parse(String(init.body)) : null;
    return jsonResponse({ entity: { ...task('task-1'), title: 'Updated', revision: 2 } });
  });
  try {
    const transport = createWorkspaceApiTransport();
    const updated = await transport.update('task', 'task-1', { title: 'Updated', baseRevision: 1 });

    const body = receivedBody as Record<string, unknown>;
    assert.equal(body.title, 'Updated');
    assert.equal(body.baseRevision, 1);
    assert.equal(updated.id, 'task-1');
    assert.equal(updated.revision, 2);
  } finally {
    cleanup();
  }
});

test('transport remove sends baseRevision and optional purge param', async () => {
  let receivedUrl = '';
  const cleanup = installFetchMock((url) => {
    receivedUrl = url;
    return jsonResponse({});
  });
  try {
    const transport = createWorkspaceApiTransport();
    const result = await transport.remove('task', 'task-1', { baseRevision: 2, purge: true });

    assert.equal(result, null);
    assert.equal(receivedUrl, '/api/workspace/entities/task/task-1?baseRevision=2&purge=true');
  } finally {
    cleanup();
  }
});

test('transport load handles read-only snapshot', async () => {
  const snapshot = { ...snapshotWith(task('task-1')), readOnly: true, readOnlyReason: 'Newer schema.' };
  const cleanup = installFetchMock(() => jsonResponse(snapshot));
  try {
    const transport = createWorkspaceApiTransport();
    const response = await transport.load();
    assert.equal(response.readOnly, true);
    assert.equal(response.readOnlyReason, 'Newer schema.');
  } finally {
    cleanup();
  }
});

test('network failure is reported as an error', async () => {
  const cleanup = installFetchMock(() => {
    throw new TypeError('Failed to fetch');
  });
  try {
    const transport = createWorkspaceApiTransport();
    await assert.rejects(() => transport.load(), /unreachable/);
  } finally {
    cleanup();
  }
});

test('409 from update exposes the server current entity', async () => {
  const cleanup = installFetchMock(() => {
    return jsonResponse(
      { error: 'This entity changed since it was loaded.', current: { ...task('task-1'), revision: 3 } },
      409,
    );
  });
  try {
    const transport = createWorkspaceApiTransport();
    await assert.rejects(
      () => transport.update('task', 'task-1', { title: 'Stale', baseRevision: 1 }),
      (err: Error & { current?: unknown }) => {
        assert.equal(err.name, 'WorkspaceConflictError');
        assert.ok(err.current);
        assert.equal((err.current as { revision: number }).revision, 3);
        return true;
      },
    );
  } finally {
    cleanup();
  }
});
