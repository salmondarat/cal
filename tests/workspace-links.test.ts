import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  backlinksFor,
  buildLinkIndex,
  deriveWorkspaceLinks,
} from '../server/workspace/links.ts';
import { emptyCollections } from '../server/workspace/store.ts';
import type {
  BlockEntity,
  BookingEntity,
  EventEntity,
  MilestoneEntity,
  NoteEntity,
  PlannerBlockEntity,
  ProjectEntity,
  TaskEntity,
} from '../src/types/workspace.ts';

const TS = '2026-11-15T08:00:00.000Z';

function base<T extends string>(type: T, id: string): { id: string; type: T; revision: number; createdAt: string; updatedAt: string } {
  return { id, type, revision: 1, createdAt: TS, updatedAt: TS };
}

function project(id: string, extra: Partial<ProjectEntity> = {}): ProjectEntity {
  return {
    ...base('project', id), name: id, description: '', status: 'active',
    startDate: null, targetDate: null, healthOverride: null, taskIds: [], noteIds: [], ...extra,
  };
}

function task(id: string, extra: Partial<TaskEntity> = {}): TaskEntity {
  return {
    ...base('task', id), title: id, description: '', status: 'todo', priority: 'none',
    tags: [], dueDate: null, dueTime: null, projectId: null, noteIds: [], subtasks: [],
    recurrence: null, completedAt: null, recurrenceSourceKey: null, order: 0, ...extra,
  };
}

function note(id: string, extra: Partial<NoteEntity> = {}): NoteEntity {
  return {
    ...base('note', id), title: id, parentId: null, order: 0, tags: [], pinned: false,
    dateKeys: [], ...extra,
  };
}

function block(id: string, noteId: string, extra: Partial<BlockEntity> = {}): BlockEntity {
  return {
    ...base('block', id), noteId, blockType: 'paragraph', text: '', headingLevel: 1,
    checked: false, listStyle: 'bullet', indent: 0, language: '', linkedNoteIds: [], order: 0, ...extra,
  };
}

function milestone(id: string, projectId: string, extra: Partial<MilestoneEntity> = {}): MilestoneEntity {
  return { ...base('milestone', id), projectId, name: id, dueDate: null, completedAt: null, order: 0, ...extra };
}

function event(id: string, extra: Partial<EventEntity> = {}): EventEntity {
  return {
    ...base('event', id), title: id, start: TS, end: TS, allDay: false, location: '',
    description: '', projectId: null, taskId: null, noteIds: [], bookingId: null, ...extra,
  };
}

function plannerBlock(id: string, extra: Partial<PlannerBlockEntity> = {}): PlannerBlockEntity {
  return {
    ...base('block-time', id), title: id, dateKey: '2026-11-15', startTime: '09:00', endTime: '10:00',
    linkedEntityType: null, linkedEntityId: null, ...extra,
  };
}

function booking(id: string, extra: Partial<BookingEntity> = {}): BookingEntity {
  return {
    ...base('booking', id), availabilityId: null, eventTitle: id, durationMinutes: 30,
    start: TS, end: TS, visitorTimezone: 'UTC', visitorName: 'Visitor', visitorEmail: 'v@example.com',
    visitorNotes: '', status: 'confirmed', cancelledAt: null, calendarEventId: null, ...extra,
  };
}

test('project-task membership links in both directions', () => {
  const entities = emptyCollections();
  entities.projects.push(project('p1', { taskIds: ['t1'] }));
  entities.tasks.push(task('t1', { projectId: 'p1' }));

  const index = buildLinkIndex(entities);

  const onProject = backlinksFor(index, 'project', 'p1');
  assert.ok(onProject.some((l) => l.fromType === 'task' && l.fromId === 't1' && l.relation === 'project-task'));

  const onTask = backlinksFor(index, 'task', 't1');
  assert.ok(onTask.some((l) => l.fromType === 'project' && l.fromId === 'p1' && l.relation === 'project-task'));
});

test('an internal page link creates a note-level backlink on the target', () => {
  const entities = emptyCollections();
  entities.notes.push(note('a1'), note('b1'));
  entities.blocks.push(block('blk1', 'a1', { linkedNoteIds: ['b1'] }));

  const backlinks = backlinksFor(buildLinkIndex(entities), 'note', 'b1');
  assert.ok(backlinks.some((l) => l.fromType === 'note' && l.fromId === 'a1' && l.relation === 'note-link'));
  assert.ok(backlinks.some((l) => l.fromType === 'block' && l.fromId === 'blk1' && l.relation === 'note-link'));
});

