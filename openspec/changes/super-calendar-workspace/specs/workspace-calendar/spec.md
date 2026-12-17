# Spec Delta

## Purpose

Defines the single time surface that aggregates every dated entity in the
workspace, so social posts, personal events, tasks, milestones, planner blocks,
and bookings can be viewed, filtered, and rescheduled together.

## ADDED Requirements

### Requirement: Unified aggregation

The calendar SHALL display social posts, personal events, task due dates,
project milestones, planner time blocks, and confirmed bookings. Each source
entity SHALL appear once per relevant date, and an entity SHALL NOT be
duplicated when it is edited.

#### Scenario: Mixed day

- **WHEN** a date contains a scheduled social post, a personal event, a task due date, a milestone, and a time block
- **THEN** all five appear on that date, each identified by its entity type

#### Scenario: No duplicate after edit

- **WHEN** the user edits the title of a task shown on the calendar
- **THEN** the calendar shows the updated title once, not the old and new entries

### Requirement: Calendar views

The calendar SHALL provide month, week, day, and agenda views. The user SHALL be
able to navigate forward and backward, jump to today, and select a date, and the
chosen view and date SHALL persist across reloads.

#### Scenario: Switching views

- **WHEN** the user switches from month to agenda view
- **THEN** the same date range is shown as a chronological list of entries

#### Scenario: Jumping to today

- **WHEN** the user activates the today control
- **THEN** the calendar moves to the current local date in the active view

### Requirement: Personal events

The user SHALL be able to create, edit, move, and delete personal events with a
title, start date-time, end date-time, all-day flag, optional location,
description, and links. An event end SHALL NOT precede its start.

#### Scenario: Creating a timed event

- **WHEN** the user creates an event from 14:00 to 15:00 on a date
- **THEN** the event appears at that time and its detail shows the saved fields

#### Scenario: Rejecting an invalid event

- **WHEN** the user sets an event end before its start
- **THEN** the workspace rejects the save and shows a validation message

#### Scenario: Deleting an event

- **WHEN** the user deletes an event and confirms
- **THEN** the event is removed from the calendar and from any linked day view

### Requirement: Drag-to-reschedule semantics

Dragging an entry on the calendar SHALL update the scheduling field owned by that
entity type. Social posts SHALL update their scheduled date and time and refresh
the backend-derived publish time before the move is reported as saved. Confirmed
bookings SHALL NOT be silently rescheduled.

#### Scenario: Moving a social post

- **WHEN** the user drags a scheduled social post to a different date
- **THEN** the post's scheduled date changes, its publish time is refreshed from the backend, and the new date is shown

#### Scenario: Moving a task

- **WHEN** the user drags a task to another date
- **THEN** the task's due date changes and the task module shows the same date

#### Scenario: Attempting to drag a booking

- **WHEN** the user drags a confirmed booking
- **THEN** the booking is not moved and the workspace offers the booking reschedule flow instead

### Requirement: Calendar filters

The calendar SHALL filter by entity type, project, platform, tag, and status.
Filters SHALL combine, SHALL update the visible counts, and SHALL persist across
navigation within the session.

#### Scenario: Filtering to social posts

- **WHEN** the user disables every entity type except social posts
- **THEN** only social posts are shown and the visible count reflects that subset

#### Scenario: Combining a platform and project filter

- **WHEN** the user filters to Instagram posts within project A
- **THEN** only entries matching both filters are shown

### Requirement: Conflict awareness

The calendar SHALL flag timed entries that overlap on the same date. All-day
entries SHALL NOT be reported as conflicting with timed entries. The flag SHALL
be informational and SHALL NOT block saving.

#### Scenario: Overlapping timed entries

- **WHEN** two timed entries occupy overlapping ranges on the same date
- **THEN** both are marked as overlapping and the user can still keep the overlap

#### Scenario: All-day entry with a timed entry

- **WHEN** an all-day task and a timed event share a date without overlapping clock ranges
- **THEN** neither is marked as conflicting

### Requirement: Social post integration

Scheduled social posts SHALL retain their platform identity, status, and
per-platform results on the calendar. Drafts SHALL be distinguishable from
scheduled posts, and published, partial, and failed states SHALL remain visible
after a backend refresh.

#### Scenario: Showing publish state

- **WHEN** a scheduled post becomes partial after a backend publish attempt
- **THEN** the calendar shows the partial state and the affected platforms

#### Scenario: Distinguishing a draft

- **WHEN** a post is saved as a draft
- **THEN** the calendar distinguishes it from scheduled posts

### Requirement: Backend synchronization

Calendar post data SHALL refresh from the existing posts API, and a refresh SHALL
NOT discard a local edit that has not yet been saved. When both sides changed,
the workspace SHALL report the conflict rather than silently overwrite either
side.

#### Scenario: Refreshing after an external change

- **WHEN** the backend reports a changed post status during a calendar refresh
- **THEN** the calendar updates the status without a full page reload

#### Scenario: Local edit during refresh

- **WHEN** the user is editing a post and a background refresh returns an older copy
- **THEN** the edit is preserved and the conflict is reported

### Requirement: Quick create from a date

The calendar SHALL let the user create a task, event, note, or time block from a
selected date, pre-filling that date, and the created entity SHALL appear
immediately on that date.

#### Scenario: Creating a task from a date cell

- **WHEN** the user creates a task from a month-view date cell
- **THEN** the new task's due date is that date and the cell shows it

### Requirement: Timezone and DST correctness

The calendar SHALL interpret dates and times in the browser's local timezone,
SHALL preserve the backend publish timezone for social posts, and SHALL place
entries correctly across daylight-saving transitions.

#### Scenario: Spring-forward day

- **WHEN** the calendar renders a date with a daylight-saving spring-forward transition
- **THEN** timed entries appear at their intended local clock time and no entry is shifted by an hour
