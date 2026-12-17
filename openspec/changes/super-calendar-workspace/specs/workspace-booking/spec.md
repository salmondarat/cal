# Spec Delta

## Purpose

Adds cal.com-style availability and shareable booking so other people can claim
open time without workspace access, and every confirmed booking becomes part of
the owner's calendar.

## ADDED Requirements

### Requirement: Availability rules

The user SHALL configure weekly availability windows per weekday, a timezone,
date-specific overrides, buffers before and after bookings, minimum notice, a
booking horizon, and allowed meeting durations. At least one duration SHALL be
configured before a booking link can be active.

#### Scenario: Adding a weekly window

- **WHEN** the user adds a Monday availability window from 09:00 to 12:00
- **THEN** Monday slots within that window become available for booking

#### Scenario: Date override

- **WHEN** the user marks a normally available date as unavailable
- **THEN** that date offers no slots

#### Scenario: Incomplete configuration

- **WHEN** the user tries to activate a booking link with no meeting duration
- **THEN** activation is rejected and the missing configuration is reported

### Requirement: Slot computation

Available slots SHALL be computed from availability windows, duration, buffers,
minimum notice, booking horizon, existing confirmed bookings, and blocking
calendar entries. Slots SHALL respect the owner's timezone and be displayed in
the visitor's timezone.

#### Scenario: Buffer removes adjacent slots

- **WHEN** a confirmed booking ends at 10:00 and the configured buffer is 15 minutes
- **THEN** no offered slot starts before 10:15

#### Scenario: Minimum notice

- **WHEN** the minimum notice is two hours
- **THEN** slots starting less than two hours from now are not offered

#### Scenario: Visitor timezone

- **WHEN** a visitor in a different timezone opens the booking page
- **THEN** offered slots are shown in the visitor's timezone and the correct owner time is stored

### Requirement: Public booking page

Each booking link SHALL be reachable through an unguessable tokenized URL without
workspace sign-in or the workspace password gate. The page SHALL expose only the
booking owner's display name, event title, description, duration choices,
available slots, and the requested booking fields.

#### Scenario: Opening a booking link

- **WHEN** a visitor opens a valid booking link
- **THEN** the page shows available slots without requiring workspace credentials

#### Scenario: Exposing nothing else

- **WHEN** a visitor inspects the booking page or its data responses
- **THEN** no notes, tasks, projects, social posts, tokens, or unrelated calendar entries are included

#### Scenario: Invalid or revoked token

- **WHEN** a visitor opens a booking link with an unknown or revoked token
- **THEN** the workspace returns a not-found page without revealing whether the token ever existed

### Requirement: Booking creation

A visitor SHALL submit a booking with a slot, name, and email, plus any optional
fields the owner enabled. The workspace SHALL reject past slots, slots outside
availability, slots violating notice or horizon, and slots that conflict with an
existing booking or blocking entry.

#### Scenario: Successful booking

- **WHEN** a visitor submits an available slot with valid details
- **THEN** a confirmed booking is created and the slot is no longer offered to others

#### Scenario: Slot taken concurrently

- **WHEN** two visitors submit the same slot at the same time
- **THEN** exactly one booking is confirmed and the other request receives a clear unavailable-slot result

#### Scenario: Past slot

- **WHEN** a visitor submits a slot that has already started
- **THEN** the booking is rejected and the page offers refreshed availability

### Requirement: Booking lifecycle

Confirmed bookings SHALL be cancellable by the owner and by the visitor through
a booking-specific link. Rescheduling SHALL release the old slot and claim the
new one atomically. Cancelled bookings SHALL remain in history and cease to
block availability.

#### Scenario: Visitor cancellation

- **WHEN** a visitor cancels through the booking link
- **THEN** the booking becomes cancelled, its slot is released, and the calendar entry is removed

#### Scenario: Owner reschedule

- **WHEN** the owner reschedules a booking to a free slot
- **THEN** the old slot is released, the new slot is claimed, and the calendar entry moves

### Requirement: Booking calendar integration

Each confirmed booking SHALL create one calendar event linked to the booking.
Cancelling or rescheduling the booking SHALL update or remove that event, and
the event SHALL NOT be independently deleted without resolving the booking.

#### Scenario: Booking appears on the calendar

- **WHEN** a booking is confirmed
- **THEN** a linked event appears on the owner's calendar at the booked time with the visitor's name

#### Scenario: Deleting the linked event

- **WHEN** the owner attempts to delete an event that represents a confirmed booking
- **THEN** the workspace requires the booking to be cancelled instead of silently orphaning it

### Requirement: Booking management and calendar file

The workspace SHALL list upcoming, past, and cancelled bookings and SHALL offer a
calendar file for a confirmed booking. The calendar file SHALL contain the
correct start, end, title, and timezone.

#### Scenario: Downloading a booking

- **WHEN** the visitor or owner downloads the calendar file for a confirmed booking
- **THEN** the file contains the booking's start, end, title, and timezone

#### Scenario: Booking history

- **WHEN** the user opens booking management
- **THEN** upcoming, past, and cancelled bookings are listed separately