test('repeated links to the same target are deduplicated at the note level', () => {
  const entities = emptyCollections();
  entities.notes.push(note('a1'), note('b1'));
  entities.blocks.push(block('blk1', 'a1', { linkedNoteIds: ['b1'] }));
  entities.blocks.push(block('blk2', 'a1', { linkedNoteIds: ['b1'] }));

  const noteLinks = backlinksFor(buildLinkIndex(entities), 'note', 'b1').filter((l) => l.fromType === 'note');
  assert.equal(noteLinks.length, 1);
  assert.equal(noteLinks[0].fromId, 'a1');

  // The flat list has one note link plus one block link per block.
  const flat = deriveWorkspaceLinks(entities);
  const noteToNote = flat.filter((l) => l.fromType === 'note' && l.relation === 'note-link');
  assert.equal(noteToNote.length, 1);
});

test('unlinking rebuilds the index without deleting the entity', () => {
  const entities = emptyCollections();
  entities.projects.push(project('p1', { taskIds: ['t1'] }));
  entities.tasks.push(task('t1', { projectId: 'p1' }));

  // Remove the relationship from both owning fields, as an unlink would.
  entities.projects[0] = { ...entities.projects[0], taskIds: [] };
  entities.tasks[0] = { ...entities.tasks[0], projectId: null };

  const index = buildLinkIndex(entities);
  assert.ok(!backlinksFor(index, 'project', 'p1').some((l) => l.fromType === 'task'));
  assert.ok(!backlinksFor(index, 'task', 't1').some((l) => l.fromType === 'project'));

  // The task still exists; only the link is gone.
  assert.equal(entities.tasks.length, 1);
  assert.equal(entities.tasks[0].id, 't1');
});

test('note-date, planner-block, milestone, and booking links are derived', () => {
  const entities = emptyCollections();
  entities.tasks.push(task('t1'));
  entities.projects.push(project('p1'));
  entities.notes.push(note('dated', { dateKeys: ['2026-11-15'] }));
  entities.plannerBlocks.push(plannerBlock('pb1', { linkedEntityType: 'task', linkedEntityId: 't1' }));
  entities.milestones.push(milestone('m1', 'p1'));
  entities.events.push(event('ev1', { bookingId: 'bk1' }));
  entities.bookings.push(booking('bk1', { calendarEventId: 'ev1' }));

  const index = buildLinkIndex(entities);

  assert.ok(backlinksFor(index, 'date', '2026-11-15').some((l) => l.fromType === 'note' && l.fromId === 'dated'));
  assert.ok(backlinksFor(index, 'task', 't1').some((l) => l.fromType === 'block-time' && l.fromId === 'pb1' && l.relation === 'block-task'));
  assert.ok(backlinksFor(index, 'project', 'p1').some((l) => l.fromType === 'milestone' && l.fromId === 'm1' && l.relation === 'milestone-project'));
  assert.ok(backlinksFor(index, 'booking', 'bk1').some((l) => l.fromType === 'event' && l.relation === 'event-booking'));
  assert.ok(backlinksFor(index, 'event', 'ev1').some((l) => l.fromType === 'booking' && l.relation === 'booking-event'));
});

test('unlink surfaces nothing but leaves other links to the same target intact', () => {
  const entities = emptyCollections();
  entities.notes.push(note('a1'), note('b1'));
  entities.blocks.push(block('blk1', 'a1', { linkedNoteIds: ['b1'] }));
  entities.tasks.push(task('t1', { noteIds: ['b1'] }));

  // Before unlink: both the note and the task point at b1.
  const before = backlinksFor(buildLinkIndex(entities), 'note', 'b1');
  assert.ok(before.some((l) => l.fromType === 'note' && l.fromId === 'a1'));
  assert.ok(before.some((l) => l.fromType === 'task' && l.fromId === 't1'));

  // Remove the note link but keep the task link.
  entities.blocks[0] = { ...entities.blocks[0], linkedNoteIds: [] };
  const after = backlinksFor(buildLinkIndex(entities), 'note', 'b1');
  assert.ok(!after.some((l) => l.fromType === 'note' && l.fromId === 'a1'));
  assert.ok(after.some((l) => l.fromType === 'task' && l.fromId === 't1'));
});
