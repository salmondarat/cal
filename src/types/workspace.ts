// Shared workspace contracts for the super-calendar modules. Everything the
// server, browser store, and feature modules exchange is described here; the
// runtime helpers live in src/workspace/*.
//
// Dates: see src/workspace/dates.ts. A calendar date is a wall-clock key in the
// browser's local timezone (`YYYY-MM-DD`); an instant is ISO 8601 UTC.

/** ISO 8601 UTC instant, e.g. `2026-11-15T09:30:00.000Z`. */
export type IsoDateTime = string;

/** Calendar day in the local timezone, `YYYY-MM-DD`. */
export type LocalDateKey = string;

/** Wall-clock time of day, `HH:mm` (24h). */
export type LocalTimeKey = string;

/** IANA timezone name, e.g. `Europe/Berlin`. */
export type TimeZoneId = string;

export type WorkspaceModule =
  | 'calendar'
  | 'planner'
  | 'notes'
  | 'tasks'
  | 'projects'
  | 'social'
  | 'settings';

export type CalendarView = 'month' | 'week' | 'day' | 'agenda';

// ---------------------------------------------------------------------------
// Entity base
// ---------------------------------------------------------------------------

export type EntityType =
  | 'note'
  | 'block'
  | 'task'
  | 'project'
  | 'milestone'
  | 'event'
  | 'block-time'
  | 'booking'
  | 'availability'
  | 'post-link'
  | 'settings';

