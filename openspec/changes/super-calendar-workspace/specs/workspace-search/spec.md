# Spec Delta

## Purpose

Defines one keyboard-first search and command surface that finds any workspace
entity and performs common actions without navigating module by module.

## ADDED Requirements

### Requirement: Global entity search

Search SHALL query notes, tasks, projects, personal events, planner blocks,
social posts, bookings, milestones, and settings by title, body text, and tags.
Results SHALL identify each entity's type and SHALL open the entity's detail on
selection.

#### Scenario: Finding a note by body text

- **WHEN** the user searches for a phrase contained in a note's body
- **THEN** the note appears in the results identified as a note

#### Scenario: Searching social posts

- **WHEN** the user searches for a campaign name used by scheduled posts
- **THEN** matching posts appear with their platform and status

#### Scenario: Opening a result

- **WHEN** the user selects a task result
- **THEN** the task opens in the Tasks module at that task

### Requirement: Search ranking and freshness

Results SHALL rank title matches above body matches, exact prefix matches above
substring matches, and newer entities above older ones when other signals tie.
A saved create or edit SHALL be findable on the next search without a reload or
reindex step.

#### Scenario: Title beats body

- **WHEN** one note contains the query in its title and another only in its body
- **THEN** the title match is listed first

#### Scenario: Freshly created entity

- **WHEN** the user creates a task and immediately searches for its title
- **THEN** the new task appears in the results

### Requirement: Search filters

Search SHALL filter results by entity type, project, tag, status, and date range.
Filters SHALL combine with the query, and clearing filters SHALL restore the
unfiltered result set.

#### Scenario: Filtering by type

- **WHEN** the user restricts search to notes and projects
- **THEN** tasks, posts, and events are excluded from the results

#### Scenario: Combining a date range and tag

- **WHEN** the user searches with a tag filter and a date range
- **THEN** only matching entities inside that range are shown

### Requirement: Command palette

The command palette SHALL open from a global shortcut and SHALL offer commands to
create a task, note, event, or planner block, navigate to each module, run global
search, export the workspace, and open settings. Commands SHALL be executable
from the keyboard.

#### Scenario: Running a command

- **WHEN** the user opens the palette, types "new task", and presses Enter
- **THEN** quick capture opens for a task

#### Scenario: Navigating by command

- **WHEN** the user selects the "Open Planner" command
- **THEN** the Planner module becomes active

### Requirement: Keyboard navigation and accessibility

Search and command results SHALL be navigable with arrow keys, activated with
Enter, and dismissed with Escape. The active result SHALL be announced to
assistive technology, and an empty query SHALL show recent entities or commands
rather than a blank surface.

#### Scenario: Keyboard-only selection

- **WHEN** the user presses the down arrow twice and Enter
- **THEN** the third result is opened

#### Scenario: No matches

- **WHEN** the query matches no entity
- **THEN** the surface shows a no-results message and keeps the query editable

### Requirement: Search scope and privacy

Search SHALL operate only on workspace content available to the current
workspace. It SHALL NOT return OAuth tokens, API secrets, the workspace
password, or files outside the workspace data store.

#### Scenario: Secret exclusion

- **WHEN** the user searches for a stored token fragment
- **THEN** no token or secret value appears in the results
