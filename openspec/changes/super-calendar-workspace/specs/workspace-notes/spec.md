# Spec Delta

## Purpose

Provides a Notion-style knowledge space where a single user can capture,
organize, and connect written material, and attach it to time, projects, and
tasks.

## ADDED Requirements

### Requirement: Page tree

The workspace SHALL let the user create, rename, move, reorder, nest, and
archive notes as pages. Pages SHALL support arbitrary nesting, and archived
pages SHALL be restorable.

#### Scenario: Nesting a page

- **WHEN** the user moves an existing page under another page
- **THEN** it appears as a child in the page tree and its previous parent no longer lists it

#### Scenario: Restoring an archived page

- **WHEN** the user restores a page from the archive
- **THEN** the page and its child pages return to their previous position in the tree

#### Scenario: Purging an archived page

- **WHEN** the user permanently deletes an archived page and confirms
- **THEN** the page is removed from the archive and cannot be restored

### Requirement: Block editor

A page SHALL be composed of blocks. The user SHALL be able to insert, edit,
reorder, duplicate, and delete blocks, and SHALL be able to convert a block
between paragraph, heading levels, lists, to-do, quote, code, callout, and
divider types.

#### Scenario: Converting a block

- **WHEN** the user converts a paragraph block into a heading block
- **THEN** the block renders as a heading and retains its text

#### Scenario: Reordering blocks

- **WHEN** the user moves a block above a preceding block
- **THEN** the new order is saved and survives a reload

#### Scenario: To-do block completion

- **WHEN** the user checks a to-do block
- **THEN** the block is marked complete and the completed state survives a reload

### Requirement: Markdown input and output

The editor SHALL accept Markdown typing shortcuts and SHALL export a page as
Markdown with its block order and nesting preserved.

#### Scenario: Markdown shortcut

- **WHEN** the user types a Markdown heading prefix at the start of an empty block
- **THEN** the block converts to the corresponding heading type

#### Scenario: Exporting a page

- **WHEN** the user exports a page as Markdown
- **THEN** the downloaded file contains the page title and its blocks in document order

### Requirement: Tags and backlinks

Notes SHALL support tags and internal page links. Creating an internal link to
another page SHALL make the source page appear in the target page's backlinks,
and removing the link SHALL remove that backlink.

#### Scenario: Creating a backlink

- **WHEN** the user inserts a link to page B inside page A
- **THEN** page B lists page A as a backlink

#### Scenario: Removing a backlink

- **WHEN** the user removes the link to page B from page A
- **THEN** page B no longer lists page A as a backlink

#### Scenario: Filtering by tag

- **WHEN** the user filters notes by a tag
- **THEN** only notes carrying that tag are listed

### Requirement: Note attachments to time and work

A note SHALL be linkable to a local date, a project, and a task. Linked notes
SHALL be discoverable from the linked entity, and removing the link SHALL NOT
delete the note.

#### Scenario: Attaching a note to a date

- **WHEN** the user links a note to a calendar date
- **THEN** the note is listed for that date in the calendar or planner day context

#### Scenario: Unlinking a note from a project

- **WHEN** the user removes a note from a project
- **THEN** the note remains available in Notes and the project no longer lists it

### Requirement: Draft safety

Note edits SHALL be persisted through the workspace store and SHALL survive a
reload. While a save is pending, the editor SHALL show a saving indicator, and a
failed save SHALL be reported to the user without discarding the edit.

#### Scenario: Reloading after editing

- **WHEN** the user edits a note and the save indicator returns to saved
- **THEN** reloading the workspace shows the edited content

#### Scenario: Save failure

- **WHEN** the workspace store rejects a note save
- **THEN** the editor reports that the note was not saved and keeps the edited content available
