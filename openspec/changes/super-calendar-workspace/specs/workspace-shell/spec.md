# Spec Delta

## Purpose

Defines the persistent application frame, module navigation, and cross-module
entry points that let a single user move between the workspace's planning and
social-scheduling surfaces without losing context.

## ADDED Requirements

### Requirement: Module navigation

The workspace SHALL provide persistent navigation for Calendar, Planner, Notes,
Tasks, Projects, Social, and Settings. The active module SHALL be visually
indicated, and each module SHALL have a stable URL that restores it on reload.

#### Scenario: Navigating between modules

- **WHEN** the user selects Notes from the workspace navigation
- **THEN** the Notes module becomes active, its nav item is indicated as active, and the browser URL identifies the Notes module

#### Scenario: Deep-linking to a module

- **WHEN** the user opens a URL for the Projects module directly
- **THEN** the workspace loads with Projects active and the navigation reflects that state

### Requirement: Preserve social scheduling access

All existing social-scheduling surfaces — calendar views, composer, bulk
campaign builder, media library, post manager, device simulator, and API
settings — SHALL remain reachable from the workspace shell without loss of
existing behavior.

#### Scenario: Opening the existing composer

- **WHEN** the user opens the composer from the Social module
- **THEN** the existing composer opens with its current fields, platform overrides, and media behavior unchanged

#### Scenario: Existing post management remains available

- **WHEN** the user opens the post manager or device simulator
- **THEN** the existing post list, detail, and preview behavior is available

### Requirement: Session restoration

The shell SHALL persist the last active module, calendar view, selected date,
and navigation rail state per browser and restore them on the next load.

#### Scenario: Restoring the previous session

- **WHEN** the user reloads after working in the week calendar view on a specific date
- **THEN** the workspace restores the week view and that date

#### Scenario: First load defaults

- **WHEN** the user loads the workspace with no saved session
- **THEN** Calendar is active in month view on the current date

### Requirement: Quick capture

The shell SHALL expose a global quick-capture action that creates a task, note,
event, or planner block from any module. Quick capture SHALL require only a
title and a type, and the created entity SHALL appear in its module and in the
unified calendar or planner where applicable.

#### Scenario: Creating a task from another module

- **WHEN** the user opens quick capture from Notes, chooses Task, and submits a title
- **THEN** a task is created and appears in Tasks and in the planner backlog

#### Scenario: Cancelling quick capture

- **WHEN** the user opens quick capture and dismisses it without submitting
- **THEN** no entity is created

### Requirement: Keyboard-first operation

The shell SHALL provide keyboard shortcuts for quick capture, global search and
command palette, and module navigation. Shortcuts SHALL NOT fire while focus is
inside an editable field.

#### Scenario: Shortcut opens quick capture

- **WHEN** the user presses the quick-capture shortcut outside an editable field
- **THEN** the quick-capture surface opens

#### Scenario: Typing does not trigger navigation

- **WHEN** the user types a character bound to a navigation shortcut inside a note editor
- **THEN** the character is entered in the note and no module navigation occurs

### Requirement: Accessible overlays

Shell overlays SHALL be dismissible with Escape, SHALL move focus into the
overlay when opened, and SHALL return focus to the trigger when closed.

#### Scenario: Closing an overlay with Escape

- **WHEN** the user presses Escape while a quick-capture overlay is open
- **THEN** the overlay closes and focus returns to the element that opened it

### Requirement: Narrow viewport access

The shell SHALL keep every module reachable at viewport widths down to 360px
through a collapsible navigation surface, and the main content SHALL NOT
overflow horizontally.

#### Scenario: Using the workspace on a narrow screen

- **WHEN** the viewport is 360px wide
- **THEN** the user can open the navigation, reach every module, and the active module's content fits without horizontal scrolling
