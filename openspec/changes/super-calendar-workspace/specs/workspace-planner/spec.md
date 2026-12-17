# Spec Delta

## Purpose

Provides the daily and weekly planning surface where the user turns a backlog of
work into a realistic day, blocks time, and closes the loop with a short review.

## ADDED Requirements

### Requirement: Daily plan

The planner SHALL provide a day view for any local date that combines time
blocks, tasks due that day, personal events, social posts, project milestones,
bookings, and linked notes into one ordered agenda.

#### Scenario: Opening a planned day

- **WHEN** the user opens the planner for a date with a task, an event, and a time block
- **THEN** all three appear in that day's agenda in chronological order, with all-day items separated from timed items

#### Scenario: Navigating days

- **WHEN** the user opens the next day in the planner
- **THEN** the agenda shows only entries relevant to that date

### Requirement: Time blocks

The user SHALL be able to create, edit, move, resize, and delete time blocks with
a title, start, and end. A time block SHALL be optionally linked to a task,
project, or note. End SHALL be later than start.

#### Scenario: Creating a time block

- **WHEN** the user creates a block from 09:00 to 10:30 with a title
- **THEN** the block appears in that day's agenda and on the unified calendar

#### Scenario: Rejecting an invalid block

- **WHEN** the user sets a block end at or before its start
- **THEN** the workspace rejects the save and shows a validation message

#### Scenario: Linking a block to a task

- **WHEN** the user links a time block to a task
- **THEN** the block shows the task title and the task identifies its planned block

### Requirement: Weekly plan

The planner SHALL provide a seven-day week view that shows each day's load and
lets the user move tasks between days by drag or by assigning a date.

#### Scenario: Scheduling a task by drag

- **WHEN** the user drags an unscheduled task from the backlog onto Thursday
- **THEN** the task receives Thursday as its due date and appears in Thursday's plan

#### Scenario: Moving a scheduled task

- **WHEN** the user drags a task from Monday to Wednesday in the week view
- **THEN** its due date becomes Wednesday and Monday no longer lists it

### Requirement: Backlog

The planner SHALL show an unscheduled backlog of active tasks without a due
date. The backlog SHALL support filtering by project, priority, and tag, and a
task SHALL leave the backlog once it receives a due date.

#### Scenario: Scheduling from the backlog

- **WHEN** the user assigns a due date to a backlog task
- **THEN** the task leaves the backlog and appears on that date

#### Scenario: Filtering the backlog

- **WHEN** the user filters the backlog to a project
- **THEN** only unscheduled tasks linked to that project are listed

### Requirement: Daily review

The planner SHALL provide a daily review for each date with prompts for what
went well, blockers, and top priorities for tomorrow. Saving a review SHALL
create or update one note linked to that date, and revisiting the date SHALL show
the saved review.

#### Scenario: Saving a review

- **WHEN** the user fills in the daily review and saves
- **THEN** a note linked to that date contains the review text

#### Scenario: Reopening a review

- **WHEN** the user returns to a date with a saved review
- **THEN** the saved answers are shown and can be edited without creating a second review note

### Requirement: Carry-over

Incomplete items from a past plan SHALL remain visible for carry-over and SHALL
NOT be duplicated when the user moves them to a new date.

#### Scenario: Carrying an unfinished task forward

- **WHEN** the user carries an incomplete task from yesterday to today
- **THEN** the task's due date becomes today and yesterday no longer lists it

### Requirement: Planner and calendar consistency

Changes made in the planner SHALL be reflected in the unified calendar and the
owning module without a reload, and the reverse SHALL also hold.

#### Scenario: Moving a block in the calendar

- **WHEN** the user moves a planner-created time block on the unified calendar
- **THEN** the planner day view shows the block at its new time
