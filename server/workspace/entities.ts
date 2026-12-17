// Entity-type helpers shared by the workspace API and (later) the client
// selectors: the type → collection mapping, id generation, and the set of
// fields the server owns.

import crypto from 'node:crypto';
import type { EntityCollectionKey, EntityType } from '../../src/types/workspace.ts';

/** Entity types that live in a collection (everything except `settings`). */
export type CollectionEntityType = Exclude<EntityType, 'settings'>;

export const ENTITY_COLLECTIONS: Record<CollectionEntityType, EntityCollectionKey> = {
  note: 'notes',
  block: 'blocks',
  task: 'tasks',
  project: 'projects',
  milestone: 'milestones',
  event: 'events',
  'block-time': 'plannerBlocks',
  booking: 'bookings',
  availability: 'availabilities',
  'post-link': 'postLinks',
};

const VALID_TYPES = new Set<string>(Object.keys(ENTITY_COLLECTIONS));

export function isCollectionEntityType(value: unknown): value is CollectionEntityType {
  return typeof value === 'string' && VALID_TYPES.has(value);
}

export function collectionFor(type: CollectionEntityType): EntityCollectionKey {
  return ENTITY_COLLECTIONS[type];
}

/** `<type>-<timestamp base36>-<random hex>`, matching the contract. */
export function makeEntityId(type: EntityType, now: number = Date.now()): string {
  return `${type}-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

const SERVER_OWNED_FIELDS = ['id', 'type', 'revision', 'createdAt', 'updatedAt'] as const;

/**
 * Removes fields the server controls so a client body can never forge an id,
 * overwrite the revision counter, or backdate the timestamps.
 */
export function stripServerOwned(input: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...input };
  for (const key of SERVER_OWNED_FIELDS) delete copy[key];
  return copy;
}

/** Thrown by a route's mutator when the target entity does not exist. */
export class EntityNotFoundError extends Error {
  constructor() {
    super('That entity does not exist.');
    this.name = 'EntityNotFoundError';
  }
}

/** Thrown when a write's `baseRevision` no longer matches the stored entity. */
export class EntityConflictError extends Error {
  constructor(public readonly current: unknown) {
    super('This entity changed since it was loaded.');
    this.name = 'EntityConflictError';
  }
}
