# Spec Delta

## Purpose

Defines project containers that group tasks, notes, and milestones so a single
user can track outcomes, progress, and deadlines from the same workspace that
holds their calendar and notes.

## ADDED Requirements

### Requirement: Project lifecycle

The workspace SHALL let the user create, edit, and archive projects with a name,
optional description, status, start date, and target date. Project status SHALL
be Planned, Active, Paused, or Completed. Target date SHALL NOT precede start
date.

#### Scenario: Creating a project

- **WHEN** the user creates a project with a name and a target date
- **THEN** the project exists with the chosen status and dates

#### Scenario: Rejecting an invalid date range

- **WHEN** the user sets a target date earlier than the start date
- **THEN** the workspace rejects the project save and shows a validation message

#### Scenario: Archiving a project

- **WHEN** the user archives a project
- **THEN** it leaves active project lists and its linked tasks and notes remain available

### Requirement: Project health

A project SHALL expose a health value of On track, At risk, or Off track.
Health SHALL be derived from overdue milestones, overdue linked tasks, and
proximity to the target date, and the user SHALL be able to override it
manually.

#### Scenario: Deriving off-track health

- **WHEN** a project has an overdue milestone or an overdue linked task and its target date has passed
- **THEN** its health shows Off track unless manually overridden

#### Scenario: Manual override

- **WHEN** the user sets a project's health to On track manually
- **THEN** the project shows On track regardless of the derived value until the override is removed

### Requirement: Milestones

Projects SHALL support milestones with a name, due date, and completion state.
Completing a milestone SHALL record a completion timestamp, and overdue
incomplete milestones SHALL be flagged.

#### Scenario: Overdue milestone

- **WHEN** a milestone's due date is before the current local date and it is not complete
- **THEN** the milestone is flagged as overdue

#### Scenario: Completing a milestone

- **WHEN** the user marks a milestone complete
- **THEN** it shows complete and records the completion time

### Requirement: Linking tasks and notes

The user SHALL be able to link existing tasks and notes to a project and unlink
them. Linking SHALL NOT move or duplicate the entity. Archived projects SHALL
retain their links.

#### Scenario: Linking a task

- **WHEN** the user links an existing task to a project
- **THEN** the project lists the task and the task identifies the project

#### Scenario: Unlinking without deleting

- **WHEN** the user unlinks a task from a project
- **THEN** the task remains in the task list with no project

### Requirement: Project progress

A project SHALL show progress derived from its linked tasks, counting Done tasks
as complete and excluding Cancelled tasks. A project with no eligible linked
tasks SHALL show progress as not started rather than a percentage.

#### Scenario: Calculating progress

- **WHEN** a project has three linked tasks, one Done, one Cancelled, and one To do
- **THEN** progress shows 50 percent

#### Scenario: No eligible tasks

- **WHEN** a project has no linked tasks other than Cancelled tasks
- **THEN** progress shows not started rather than 0 or 100 percent

### Requirement: Project views

Projects SHALL provide list, board, and timeline views. The board SHALL group
tasks by status or priority, the timeline SHALL place dated work and milestones
along a time axis, and the selected view SHALL persist across reloads.

#### Scenario: Switching to the board view

- **WHEN** the user selects the board view grouped by status
- **THEN** linked tasks are grouped into status columns

#### Scenario: Timeline placement

- **WHEN** the user opens the timeline view for a project with dated tasks and milestones
- **THEN** each dated item is positioned at its date relative to the project time range

### Requirement: Project detail

A project SHALL provide a detail surface showing its description, status,
health, dates, progress, milestones, linked tasks, and linked notes. Changes
made there SHALL be reflected in the corresponding module views.

#### Scenario: Completing a linked task from project detail

- **WHEN** the user marks a linked task Done from the project detail surface
- **THEN** the task shows Done in the Tasks module and the project progress updates

### Requirement: Project exposure to planning surfaces

Project target dates and milestone due dates SHALL be exposed to the unified
calendar, and project status SHALL be available as a calendar filter.

#### Scenario: Milestone on the calendar

- **WHEN** a project has a milestone with a due date
- **THEN** the milestone appears on that date in the unified calendar

#### Scenario: Filtering by project

- **WHEN** the user filters the calendar by a project
- **THEN** only entries belonging to that project are shown
