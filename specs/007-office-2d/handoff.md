# 2D office handoff

**2026-11-20 · Status: the work board is the default view; the 2D floor is at `?scene=2d` and Studio at `?scene=studio` (opt-in). Real session recency is verified. Real running-worker state and the Studio handoff line have fixture coverage; the handoff line's positive live check is pending.**

[Open the 2D office](http://127.0.0.1:4173/) · [Quickstart](quickstart.md) · [Research](research.md) · [Tasks](tasks.md)

## What shipped locally

- One top-down floor with LoRA, Hốc List, Auto and the unassigned workshop (the 2026-11-17 text below that says Izu Office predates the room change; see Open discrepancy). Select a desk with a map click or a project button. The room name and signal are accessible as text.
- The desk monitor lights for recent Claude activity or recorded work. The inspector distinguishes the two, and says when a worker count is unavailable. On a failed refresh the monitor goes dark and the inspector labels its values as last observed.
- The 2D path draws on updates and uses Canvas 2D. Each room shows its state in text. The explicit runner entries open a separate page with the existing runner controls.
- T008 made 2D the default. T009 retires both chibi viewer entries and keeps their bookmarks working through the 2D viewer.

## Acceptance evidence

| Check | Evidence | Result |
| --- | --- | --- |
| SC-001 · One project changes | Chromium and production watcher in an isolated lab. Hốc List synthetic transcript caused quiet → recent in 3,076 ms, then quiet in 2,989 ms when aged past the watch window. Three other projects stayed quiet. | Pass, fixture |
| SC-002 · Source loss and recovery | Initial HTTP 503 showed unavailable. A later 503 marked the snapshot stale and neutralized its artwork. Restoring HTTP responses recovered current status. | Pass, fixture |
| SC-003 · Readable controls | Inspected 1440 px and 390 px captures. No page overflow. Tab and Enter selected all four rooms. A map click opened the corresponding inspector. | Pass |
| SC-004 · Real session (historical: 2026-11-17, recorded on the layout that displayed Izu Office) | On the daily server, one real Claude Code session in an Izu Office worktree went recent → quiet after the watch window, then quiet → recent after a new tool call. The corresponding Izu Office desk followed both transitions. | Pass for recency. Real running work remains unverified. |

The original pilot passed typecheck, Vite build and 63 focused tests in the isolated lab. Browser visibility resume has implementation coverage only, with foreground behavior exercised in Chromium.

T009 passed typecheck, Vite build and 11 focused tests. Chromium verified room status text, unavailable and stale states, recovery, keyboard selection, and layouts at 390 px and 1440 px. Both old scene bookmarks loaded 2D, the explicit runner still displayed its card, and the daily root connected to the real watcher. Worker status text was exercised with a fixture. Temporary server and browser resources were removed. Local evidence: `runs/office-2d/t009/`.

T010 passed typecheck, Vite build and 22 focused tests. The build contained only the entry, 2D and standalone runner bundles. Chromium verified both runner entries with simulated API responses and no job approval. The daily server connected to the real watcher and returned 404 for the old backdrop when requested as an image. Local evidence: `runs/office-2d/t010/`.

Local evidence is kept in `runs/office-2d/`, including the desktop, mobile and stale screenshots and the fixture and live verification logs. The lab changed only the request Host header before its copy of the existing watch middleware to use port 4188. The daily checks used the existing watcher guard on port 4173.

### Real session sequence

Headless Chromium recorded the first endpoint and desk samples after each change. Times are in GMT+7 on 2026-11-17. The delay is measured between those samples.

| Project and transition | Endpoint sample | Desk sample | Observed delay |
| --- | --- | --- | --- |
| Izu Office · recent → quiet | 14:53:50.214 | 14:53:51.805 | 1.591 s |
| Hốc List · recent → quiet | 14:54:15.128 | 14:54:15.661 | 0.533 s |
| Izu Office · quiet → recent | 14:54:25.769 | 14:54:27.887 | 2.118 s |

The other three desks stayed quiet during the Izu Office restart. The browser also sampled a brief stale state at 14:52:11 and recovery at 14:52:12. The cause was not independently established. This run verified recency; live worker and delegation states were not observed. Evidence: `runs/office-2d/t007-real-sequence.jsonl` (local, Git-ignored).

## Renderer migration

| Entry | Current behavior |
| --- | --- |
| `/`, `?scene=board` and any unknown or missing scene | Work board, using `office-board.ts` (default since the board-default change) |
| `?scene=2d`, `?scene=v1` and `?scene=v2` | Canvas 2D office, using `office-2d.ts` |
| `?scene=studio` | Print-studio view, using `office-studio.ts` |
| `?phase4a-runner` and `?phase4a-smoke` | Standalone runner page, with precedence over every scene flag |

T010 removes the old renderer from both entry paths. Vite excludes the old public art from the build. The historical renderer and art remain in the source tree and can also be retrieved from commit `c9a1de4`. The watcher, loopback guard, activity adapters, snapshot projection and runner backend are shared or outside this change.

## T011 desktop 2560×1440 pass

Headless Chrome, CSS viewport 2560×1440, DPR 1, 100% zoom, real watcher on port 4173 (connected). The floor canvas backing store is 1536×936 (exactly 3× the 512×312 floor), shown at 1536×936 CSS px with no stretching. The inspector (440 px) sits beside it. All four room buttons end at y=1178, so the four rooms fit with no scroll (document 2560×1440). Workshop selected: title and “Chưa chọn dự án” only, facts list and update time hidden. LoRA selected: “Yên tĩnh”, the three fact rows and “Cập nhật lúc …” return. A canvas click on the workshop slot selects it. Other viewports: 1440×900 and 390×844 stay fluid (no overflow); 1280×720 at DPR 2 uses scale 2. Evidence (local, Git-ignored): `runs/office-2d/t011/` (`2560x1440-dpr1-workshop.png`, `…-lora.png`, `report.json`). Not run: mobile review, full suite, any AGY call.

## Studio handoff line (2026-11-19)

Rules: [contracts/watcher.md](contracts/watcher.md#lastdelegation-prs-52-and-53). Wording and rooms: [spec.md](spec.md) FR-008/FR-009.

Shipped on `main`: PR #51 (Studio, `da6b46b`), PR #52 (watcher `lastDelegation`, `d45bf73`), PR #53 (Studio line, `913fcfc`). PR #50 (2D typing pose) is separate and still open.

| Check | Evidence | Result |
| --- | --- | --- |
| Watcher lifecycle and edge cases | `background-delegation.test.mjs` BG1–BG14 (BG14, undated and malformed timestamps, added at `f8e0c51`; 14/14 at that head), synthetic transcripts: acknowledgement is not completion, expiry after 120 s without matched evidence, matched terminal notice, newest-launch selection, 24 h cutoff, undated/malformed timestamps, older task finishing after a newer launch. Each regression was red on the prior head and green after the fix. | Pass, fixture |
| Studio line | `studio-live.test.mjs` 11/11 at `afb76cd`: Hốc List launch → acknowledgement → loses fresh evidence → matched completion; LoRA, Auto and the workshop show none; outcome wording; malformed summary dropped; badges, state line and pose unaffected. Full suite 270 passed, 1 skipped, also at `afb76cd`; typecheck clean. | Pass, fixture |
| Fit | DOM measured with `fetch` stubbed on a preview: longest line about 712 px, right edge x≈784, facts start x=1613, strip stays 78 px at 2560×1440. | Pass, fixture data |
| Live, empty state | 2026-11-19 on the daily server 4173 after the merge: launcher exit 0, `/__izu/watch` had no `lastDelegation` for lora, hoc, auto or izu; the line was hidden in all four rooms including the workshop; state lines unchanged. | Pass |
| Live, positive state | Needs a real, already-approved Hốc List CLI delegation (see [quickstart.md](quickstart.md)). Cross-room check: LoRA must never display Hốc List's handoff. LoRA may display its own. | **Pending** (T016) |

Daily server: PID 29360 at the time of the merge check. Watcher state is RAM only; a restart empties the summary until a new delegation appears.

## Work board (default view; `/` and `?scene=board`)

Rules: [spec.md](spec.md) FR-010; data rules stay in [contracts/watcher.md](contracts/watcher.md#lastdelegation-prs-52-and-53). Status: merged in PR #55 (`a5eb97f`) as opt-in and smoke-tested on 4173 in its empty state; made the default by the board-default change (routes in the table above), with `?scene=2d` and `?scene=studio` unchanged. Poll-time focus: a fixture that flips a handoff status while that project's table button has focus keeps focus on the same project; if its row disappears, focus moves to that project's list button. Acceptance (SC-007, fixture): 2560×1440 at DPR 1 with a stubbed feed (two active projects, a completed handoff, then stale): three columns, no overflow, selection and cross-project isolation, no live claim after stale, reduced motion yields no animation. A positive live check on a real delegation is still T016's.

## Decision: three mapped rooms and the workshop

Approved layout: three mapped rooms (LoRA, Hốc List, Auto) and the unassigned workshop. `office-rooms.ts` matches it: `watchKeys` excludes `izu`, and neither view shows it, although the watcher still computes `izu`. The 2026-11-17 SC-004 observation is kept as historical evidence from the earlier layout that displayed Izu Office; it is not re-run and does not apply to the current rooms. Earlier text in this file that mentions an Izu Office desk is likewise historical.

## Deferred

Further art, day/night and animation work stay out of this checkpoint. They are not part of the handoff-line acceptance.
