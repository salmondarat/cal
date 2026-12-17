// Link normalization and backlink derivation. Entities store the owning field
// (for example `task.projectId`); nothing is written twice. The repository
// rebuilds one flat link list on load and an index keyed by the target, so
// every "what links to this?" panel reads the same source.
//
// Pure functions only — the index is always derived from a snapshot and never
// persisted, so an edited entity cannot leave a stale backlink behind.

import type {
  LinkIndex,
  LinkRelation,
  LinkTargetType,
  WorkspaceEntityCollections,
  WorkspaceLink,
  EntityType,
} from '../../src/types/workspace.ts';

function link(
  fromType: EntityType,
  fromId: string,
  relation: LinkRelation,
  toType: LinkTargetType,
  toId: string | null | undefined,
): WorkspaceLink | null {
  if (!toId) return null;
  return { fromType, fromId, relation, toType, toId };
}

function compact(links: (WorkspaceLink | null)[]): WorkspaceLink[] {
  return links.filter((entry): entry is WorkspaceLink => entry !== null);
}

function linksFromCollections(entities: WorkspaceEntityCollections): WorkspaceLink[] {
  const out: WorkspaceLink[] = [];

  for (const project of entities.projects) {
    for (const taskId of project.taskIds ?? []) {
      out.push({ fromType: 'project', fromId: project.id, relation: 'project-task', toType: 'task', toId: taskId });
    }
    for (const noteId of project.noteIds ?? []) {
      out.push({ fromType: 'project', fromId: project.id, relation: 'project-note', toType: 'note', toId: noteId });
    }
  }

  for (const task of entities.tasks) {
    out.push(...compact([
      link('task', task.id, 'project-task', 'project', task.projectId),
    ]));
    for (const noteId of task.noteIds ?? []) {
      out.push({ fromType: 'task', fromId: task.id, relation: 'task-note', toType: 'note', toId: noteId });
    }
  }

  for (const note of entities.notes) {
    out.push(...compact([
      link('note', note.id, 'note-parent', 'note', note.parentId),
    ]));
    for (const dateKey of note.dateKeys ?? []) {
      out.push({ fromType: 'note', fromId: note.id, relation: 'note-date', toType: 'date', toId: dateKey });
    }
  }

  for (const block of entities.blocks) {
    // Ownership: every block belongs to its note.
    out.push({ fromType: 'block', fromId: block.id, relation: 'block-note', toType: 'note', toId: block.noteId });
    for (const noteId of block.linkedNoteIds ?? []) {
      out.push({ fromType: 'block', fromId: block.id, relation: 'note-link', toType: 'note', toId: noteId });
      // The note that owns the block is the author of the internal link, so
      // the target page lists the source page in its backlink panel.
      if (block.noteId !== noteId) {
        out.push({ fromType: 'note', fromId: block.noteId, relation: 'note-link', toType: 'note', toId: noteId });
      }
    }
  }

  for (const milestone of entities.milestones) {
    out.push({ fromType: 'milestone', fromId: milestone.id, relation: 'milestone-project', toType: 'project', toId: milestone.projectId });
  }

  for (const event of entities.events) {
    out.push(...compact([
      link('event', event.id, 'event-project', 'project', event.projectId),
      link('event', event.id, 'event-task', 'task', event.taskId),
      link('event', event.id, 'event-booking', 'booking', event.bookingId),
    ]));
    for (const noteId of event.noteIds ?? []) {
      out.push({ fromType: 'event', fromId: event.id, relation: 'event-note', toType: 'note', toId: noteId });
    }
  }

  for (const block of entities.plannerBlocks) {
    const { linkedEntityType, linkedEntityId } = block;
    if (!linkedEntityType || !linkedEntityId) continue;
    const relation = linkedEntityType === 'task'
      ? 'block-task'
      : linkedEntityType === 'project'
        ? 'block-project'
        : 'block-note';
    out.push({ fromType: 'block-time', fromId: block.id, relation, toType: linkedEntityType, toId: linkedEntityId });
  }

  for (const booking of entities.bookings) {
    out.push(...compact([
      link('booking', booking.id, 'booking-event', 'event', booking.calendarEventId),
    ]));
  }

  for (const postLink of entities.postLinks) {
    out.push(...compact([
      link('post-link', postLink.id, 'post-project', 'project', postLink.projectId),
    ]));
    for (const noteId of postLink.noteIds ?? []) {
      out.push({ fromType: 'post-link', fromId: postLink.id, relation: 'post-note', toType: 'note', toId: noteId });
    }
  }

  return out;
}

/** Flat, forward-only list of every derivable relationship in the snapshot. */
export function deriveWorkspaceLinks(entities: WorkspaceEntityCollections): WorkspaceLink[] {
  const seen = new Set<string>();
  const unique: WorkspaceLink[] = [];
  for (const entry of linksFromCollections(entities)) {
    const key = `${entry.fromType}:${entry.fromId}:${entry.relation}:${entry.toType}:${entry.toId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  return unique;
}

/** Index keyed by `${toType}:${toId}`; every key lists the links pointing at it. */
export function buildLinkIndex(entities: WorkspaceEntityCollections): LinkIndex {
  const index: LinkIndex = {};
  for (const entry of deriveWorkspaceLinks(entities)) {
    const key = `${entry.toType}:${entry.toId}`;
    (index[key] ??= []).push(entry);
  }
  return index;
}

/** Backlinks pointing at `toType:toId`, already ordered by source for stability. */
export function backlinksFor(
  index: LinkIndex,
  toType: LinkTargetType,
  toId: string,
): WorkspaceLink[] {
  return [...(index[`${toType}:${toId}`] ?? [])];
}
