# Feature Specification: A small live 2D office

**Created**: 2026-11-17  
**Status**: 2D pilot

## User Scenarios & Testing

### User Story 1 - See the right project change (P1)

The owner opens one floor with desks for LoRA, Hốc List, Auto and Izu Office. Selecting a desk reveals the observed signals for that project.

**Acceptance**: When the source shows recent activity or a running worker for one project, that desk changes within two normal refresh cycles. Other desks keep their own states. Removing the signals returns the desk to quiet.

### User Story 2 - Recognize when data is stale (P1)

The owner can distinguish a quiet office from a missing connection. Initial failure shows no activity claims. After a successful update, failure marks the last snapshot stale and shows its time. Returning to the tab refreshes the snapshot.

### User Story 3 - Try the 2D pilot (P2)

The owner can open the pilot directly and return to the existing office. The floor remains readable at 390 px and 1440 px. Desk selection works with a keyboard.

### Edge Cases

A valid response can contain zero activity. Missing or malformed project data must never create a false quiet desk. A tab returning from suspension revalidates instead of presenting an old snapshot as current.

## Requirements

- **FR-001** Show one top-down floor and four fixed project desks. Each desk has an identifiable person and a visible change when activity is observed.
- **FR-002** Distinguish recent Claude activity from an observed running child or delegation. A quiet desk means no signal in the latest snapshot.
- **FR-003** Show connecting, connected, stale and unavailable states, with the time of the last successful update when available.
- **FR-004** Let users select projects by keyboard or pointer. Display project name and state in text as well as on the map.
- **FR-005** Keep the pilot read-only and directly addressable. Work dispatch, chat, automatic walking, arcade, sofa and generated art are outside this release.

### Key Entities

- **Project desk**: project, visual identity, current or last observed activity.
- **Watcher snapshot**: connection state, last successful update and per-project signals.

## Success Criteria

- **SC-001** Browser evidence shows one project changing quiet → active → quiet from a single source, while an unrelated desk stays quiet.
- **SC-002** Browser evidence shows source loss and recovery without claiming stale activity is current.
- **SC-003** The 390 px and 1440 px views have no horizontal page overflow. All desks are selectable by keyboard.
- **SC-004** A live acceptance run records a real session and the matching project change with elapsed time. A simulated run proves the integration only.

## Assumptions

The first release was opt-in while live acceptance was outstanding. Real-session recency is verified (T007) and `/` now opens the 2D office; real running-worker state is still fixture-verified only. Recent activity can outlast the last interaction because the underlying detector retains a time window.
