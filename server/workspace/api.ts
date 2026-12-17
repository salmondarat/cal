// HTTP surface for the workspace store: one snapshot read and entity CRUD with
// revision semantics. Writes apply `baseRevision` optimistic concurrency and
// return 409 with the current server entity instead of clobbering it.
//
// The router is mounted behind the app gate, like every other workspace route.

import express from 'express';
import {
  workspaceStore,
  WorkspaceReadOnlyError,
} from './store.ts';
import {
  collectionFor,
  isCollectionEntityType,
  makeEntityId,
  stripServerOwned,
  EntityNotFoundError,
  EntityConflictError,
} from './entities.ts';
import type {
  SettingsEntity,
  WorkspaceEntityCollections,
} from '../../src/types/workspace.ts';

export const router = express.Router();

function httpError(res: express.Response, status: number, body: Record<string, unknown>) {
  return res.status(status).json(body);
}

// ---------- Snapshot ----------

router.get('/api/workspace', (_req, res) => {
  const readOnly = workspaceStore.isReadOnly();
  const snapshot = workspaceStore.getSnapshot();
  res.json({ ...snapshot, readOnly, readOnlyReason: readOnly ? workspaceStore.readOnlyReason() : null });
});

// ---------- Settings ----------

router.get('/api/workspace/entities/settings', (_req, res) => {
  res.json({ entity: workspaceStore.getSnapshot().settings });
});

router.patch('/api/workspace/entities/settings/:id', (req, res) => {
  const { id } = req.params;
  if (id !== 'settings') return httpError(res, 404, { error: 'That settings entity does not exist.' });
  updateSettings(req, res);
});

// ---------- Collection CRUD ----------

router.get('/api/workspace/entities/:type', (req, res) => {
  const { type } = req.params;
  if (!isCollectionEntityType(type)) {
    if (type === 'settings') return res.json({ entity: workspaceStore.getSnapshot().settings });
    return httpError(res, 400, { error: `That entity type is not supported: ${type}.` });
  }
  const collection = collectionFor(type);
  const entities = workspaceStore.getSnapshot().entities[collection];
  res.json({ entities });
});

router.post('/api/workspace/entities/:type', async (req, res) => {
  const { type } = req.params;
  if (type === 'settings') {
    return httpError(res, 400, { error: 'Settings already exist and are edited with PATCH.' });
  }
  if (!isCollectionEntityType(type)) {
    return httpError(res, 400, { error: `That entity type is not supported: ${type}.` });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return httpError(res, 400, { error: 'A JSON object is required to create an entity.' });
  }

  try {
    const created = await workspaceStore.mutate((draft) => {
      const now = new Date().toISOString();
      const collection = collectionFor(type);
      const entity = {
        ...stripServerOwned(body),
        archivedAt: typeof body.archivedAt === 'string' ? body.archivedAt : undefined,
        id: makeEntityId(type),
        type,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      } as Record<string, unknown>;
      appendToCollection(draft.entities, collection, entity);
      return structuredClone(entity);
    });
    res.status(201).json({ entity: created });
  } catch (error) {
    writeError(res, error);
  }
});

router.patch('/api/workspace/entities/:type/:id', async (req, res) => {
  const { type, id } = req.params;
  if (type === 'settings') return updateSettings(req, res);
  if (!isCollectionEntityType(type)) {
    return httpError(res, 400, { error: `That entity type is not supported: ${type}.` });
  }

  const baseRevision = Number(req.body?.baseRevision);
  if (!Number.isInteger(baseRevision) || baseRevision < 1) {
    return httpError(res, 400, { error: 'baseRevision is required to edit an entity.' });
  }

  try {
    const result = await workspaceStore.mutate((draft) => {
      const collection = collectionFor(type);
      const current = draft.entities[collection] as unknown as Record<string, unknown>[];
      const index = current.findIndex((entry) => entry.id === id);
      if (index < 0) throw new EntityNotFoundError();
      const existing = current[index];
      if (existing.revision !== baseRevision) throw new EntityConflictError(structuredClone(existing));

      const now = new Date().toISOString();
      const patch = stripServerOwned(typeof req.body === 'object' && req.body ? req.body : {});
      delete (patch as any).baseRevision;
      const updated = {
        ...existing,
        ...patch,
        id: existing.id,
        type: existing.type,
        createdAt: existing.createdAt,
        revision: (existing.revision as number) + 1,
        updatedAt: now,
      };
      current[index] = updated;
      return structuredClone(updated);
    });
    res.json({ entity: result });
  } catch (error) {
    writeError(res, error);
  }
});

