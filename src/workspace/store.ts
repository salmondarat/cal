// Browser-side workspace store: optimistic edits, a debounced save queue, and
// rollback when the server rejects a stale revision.
//
// The store keeps one in-memory snapshot (the shape `GET /api/workspace`
// returns) and applies every edit to it immediately, so the UI never waits on
// the network. The edit is appended to a queue that flushes 600 ms after the
// last change, or 2 s after the first pending change if edits keep arriving.
//
// A rejected write is rolled back — the entity returns to the server's version,
// which is what makes a second tab's stale edit safe. A transient failure keeps
// the edit in the queue and retries, so nothing typed is ever dropped.
//
// Successful flushes are announced on a BroadcastChannel; other tabs reload the
// snapshot and replay their own pending edits on top of it.

import type {
  EntityType,
  WorkspaceEntityCollections,
  WorkspaceSnapshot,
} from '../types/workspace.ts';
import { collectionFor, type CollectionEntityType } from './collections.ts';

/** The subset of an entity the store needs to reason about. */
export interface EntityRecord {
  id: string;
  type: EntityType;
  revision: number;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  [field: string]: unknown;
}

/** `GET /api/workspace` payload: the snapshot plus the read-only banner. */
export interface WorkspaceSnapshotResponse extends WorkspaceSnapshot {
  readOnly?: boolean;
  readOnlyReason?: string | null;
}

/** What the store needs from the HTTP layer; `src/workspace/api.ts` implements it. */
export interface WorkspaceTransport {
  load(): Promise<WorkspaceSnapshotResponse>;
  create(type: CollectionEntityType, body: Record<string, unknown>): Promise<EntityRecord>;
  update(
    type: CollectionEntityType,
    id: string,
    body: Record<string, unknown> & { baseRevision: number },
  ): Promise<EntityRecord>;
  remove(
    type: CollectionEntityType,
    id: string,
    options: { baseRevision: number; purge?: boolean },
  ): Promise<EntityRecord | null>;
}

/** Thrown by a transport when the server answers a write with `409`. */
export class WorkspaceConflictError extends Error {
  constructor(public readonly current: EntityRecord | null = null) {
    super('This entity changed since it was loaded.');
    this.name = 'WorkspaceConflictError';
  }
}

/** Timer seam so tests can run the queue without real waiting. */
export interface StoreTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface WorkspaceClientStoreOptions {
  transport: WorkspaceTransport;
  /** Coalescing window after the last edit. Default 600 ms. */
  debounceMs?: number;
  /** Hard upper bound after the first pending edit. Default 2000 ms. */
  maxDelayMs?: number;
  /** Retry delay after a transient failure. Default 2000 ms. */
  retryMs?: number;
  /** Timer injection for deterministic tests. */
  timers?: StoreTimers;
  /** BroadcastChannel name; `null` disables cross-tab refresh. Default `relate-workspace`. */
  channelName?: string | null;
}

export interface WorkspaceConflict {
  type: CollectionEntityType;
  id: string;
  /** The server's version, or null when the server did not return one. */
  current: EntityRecord | null;
}

export type WorkspaceStoreStatus = 'empty' | 'idle' | 'saving' | 'error';

export interface WorkspaceClientState {
  snapshot: WorkspaceSnapshot | null;
  readOnly: boolean;
  readOnlyReason: string | null;
  status: WorkspaceStoreStatus;
  /** Last save error, cleared by the next successful write. */
  error: string | null;
  /** Set on a 409; cleared when the caller acknowledges it. */
  conflict: WorkspaceConflict | null;
  /** Number of edits waiting to be written. */
  pending: number;
}

export interface WorkspaceClientStore {
  getState(): WorkspaceClientState;
  subscribe(listener: () => void): () => void;
  /** Replaces the snapshot (initial load) and replays queued edits. */
  hydrate(snapshot: WorkspaceSnapshotResponse): void;
  /** Reads the snapshot again; queued edits are replayed on top. */
  refresh(): Promise<void>;
  create(type: CollectionEntityType, body: Record<string, unknown>): EntityRecord;
  update(type: CollectionEntityType, id: string, patch: Record<string, unknown>): EntityRecord;
  remove(type: CollectionEntityType, id: string, options?: { purge?: boolean }): void;
  /** Clears the conflict banner after the user resolved it. */
  acknowledgeConflict(): void;
  /** Attempts an immediate flush and resolves when that attempt finished. */
  flushNow(): Promise<void>;
  dispose(): void;
}

