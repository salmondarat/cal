# Spec Delta

## Purpose

Defines first-class task management for a single user, including task state,
scheduling, prioritization, recurrence, and the links that make tasks appear in
the planner, projects, and unified calendar.

## ADDED Requirements

### Requirement: Task creation and required fields

The workspace SHALL let the user create tasks with a title. Title SHALL be the
only required field; description, priority, due date, due time, tags, project,
and note links SHALL be optional.

#### Scenario: Creating a minimal task

- **WHEN** the user creates a task with only a title
- **THEN** the task exists in the task list with default status and no due date

#### Scenario: Rejecting an empty title

- **WHEN** the user attempts to save a task with an empty title
- **THEN** the workspace rejects the save and shows a validation message

### Requirement: Task lifecycle

Tasks SHALL support the statuses To do, In progress, Done, and Cancelled, plus
archiving. Marking a task Done SHALL record a completion timestamp, and moving
it out of Done SHALL clear that timestamp.

#### Scenario: Completing a task

- **WHEN** the user marks a task Done
- **THEN** the task shows Done status and records the completion time

#### Scenario: Reopening a task

- **WHEN** the user moves a Done task back to In progress
- **THEN** the completion time is cleared and the task is active again

#### Scenario: Archiving a task

- **WHEN** the user archives a task
- **THEN** the task is removed from active lists and remains available in the archive

### Requirement: Priority and tags

Tasks SHALL support priority None, Low, Medium, High, or Urgent, and any number
of normalized tags. Changing priority SHALL affect the default task ordering.

#### Scenario: Sorting by priority

- **WHEN** the user sorts tasks by priority
- **THEN** Urgent tasks appear before High, High before Medium, and Medium before Low

#### Scenario: Normalizing tags

- **WHEN** the user adds the tag "Work" and later the tag "work"
- **THEN** the workspace treats both entries as the same tag

### Requirement: Due dates and all-day tasks

A task SHALL support an optional due date and an optional due time. A task with
a due date and no due time SHALL be treated as all-day. A due time without a due
date SHALL be rejected.

#### Scenario: All-day task

- **WHEN** the user sets a due date and leaves the time empty
- **THEN** the task is shown as all-day on the calendar for that date

#### Scenario: Rejecting a time-only due value

- **WHEN** the user sets a due time without a due date
- **THEN** the workspace rejects the value and shows a validation message

### Requirement: Subtasks and checklist progress

A task SHALL support subtasks or checklist items. Completing a subtask SHALL
update the parent task's derived progress, and deleting a subtask SHALL remove
it from that progress.

#### Scenario: Derived progress

- **WHEN** a parent task has four subtasks and two are complete
- **THEN** the parent shows 50 percent checklist progress

#### Scenario: Completing the parent with open subtasks

- **WHEN** the user marks a parent task Done while subtasks remain open
- **THEN** the parent is Done and the open subtasks remain visible as open work

### Requirement: Recurring tasks

Tasks SHALL support daily, weekly, monthly, and selected-weekday recurrence.
Completing a recurring task SHALL create exactly one next occurrence with the
next due date, and completing the same occurrence twice SHALL NOT create a
duplicate.

#### Scenario: Completing a daily task

- **WHEN** the user completes a task that recurs daily with a due date
- **THEN** one new task is created for the following day and the completed occurrence remains Done

#### Scenario: Preventing duplicate occurrences

- **WHEN** a completion request for the same recurring occurrence is submitted twice
- **THEN** only one next occurrence exists

### Requirement: Task views and filtering

The workspace SHALL provide task views that can filter by status, priority,
project, tag, and due-date range, and sort by due date or priority. Filters and
sort SHALL combine, and the chosen view state SHALL persist across reloads.

#### Scenario: Combining filters

- **WHEN** the user filters to High priority tasks in project A that are not Done
- **THEN** only tasks matching all three conditions are listed

#### Scenario: Persisting the view

- **WHEN** the user reloads after choosing a filtered, priority-sorted task view
- **THEN** the same filter and sort are applied

### Requirement: Task exposure to planning surfaces

Tasks with a due date SHALL be exposed to the unified calendar, and tasks
without a due date SHALL be exposed to the planner backlog.

#### Scenario: Scheduled task appears on the calendar

- **WHEN** the user gives a task a due date
- **THEN** the task appears on that date in the unified calendar and in the matching planner day

#### Scenario: Unscheduled task appears in backlog

- **WHEN** the user creates a task without a due date
- **THEN** the task appears in the planner backlog and not on a calendar date