router.delete('/api/workspace/entities/:type/:id', async (req, res) => {
  const { type, id } = req.params;
  if (type === 'settings') {
    return httpError(res, 400, { error: 'Settings cannot be deleted.' });
  }
  if (!isCollectionEntityType(type)) {
    return httpError(res, 400, { error: `That entity type is not supported: ${type}.` });
  }

  const baseRevision = Number(req.body?.baseRevision ?? req.query.baseRevision);
  if (!Number.isInteger(baseRevision) || baseRevision < 1) {
    return httpError(res, 400, { error: 'baseRevision is required to delete an entity.' });
  }
  const purge = req.query.purge === 'true' || req.query.purge === '1';

  try {
    const result = await workspaceStore.mutate((draft) => {
      const collection = collectionFor(type);
      const current = draft.entities[collection] as unknown as Record<string, unknown>[];
      const index = current.findIndex((entry) => entry.id === id);
      if (index < 0) throw new EntityNotFoundError();
      const existing = current[index];
      if (existing.revision !== baseRevision) throw new EntityConflictError(structuredClone(existing));

      if (purge) {
        current.splice(index, 1);
        return null;
      }

      const now = new Date().toISOString();
      const archived = {
        ...existing,
        archivedAt: existing.archivedAt ?? now,
        revision: (existing.revision as number) + 1,
        updatedAt: now,
      };
      current[index] = archived;
      return structuredClone(archived);
    });
    res.json(purge ? { ok: true, id, purged: true } : { entity: result });
  } catch (error) {
    writeError(res, error);
  }
});

// ---------- Settings write ----------

async function updateSettings(req: express.Request, res: express.Response) {
  const baseRevision = Number(req.body?.baseRevision);
  if (!Number.isInteger(baseRevision) || baseRevision < 1) {
    return httpError(res, 400, { error: 'baseRevision is required to edit settings.' });
  }

  try {
    const result = await workspaceStore.mutate((draft) => {
      const existing = draft.settings;
      if (existing.revision !== baseRevision) {
        throw new EntityConflictError(structuredClone(existing));
      }
      const patch = stripServerOwned(typeof req.body === 'object' && req.body ? req.body : {});
      delete (patch as any).baseRevision;
      const now = new Date().toISOString();
      const next: SettingsEntity = {
        ...existing,
        ...patch,
        id: 'settings',
        type: 'settings',
        revision: existing.revision + 1,
        updatedAt: now,
      };
      draft.settings = next;
      return structuredClone(next);
    });
    res.json({ entity: result });
  } catch (error) {
    writeError(res, error);
  }
}

// ---------- Helpers ----------

function appendToCollection(
  entities: WorkspaceEntityCollections,
  collection: keyof WorkspaceEntityCollections,
  entity: Record<string, unknown>,
) {
  const target = entities[collection] as unknown as Record<string, unknown>[];
  target.push(entity);
}

function writeError(res: express.Response, error: unknown) {
  if (error instanceof WorkspaceReadOnlyError) {
    return httpError(res, 503, { error: error.message, readOnly: true });
  }
  if (error instanceof EntityNotFoundError) {
    return httpError(res, 404, { error: error.message });
  }
  if (error instanceof EntityConflictError) {
    return httpError(res, 409, { error: error.message, current: error.current });
  }
  throw error;
}
