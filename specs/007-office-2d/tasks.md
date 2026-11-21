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
- [x] T009 Retire the chibi viewer entries in `visual-office/src/entry.ts` and show every room's state as text in `visual-office/src/office-2d.ts`. Verify old bookmarks, runner precedence and the room labels.
- [x] T010 Mount the runner controls independently in `visual-office/src/runner-page.ts` and exclude old public art in `visual-office/vite.config.mjs`. Verify the two entries, watcher access, runner approval UI and build contents.
- [x] T011 Finish the desktop 2560×1440 pass in `visual-office/src/office-rooms.ts`, `office-2d.ts`, `office-2d.css` and `tests/office-2d.test.mjs`. Integer canvas scale, floor plan beside the inspector, workshop without watcher fields. Covers FR-006, FR-007, SC-005; record the 2K screenshot, CSS viewport and DPR in `handoff.md`.
- [x] T012 Add a slow blinking cursor (700 ms on, 700 ms off) to the desk monitor of a room whose observed state is `running`, in `visual-office/src/desk-cursor.ts` and `office-2d.ts`, with tests in `tests/office-2d.test.mjs`. It stops when the room is `recent`, `quiet` or unassigned, when data is stale or unavailable, when the tab is hidden, and under `prefers-reduced-motion`; the blink timer exists only while a room is running. Layout, props and the watcher are unchanged. Browser checks used synthetic watch data and a simulated hidden tab; acceptance with a real running worker is pending.

## Phase 7: Studio and handoff summary
- [x] T013 Add the opt-in print-studio view in `visual-office/src/office-studio.ts`, `studio-live.ts`, `watch-feed.ts` and related files (PR #51, merged `da6b46b`). Covers FR-008.
- [x] T014 Track background CLI delegations in `visual-office/session-watch.mjs` and expose `lastDelegation` (PR #52, merged `d45bf73`; head `f8e0c51`). Tests: `tests/background-delegation.test.mjs`, 14/14. Rules in `contracts/watcher.md`.
- [x] T015 Show "Giao việc gần nhất" for the selected Studio room in `office-snapshot.ts`, `studio-live.ts`, `office-studio.ts`, `office-studio.css` (PR #53, merged `913fcfc`; head `afb76cd`). Studio tests 11/11; full suite 270 passed, 1 skipped; typecheck clean; fits at 2560×1440. Covers FR-009, SC-006 (fixture).
- [ ] T016 Positive live acceptance of the Board handoff (FR-009, SC-006; the Studio line it was written for is retired) during an independently approved, real Hốc List delegation, recorded in `handoff.md`. Open. Cross-project check: LoRA must never display Hốc List's handoff. LoRA may display its own. The empty-state live check is done. No synthetic delegation and no extra model call.

- [x] T017 Add the work board in `visual-office/src/board-model.ts`, `office-board.ts`, `office-board.css`, route `?scene=board` in `entry.ts`, and extract the shared `handoffStatus` and `syncText` in `studio-live.ts`; tests in `tests/board.test.mjs`. Covers FR-010, SC-007. Merged in PR #55 (`a5eb97f`), fixture-verified and smoke-tested on 4173 in its empty state. T016 stays open and independent.

- [x] T018 Make the work board the default view in `visual-office/src/entry.ts` and `index.html`: `/` and `?scene=board` open the board, `?scene=2d` (and the retired `?scene=v1|v2`) the 2D floor, `?scene=studio` and the runner flags keep their precedence; update the board and 2D header links; keep keyboard focus on the same project when a poll rebuilds the handoff table. Tests in `tests/office-2d.test.mjs`, `studio-live.test.mjs`, `board.test.mjs`. Covers FR-008, FR-010. Merged in PR #56 (`d87e7dd`) and smoke-tested live on 4173 in its empty state; the keyboard-focus check is fixture-based (head `0996a0b`). Evidence in `handoff.md`.

- [ ] T019 Retire the dedicated 2D and Studio views (2026-11-21, locally verified and pending approval). `entry.ts` routes through the new `route.ts`: the runner flags win, everything else is the board; the legacy aliases `2d`, `v1`, `v2`, `studio` keep their URL and show a dismissible notice (`legacy-notice.ts`); both board header links are removed. Removed: `office-2d.ts`, `office-studio.ts`, `office-studio.css`, `desk-cursor.ts`, `studio-layout.ts`, `src/studio/*`, and the view-only logic in `office-rooms.ts` (floor plan, props, palette) and `studio-live.ts` (`runningRoomIds`, `showsWorkingPose`, `handoffLine`). Kept: `office-2d.css` (runner page), `studio-live.ts` (shared wording). Tests: `legacy-routes.test.mjs` (new), `board.test.mjs`, `studio-live.test.mjs`, `office-2d.test.mjs` (snapshot cases only), `presence`, `claude-activity`, `viewer-only`, `launcher-lab-sync`. Supersedes FR-001, FR-006, FR-007 and SC-005, moves FR-009 and SC-006 to the board, and makes PR #50 obsolete once it lands. Local verification is recorded in handoff.md. Owner approval and merge are pending.

## Dependencies & Execution Order

T001 → T002 → T003/T004 → T005 → T006 → T007 → T008 → T009 → T010 → T011 → T012 → T013 → T014 → T015 → T016. T017, T018 and T019 are independent of T016. Use one writer; fixture acceptance and real-session promotion are distinct.
