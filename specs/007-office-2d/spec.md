# Feature Specification: A small live 2D office

**Created**: 2026-11-17  
**Status**: Work board is the default view; the 2D floor (`?scene=2d`) and the opt-in Studio route remain. Updated 2026-11-20 for PRs #51–#55 and the board-default route.

## User Scenarios & Testing

### User Story 1 - See the right project change (P1)

The owner opens one floor with desks for LoRA, Hốc List, Auto and the unassigned workshop (see FR-008). Selecting a desk reveals the observed signals for that project.

**Acceptance**: When the source shows recent activity or a running worker for one project, that desk changes within two normal refresh cycles. Other desks keep their own states. Removing the signals returns the desk to quiet.

### User Story 2 - Recognize when data is stale (P1)

The owner can distinguish a quiet office from a missing connection. Initial failure shows no activity claims. After a successful update, failure marks the last snapshot stale and shows its time. Returning to the tab refreshes the snapshot.

### User Story 3 - Read the floor at a glance (P2)

The owner can read every room's current state without selecting it. The floor remains readable at 390 px and 1440 px. Desk selection works with a keyboard. Existing scene bookmarks open the 2D viewer.

### Edge Cases

A valid response can contain zero activity. Missing or malformed project data must never create a false quiet desk. A tab returning from suspension revalidates instead of presenting an old snapshot as current.

## Requirements

- **FR-001** Show one top-down floor and four fixed rooms: three project desks and the unassigned workshop. Each desk has an identifiable person and a visible change when activity is observed.
- **FR-002** Distinguish recent Claude activity from an observed running child or delegation. A quiet desk means no signal in the latest snapshot.
- **FR-003** Show connecting, connected, stale and unavailable states, with the time of the last successful update when available.
- **FR-004** Let users select projects by keyboard or pointer. Display the current state of every room in text, including when data is unavailable.
- **FR-005** Keep the viewer read-only and directly addressable. The old scene bookmarks open the 2D viewer. The explicit runner entries keep their current behavior. Work dispatch, chat, automatic walking, arcade, sofa and generated art are outside this release.

### Key Entities

- **Project desk**: project, visual identity, current or last observed activity, and optionally the latest handoff.
- **Watcher snapshot**: connection state, last successful update and per-project signals.

- **FR-006** At desktop 2560×1440 the floor plan is the primary view with the selected-room inspector beside it. The floor scales by whole device pixels (never stretched) and room names, selection outlines and status text read at 100% browser zoom.
- **FR-007** Selecting the unassigned workshop shows only its title and “Chưa chọn dự án”: no watcher rows and no update time. Watched rooms keep their details.

