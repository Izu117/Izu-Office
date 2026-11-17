# Tasks: A small live 2D office

## Phase 1: Setup
- [x] T001 Set the Spec Kit feature pointer and research watcher, tile and rendering boundaries in `specs/007-office-2d/`.

## Phase 2: Foundation
- [x] T002 Define desk projection and add focused regression coverage in `visual-office/src/office-snapshot.ts` and `visual-office/tests/office-2d.test.mjs`. Covers FR-002 and FR-003.

## Phase 3: User Story 1
- [x] T003 [US1] Draw the fixed floor, desks and status readout in `visual-office/src/office-2d.ts`. Covers FR-001 and FR-002.

## Phase 4: User Story 2
- [x] T004 [US2] Implement bounded foreground polling, failure labels and refresh on return in `visual-office/src/office-2d.ts`. Covers FR-003.

## Phase 5: User Story 3
- [x] T005 [US3] Wire the opt-in route and responsive keyboard-selectable UI in `visual-office/index.html`, `visual-office/src/entry.ts` and `visual-office/src/office-2d.css`. Covers FR-004 and FR-005.

## Phase 6: Acceptance and handoff
- [x] T006 Typecheck, run related tests and visit desktop/mobile browsers with a temporary watcher fixture. Record SC-001 through SC-003 in `specs/007-office-2d/handoff.md`.
- [x] T007 Verify a real project sequence and report elapsed time in `specs/007-office-2d/handoff.md` before promotion. SC-004 is verified for Claude session recency.
- [x] T008 Make `/` open the 2D office in `visual-office/src/entry.ts`. Keep `?scene=2d`, `?scene=v2`, `?scene=v1` and runner precedence, with routing tests in `visual-office/tests/office-2d.test.mjs`, and update the README and this spec.

## Dependencies & Execution Order

T001 → T002 → T003/T004 → T005 → T006 → T007 → T008. Use one writer; fixture acceptance and real-session promotion are distinct.