type PendingChange =
  | {
      kind: 'create';
      type: CollectionEntityType;
      localId: string;
      body: Record<string, unknown>;
    }
  | {
      kind: 'update';
      type: CollectionEntityType;
      id: string;
      patch: Record<string, unknown>;
      baseRevision: number;
      previous: EntityRecord;
    }
  | {
      kind: 'delete';
      type: CollectionEntityType;
      id: string;
      baseRevision: number;
      purge: boolean;
      previous: EntityRecord;
    };

const DEFAULT_TIMERS: StoreTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

function isConflictError(error: unknown): boolean {
  return (
    error instanceof WorkspaceConflictError ||
    (typeof error === 'object' &&
      error !== null &&
      ((error as { name?: string }).name === 'WorkspaceConflictError' ||
        (error as { status?: number }).status === 409))
  );
}

function conflictCurrent(error: unknown): EntityRecord | null {
  if (error instanceof WorkspaceConflictError) return error.current;
  const current = (error as { current?: unknown }).current;
  return current && typeof current === 'object' ? (current as EntityRecord) : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Could not save the change.';
}

function collectionOf(
  snapshot: WorkspaceSnapshot,
  type: CollectionEntityType,
): EntityRecord[] {
  return snapshot.entities[collectionFor(type)] as unknown as EntityRecord[];
}

function indexOfId(collection: EntityRecord[], id: string): number {
  return collection.findIndex((entry) => entry.id === id);
}