- **FR-008** Rooms and routes. Routes (`entry.ts`, in this order): `?phase4a-runner` and `?phase4a-smoke` open the runner page and beat every scene flag; `?scene=studio` opens the opt-in print-studio view (`office-studio.ts`); `?scene=2d`, and the retired `?scene=v1` and `?scene=v2` bookmarks, open the Canvas 2D floor (`office-2d.ts`); `/`, `?scene=board` and any other or missing scene open the work board (`office-board.ts`, FR-010), so `?scene=board` is an alias of `/`. The 2D floor and Studio share the snapshot logic and poll. Watcher mappings are fixed in `office-rooms.ts`: LoRA → `lora`, Hốc List → `hoc`, Auto → `auto`. The workshop (Xưởng thử nghiệm) has no `watchKey`: it never reads the watcher, always shows "Chưa chọn dự án", and shows no facts, update time or handoff. The watcher also returns `izu`, but no room maps to it and neither view shows it.
- **FR-009** Studio "Giao việc gần nhất". Only in the Studio detail bar, only for a watched room whose project has `lastDelegation`; otherwise the line is absent. Format: `Giao việc gần nhất · Claude → <CLI> · <launch time> · <status>`, with launch time in GMT+7 (HH:mm, or dd/MM HH:mm on another day). Status: "Đang chạy" only for `live` on a connected snapshot; `live` on stale data says "Chưa rõ trạng thái hiện tại"; background outcomes read "Đã báo hoàn tất", "Đã báo thất bại", "Đã báo bị dừng"; foreground read "Đã hoàn tất", "Thất bại", "Đã dừng"; anything else "Chưa rõ kết quả". The line never changes badges, worker counts, the state line or the pose. The data rules (launch proof, acknowledgement, expiry, notification, selection, 24 h cutoff, restart) are defined once in [contracts/watcher.md](contracts/watcher.md#lastdelegation-prs-52-and-53).

- **FR-010** Work board (the default view, read-only). `/` and `/?scene=board` (`office-board.ts`, `board-model.ts`) shows three columns: the watched projects (LoRA, Hốc List, Auto; never the workshop) on the left; "Đang hoạt động" and "Giao việc gần nhất" in the center; the selected project's details on the right. It reuses `office-rooms.ts`, `watch-feed.ts` (one 3 s poll, 9 s staleness), `officeSnapshot` and the Studio formatters (`stateLine`, `deskFacts`, `handoffStatus`, `activityTime`); it adds no data and no wording of its own for activity. Rules:
  - Activity counts are per project, in the existing wording ("N agent con · N giao việc đang chạy"). At most one latest handoff per project (the contract's `lastDelegation`), with the FR-009 status wording.
  - A live claim ("Đang chạy", the active cards, the running indicator) and the activity pulse exist only for a connected snapshot. Stale, unavailable and connecting data list no active project, show "Chưa xác nhận", and keep the last read labeled with its time. The pulse is declared only under `prefers-reduced-motion: no-preference`; it is the only animation.
  - Empty, partial, stale and unavailable states each have their own text. A partial source is never shown as quiet. The incomplete-data notice follows the watched desks' own partial flags, including for a recent or running desk; verified activity stays visible. With no active project and an incomplete source the board says "Chưa thấy dự án đang chạy", not zero; with an incomplete transcript source and no visible handoff it says "Chưa ghi nhận lượt giao việc".
  - Selection is local to the page and independent of the global lists: it only moves the highlight and fills the detail column from the selected project's own desk. It never filters or reorders the center lists, and one project's handoff never appears in another's detail.
  - The board is the default view (route decided after PR #55; see FR-008). `/?scene=2d` and `/?scene=studio` stay available and unchanged. Its header links to the 2D view, and the 2D header links back to the board. When a poll rebuilds the handoff table, keyboard focus stays on the same project's button if its row still exists, and moves to that project's list button if the row is gone. It has no chat, no dispatch, no CLI call and no write.

## Success Criteria

- **SC-001** Browser evidence shows one project changing quiet → active → quiet from a single source, while an unrelated desk stays quiet.
- **SC-002** Browser evidence shows source loss and recovery without claiming stale activity is current.
- **SC-003** The 390 px and 1440 px views have no horizontal page overflow. All desks are selectable by keyboard.
- **SC-004** (observed 2026-11-17 on the earlier layout that displayed Izu Office; historical) A live acceptance run records a real session and the matching project change with elapsed time. A simulated run proves the integration only.

- **SC-006** Handoff line, fixture: the lifecycle launch → acknowledgement → expiry → matched notification, and the absent/malformed cases, pass in `background-delegation.test.mjs` and `studio-live.test.mjs`. Live, empty state: with no delegation in view, no room shows the line, including the workshop. Live, positive state: pending until a real, already-approved Hốc List delegation is observed (see [handoff.md](handoff.md)); cross-room check: LoRA must never display Hốc List's handoff. LoRA may display its own.
- **SC-007** Work board, 2560×1440, DPR 1, one fixture pass: two active projects and a completed handoff render in the three columns with no horizontal overflow; selection moves only the highlight and detail; a LoRA detail shows no Hốc List handoff; after the feed goes stale no live claim remains and the last read stays labeled; reduced motion yields no animation. Fixture-only until the positive live check (T016) passes; a real delegation is not required for the board.
- **SC-005** Visual acceptance viewport for the desktop pass is 2560×1440 at 100% zoom: (a) the floor plan is sharp and readable, (b) the workshop selection shows no watcher fields. A native-resolution PNG with CSS viewport and DPR is recorded in `handoff.md`.

## Assumptions

The first release was opt-in while live acceptance was outstanding. Real-session recency is verified (T007) and `/` now opens the 2D office; real running-worker state is still fixture-verified only. Recent activity can outlast the last interaction because the underlying detector retains a time window.
