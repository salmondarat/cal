// Type → collection mapping shared by the server store and the browser store.
// It lives here, not in `src/types/workspace.ts`, because that file is types
// only; and not in `server/workspace/entities.ts`, because the browser must not
// pull `node:crypto` into the bundle.

import type { EntityCollectionKey, EntityType } from '../types/workspace.ts';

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

const COLLECTION_ENTITY_TYPES = new Set<string>(Object.keys(ENTITY_COLLECTIONS));

export function isCollectionEntityType(value: unknown): value is CollectionEntityType {
  return typeof value === 'string' && COLLECTION_ENTITY_TYPES.has(value);
}

export function collectionFor(type: CollectionEntityType): EntityCollectionKey {
  return ENTITY_COLLECTIONS[type];
}