export function createWorkspaceClientStore(
  options: WorkspaceClientStoreOptions,
): WorkspaceClientStore {
  const { transport } = options;
  const debounceMs = options.debounceMs ?? 600;
  const maxDelayMs = Math.max(debounceMs, options.maxDelayMs ?? 2000);
  const retryMs = options.retryMs ?? 2000;
  const timers = options.timers ?? DEFAULT_TIMERS;
  const channelName = options.channelName;

  const tabId = Math.random().toString(36).slice(2, 10);

  let state: WorkspaceClientState = {
    snapshot: null,
    readOnly: false,
    readOnlyReason: null,
    status: 'empty',
    error: null,
    conflict: null,
    pending: 0,
  };
  const listeners = new Set<() => void>();
  const pending: PendingChange[] = [];
  let flushTimer: unknown = null;
  let retryTimer: unknown = null;
  let firstPendingAt: number | null = null;
  let inFlight: Promise<void> | null = null;
  let localCounter = 0;
  let disposed = false;

  const channel: BroadcastChannel | null =
    channelName && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channelName) : null;
  if (channel) {
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { source?: string; revision?: number } | null;
      if (!data || data.source === tabId) return;
      void refresh();
    };
  }

  function setState(patch: Partial<WorkspaceClientState>): void {
    state = { ...state, ...patch, pending: pending.length };
    for (const listener of listeners) listener();
  }

  function nowIso(): string {
    return new Date(timers.now()).toISOString();
  }

  function requireWritable(): WorkspaceSnapshot {
    if (!state.snapshot) throw new Error('The workspace is still loading.');
    if (state.readOnly) throw new Error(state.readOnlyReason ?? 'The workspace is read-only.');
    return state.snapshot;
  }

  /** Replays queued edits onto a snapshot so a refresh never loses local work. */
  function replay(next: WorkspaceSnapshot): WorkspaceSnapshot {
    const snapshot = structuredClone(next);
    for (const change of pending) {
      if (change.kind === 'create') {
        const body = change.body;
        const local: EntityRecord = {
          id: change.localId,
          type: change.type,
          revision: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
          ...body,
        };
        collectionOf(snapshot, change.type).push(local);
        continue;
      }
      const collection = collectionOf(snapshot, change.type);
      const index = indexOfId(collection, change.id);
      if (change.kind === 'update') {
        if (index >= 0) {
          collection[index] = {
            ...collection[index],
            ...change.patch,
            revision: collection[index].revision + 1,
            updatedAt: nowIso(),
          };
        }
        continue;
      }
      if (index >= 0) {
        if (change.purge) collection.splice(index, 1);
        else collection[index] = { ...collection[index], archivedAt: nowIso() };
      }
    }
    return snapshot;
  }

  function hydrate(response: WorkspaceSnapshotResponse): void {
    const nextStatus: WorkspaceStoreStatus = pending.length > 0 ? 'saving' : state.error ? 'error' : 'idle';
    state = {
      ...state,
      snapshot: replay(response),
      readOnly: Boolean(response.readOnly),
      readOnlyReason: response.readOnlyReason ?? null,
      status: nextStatus,
    };
    setState({});
  }

  async function refresh(): Promise<void> {
    try {
      const response = await transport.load();
      hydrate(response);
    } catch (error) {
      setState({ status: 'error', error: errorMessage(error) });
    }
  }

  function scheduleFlush(explicitDelay?: number): void {
    if (disposed || pending.length === 0) return;
    if (flushTimer !== null) timers.clearTimeout(flushTimer);
    if (firstPendingAt === null) firstPendingAt = timers.now();
    const elapsed = timers.now() - firstPendingAt;
    const wait = explicitDelay ?? Math.max(0, Math.min(debounceMs, maxDelayMs - elapsed));
    flushTimer = timers.setTimeout(() => {
      flushTimer = null;
      void flush();
    }, wait);
  }

  function scheduleRetry(): void {
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      void flush();
    }, retryMs);
  }

  async function applyChange(change: PendingChange): Promise<EntityRecord | null> {
    if (change.kind === 'create') {
      return transport.create(change.type, change.body);
    }
    if (change.kind === 'update') {
      const body = { ...change.patch, baseRevision: change.baseRevision };
      return transport.update(change.type, change.id, body);
    }
    return transport.remove(change.type, change.id, {
      baseRevision: change.baseRevision,
      purge: change.purge,
    });
  }

  /** Replaces the optimistic entity with the server's version. */
  function adopt(change: PendingChange, result: EntityRecord | null): void {
    const snapshot = state.snapshot;
    if (!snapshot) return;
    const collection = collectionOf(snapshot, change.type);

    if (change.kind === 'create') {
      const index = indexOfId(collection, change.localId);
      if (index >= 0) {
        if (result) collection[index] = result;
        else collection.splice(index, 1);
      } else if (result) {
        collection.push(result);
      }
      return;
    }

    const index = indexOfId(collection, change.id);
    if (change.kind === 'update') {
      if (index >= 0 && result) collection[index] = result;
      return;
    }
    // Delete: adopt the server's copy (an archive or a purge), if it sent one.
    if (index >= 0 && result) collection[index] = result;
  }

  /** Puts the entity back the way the server has it. */
  function rollback(change: PendingChange, current: EntityRecord | null): void {
    const snapshot = state.snapshot;
    if (!snapshot) return;
    const collection = collectionOf(snapshot, change.type);

    if (change.kind === 'create') {
      const index = indexOfId(collection, change.localId);
      if (index >= 0) collection.splice(index, 1);
      return;
    }

    const index = indexOfId(collection, change.id);
    const restored = current ?? change.previous;
    if (change.kind === 'update') {
      if (index >= 0) collection[index] = restored;
      else collection.push(restored);
      return;
    }
    if (change.purge) {
      if (index < 0) collection.push(restored);
    } else if (index >= 0) {
      collection[index] = restored;
    } else {
      collection.push(restored);
    }
  }

  function broadcast(): void {
    if (!channel) return;
    try {
      channel.postMessage({ source: tabId, revision: state.snapshot?.revision ?? 0 });
    } catch {
      // A closed channel only means no other tab hears about the write.
    }
  }

  async function runFlush(): Promise<void> {
    if (!state.snapshot || pending.length === 0) return;
    setState({ status: 'saving' });
    let wrote = false;

    while (pending.length > 0) {
      const change = pending[0];
      try {
        const result = await applyChange(change);
        pending.shift();
        adopt(change, result);
        wrote = true;
        setState({ status: pending.length ? 'saving' : 'idle', error: null });
      } catch (error) {
        if (isConflictError(error)) {
          pending.shift();
          rollback(change, conflictCurrent(error));
          setState({
            status: pending.length ? 'saving' : 'idle',
            error: errorMessage(error),
            conflict:
              change.kind === 'create'
                ? null
                : { type: change.type, id: change.id, current: conflictCurrent(error) },
          });
          continue;
        }
        // Transient: keep the edit queued so it is not lost, and retry later.
        setState({ status: 'error', error: errorMessage(error) });
        scheduleRetry();
        return;
      }
    }

    firstPendingAt = null;
    setState({ status: state.error ? 'error' : 'idle' });
    if (wrote) {
      broadcast();
      // Another tab may have written while we were flushing; pick that up.
    }
  }

  function flush(): Promise<void> {
    if (inFlight) return inFlight;
    inFlight = runFlush().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  async function flushNow(): Promise<void> {
    if (flushTimer !== null) {
      timers.clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (retryTimer !== null) {
      timers.clearTimeout(retryTimer);
      retryTimer = null;
    }
    await flush();
  }

  function create(type: CollectionEntityType, body: Record<string, unknown>): EntityRecord {
    const snapshot = requireWritable();
    const timestamp = nowIso();
    const localId = `local-${type}-${(localCounter += 1)}`;
    const entity: EntityRecord = {
      ...body,
      id: localId,
      type,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    collectionOf(snapshot, type).push(entity);
    pending.push({ kind: 'create', type, localId, body: { ...body } });
    setState({ status: pending.length ? 'saving' : 'idle' });
    scheduleFlush();
    return entity;
  }

  function update(
    type: CollectionEntityType,
    id: string,
    patch: Record<string, unknown>,
  ): EntityRecord {
    const snapshot = requireWritable();
    const collection = collectionOf(snapshot, type);
    const index = indexOfId(collection, id);
    if (index < 0) throw new Error(`No ${type} with id ${id}.`);

    const previous = structuredClone(collection[index]);
    const merged: EntityRecord = {
      ...collection[index],
      ...patch,
      revision: previous.revision + 1,
      updatedAt: nowIso(),
    };
    collection[index] = merged;

    // Fold a second edit of the same entity into the queued one, keeping the
    // revision the server actually has so our own edits cannot conflict.
    const queued = pending.find(
      (change): change is Extract<PendingChange, { kind: 'update' }> =>
        change.kind === 'update' && change.id === id,
    );
    if (queued) {
      queued.patch = { ...queued.patch, ...patch };
    } else {
      pending.push({
        kind: 'update',
        type,
        id,
        patch: { ...patch },
        baseRevision: previous.revision,
        previous,
      });
    }

    setState({ status: 'saving' });
    scheduleFlush();
    return merged;
  }

  function remove(type: CollectionEntityType, id: string, removeOptions: { purge?: boolean } = {}): void {
    const snapshot = requireWritable();
    const collection = collectionOf(snapshot, type);
    const index = indexOfId(collection, id);
    if (index < 0) throw new Error(`No ${type} with id ${id}.`);

    const previous = structuredClone(collection[index]);
    const purge = Boolean(removeOptions.purge);
    const archivedAt = purge ? undefined : nowIso();
    const serverRevision = previous.revision;

    // A queued edit to an entity that is being deleted is redundant.
    const queuedIndex = pending.findIndex(
      (change) => change.kind === 'update' && change.id === id,
    );
    if (queuedIndex >= 0) pending.splice(queuedIndex, 1);

    if (purge) collection.splice(index, 1);
    else collection[index] = { ...previous, archivedAt, revision: previous.revision + 1, updatedAt: nowIso() };

    pending.push({
      kind: 'delete',
      type,
      id,
      baseRevision: serverRevision,
      purge,
      previous,
    });

    setState({ status: 'saving' });
    scheduleFlush();
  }

  function acknowledgeConflict(): void {
    if (!state.conflict) return;
    setState({ conflict: null });
  }

  function dispose(): void {
    disposed = true;
    if (flushTimer !== null) timers.clearTimeout(flushTimer);
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    flushTimer = null;
    retryTimer = null;
    channel?.close();
    listeners.clear();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrate,
    refresh,
    create,
    update,
    remove,
    acknowledgeConflict,
    flushNow,
    dispose,
  };
}