export interface EntityBase<T extends EntityType> {
  /** `<type>-<timestamp>-<random>`. */
  id: string;
  type: T;
  /** Starts at 1 and increments on every accepted write. */
  revision: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** Soft delete. Set means the entity is archived, not gone. */
  archivedAt?: IsoDateTime;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export type BlockType =
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'todo'
  | 'quote'
  | 'code'
  | 'callout'
  | 'divider';

export type ListStyle = 'bullet' | 'numbered';

export interface NoteEntity extends EntityBase<'note'> {
  title: string;
  /** Parent page id, or null for a root page. */
  parentId: string | null;
  /** Sibling order inside `parentId`. */
  order: number;
  tags: string[];
  pinned: boolean;
  /** Local dates this note is attached to (day context, reviews). */
  dateKeys: LocalDateKey[];
}

export interface BlockEntity extends EntityBase<'block'> {
  noteId: string;
  blockType: BlockType;
  text: string;
  /** Heading level 1-3; ignored by other block types. */
  headingLevel: 1 | 2 | 3;
  /** To-do state. */
  checked: boolean;
  /** List style for `list` blocks. */
  listStyle: ListStyle;
  /** Nesting depth, 0 = top level. */
  indent: number;
  /** Code fence language; empty for other blocks. */
  language: string;
  /** Internal page links found in `text`, normalized to note ids. */
  linkedNoteIds: string[];
  /** Position inside the owning note. */
  order: number;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export type TaskStatus = 'todo' | 'in-progress' | 'done' | 'cancelled';

export type TaskPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}

export interface DailyRecurrence {
  frequency: 'daily';
  /** Every N days. Defaults to 1. */
  interval?: number;
}

export interface WeeklyRecurrence {
  frequency: 'weekly';
  /** Every N weeks. Defaults to 1. */
  interval?: number;
  /** Weekdays to repeat on, 0 = Sunday … 6 = Saturday. Empty means the same weekday. */
  weekdays?: number[];
}

export interface MonthlyRecurrence {
  frequency: 'monthly';
  /** Every N months. Defaults to 1. */
  interval?: number;
  /** Target day of month 1-31, clamped to the month's length. Defaults to the due date's day. */
  dayOfMonth?: number;
}

/** The recurrence subset this workspace supports (no RRULE library). */
export type RecurrenceRule = DailyRecurrence | WeeklyRecurrence | MonthlyRecurrence;

export interface TaskEntity extends EntityBase<'task'> {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  /** Local due date, or null when unscheduled (planner backlog). */
  dueDate: LocalDateKey | null;
  /** Local due time; null means the task is all-day. Requires `dueDate`. */
  dueTime: LocalTimeKey | null;
  projectId: string | null;
  noteIds: string[];
  subtasks: Subtask[];
  recurrence: RecurrenceRule | null;
  completedAt: IsoDateTime | null;
  /**
   * Idempotency key of the occurrence this task was spawned from
   * (`occurrenceKey(taskId, dueDate)`). Prevents duplicate next occurrences.
   */
  recurrenceSourceKey: string | null;
  /** Sort order inside a list; ties fall back to priority then due date. */
  order: number;
}

// ---------------------------------------------------------------------------
// Projects and milestones
// ---------------------------------------------------------------------------

export type ProjectStatus = 'planned' | 'active' | 'paused' | 'completed';

export type ProjectHealth = 'on-track' | 'at-risk' | 'off-track';

export interface ProjectEntity extends EntityBase<'project'> {
  name: string;
  description: string;
  status: ProjectStatus;
  startDate: LocalDateKey | null;
  targetDate: LocalDateKey | null;
  /** Manual health override; null means the derived value is used. */
  healthOverride: ProjectHealth | null;
  taskIds: string[];
  noteIds: string[];
}

export interface MilestoneEntity extends EntityBase<'milestone'> {
  projectId: string;
  name: string;
  dueDate: LocalDateKey | null;
  completedAt: IsoDateTime | null;
  order: number;
}

// ---------------------------------------------------------------------------
// Calendar events and planner blocks
// ---------------------------------------------------------------------------

export interface EventEntity extends EntityBase<'event'> {
  title: string;
  /** ISO UTC instants; for all-day events they are the day boundaries. */
  start: IsoDateTime;
  end: IsoDateTime;
  allDay: boolean;
  location: string;
  description: string;
  projectId: string | null;
  taskId: string | null;
  noteIds: string[];
  /** Set when the event represents a confirmed booking. */
  bookingId: string | null;
}

export interface PlannerBlockEntity extends EntityBase<'block-time'> {
  title: string;
  dateKey: LocalDateKey;
  startTime: LocalTimeKey;
  endTime: LocalTimeKey;
  /** Optional entity this block is planned for. */
  linkedEntityType: 'task' | 'project' | 'note' | null;
  linkedEntityId: string | null;
}

// ---------------------------------------------------------------------------
// Booking and availability
// ---------------------------------------------------------------------------

export type BookingStatus = 'confirmed' | 'cancelled';

export interface AvailabilityWindow {
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  startTime: LocalTimeKey;
  endTime: LocalTimeKey;
}

export interface AvailabilityOverride {
  dateKey: LocalDateKey;
  /** true = closed all day; false = use `windows` instead of the weekly rule. */
  unavailable: boolean;
  windows: AvailabilityWindow[];
}

/** Single public booking configuration (cal.com-style). */
export interface AvailabilityEntity extends EntityBase<'availability'> {
  ownerDisplayName: string;
  eventTitle: string;
  eventDescription: string;
  /** Owner timezone the weekly windows are expressed in. */
  timezone: TimeZoneId;
  windows: AvailabilityWindow[];
  overrides: AvailabilityOverride[];
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeMinutes: number;
  horizonDays: number;
  /** Allowed meeting durations in minutes; at least one is required to activate. */
  durations: number[];
  active: boolean;
  /** SHA-256 of the public booking token. The token itself is never stored. */
  publicTokenHash: string | null;
}

export interface BookingEntity extends EntityBase<'booking'> {
  availabilityId: string | null;
  eventTitle: string;
  durationMinutes: number;
  /** ISO UTC instants of the booked slot. */
  start: IsoDateTime;
  end: IsoDateTime;
  /** Visitor timezone used to display the slot. */
  visitorTimezone: TimeZoneId;
  visitorName: string;
  visitorEmail: string;
  visitorNotes: string;
  status: BookingStatus;
  cancelledAt: IsoDateTime | null;
  /** Linked calendar event; deleting it is blocked in favor of cancelling. */
  calendarEventId: string | null;
}

// ---------------------------------------------------------------------------
// Social post links
// ---------------------------------------------------------------------------

/**
 * Workspace metadata about a social post. The post itself stays authoritative
 * in `<DATA_DIR>/posts.json`; this entity only carries workspace links so the
 * calendar can show it beside notes and projects.
 */
export interface PostLinkEntity extends EntityBase<'post-link'> {
  postId: string;
  projectId: string | null;
  noteIds: string[];
  tags: string[];
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface WorkspaceSettings {
  ownerDisplayName: string;
  timezone: TimeZoneId;
  /** 0 = Sunday, 1 = Monday. */
  weekStartsOn: 0 | 1;
  defaultModule: WorkspaceModule;
  defaultCalendarView: CalendarView;
  /** Automatic backup retention count. */
  backupRetention: number;
  bookingEnabled: boolean;
}

/** Settings are addressed like an entity so revisions and search cover them. */
export interface SettingsEntity extends EntityBase<'settings'>, WorkspaceSettings {}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** A target can be an entity or a bare calendar date. */
export type LinkTargetType = EntityType | 'date';

export type LinkRelation =
  | 'note-parent'
  | 'note-link'
  | 'note-date'
  | 'project-task'
  | 'project-note'
  | 'task-project'
  | 'task-note'
  | 'task-block'
  | 'event-project'
  | 'event-task'
  | 'event-note'
  | 'event-booking'
  | 'block-task'
  | 'block-project'
  | 'block-note'
  | 'booking-event'
  | 'post-project'
  | 'post-note'
  | 'milestone-project';

/**
 * A normalized relationship. Entities store the owning field (for example
 * `task.projectId`); the repository derives these links on load and never
 * stores a backlink twice.
 */
export interface WorkspaceLink {
  fromType: EntityType;
  fromId: string;
  relation: LinkRelation;
  toType: LinkTargetType;
  toId: string;
}

/** Keyed by `${toType}:${toId}`, giving every target its backlinks. */
export type LinkIndex = Record<string, WorkspaceLink[]>;

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

/** Collections keyed by plural name; the order inside each array is not meaningful. */
export interface WorkspaceEntityCollections {
  notes: NoteEntity[];
  blocks: BlockEntity[];
  tasks: TaskEntity[];
  projects: ProjectEntity[];
  milestones: MilestoneEntity[];
  events: EventEntity[];
  plannerBlocks: PlannerBlockEntity[];
  bookings: BookingEntity[];
  availabilities: AvailabilityEntity[];
  postLinks: PostLinkEntity[];
}

export type EntityCollectionKey = keyof WorkspaceEntityCollections;

export type WorkspaceEntity =
  | NoteEntity
  | BlockEntity
  | TaskEntity
  | ProjectEntity
  | MilestoneEntity
  | EventEntity
  | PlannerBlockEntity
  | BookingEntity
  | AvailabilityEntity
  | PostLinkEntity
  | SettingsEntity;

/** The canonical payload served by `GET /api/workspace`. */
export interface WorkspaceSnapshot {
  schemaVersion: number;
  /** Global revision, incremented on every accepted write. */
  revision: number;
  savedAt: IsoDateTime;
  settings: SettingsEntity;
  entities: WorkspaceEntityCollections;
}

// ---------------------------------------------------------------------------
// Export bundle
// ---------------------------------------------------------------------------

export type ExportFileKind = 'data' | 'media';

export interface ExportManifestFile {
  /** Path inside the archive, e.g. `workspace.json` or `media/2026-11-01/hero.png`. */
  path: string;
  kind: ExportFileKind;
  bytes: number;
  /** Lowercase hex SHA-256 of the file bytes. */
  sha256: string;
}

export interface ExportManifest {
  format: 'relate-workspace-export';
  formatVersion: 1;
  schemaVersion: number;
  exportedAt: IsoDateTime;
  /** False when only references were exported. */
  includesMedia: boolean;
  entityCounts: Record<EntityCollectionKey, number>;
  files: ExportManifestFile[];
}

/** `workspace.json` inside the archive. */
export interface ExportWorkspaceFile {
  schemaVersion: number;
  revision: number;
  exportedAt: IsoDateTime;
  settings: SettingsEntity;
  entities: WorkspaceEntityCollections;
}

export interface WorkspaceExportBundle {
  workspace: ExportWorkspaceFile;
  manifest: ExportManifest;
}
