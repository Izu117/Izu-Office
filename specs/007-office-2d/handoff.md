# 2D office handoff

**2026-11-17 · Status: T008 prepares the 2D default. Real session recency is verified. Real running-worker state has fixture coverage.**

[Open the 2D office](http://127.0.0.1:4173/) · [Quickstart](quickstart.md) · [Research](research.md) · [Tasks](tasks.md)

## What shipped locally

- One top-down floor with LoRA, Hốc List, Auto and Izu Office. Select a desk with a map click or a project button. The room name and signal are accessible as text.
- The desk monitor lights for recent Claude activity or recorded work. The inspector distinguishes the two, and says when a worker count is unavailable. On a failed refresh the monitor goes dark and the inspector labels its values as last observed.
- The 2D path loads no Pixi renderer, generated art, model, or extra package. It draws on updates. Chibi scene and runner routes still use `main.ts`.
- The daily server has the opt-in pilot. Staging T008 through the normal launcher makes the 2D view the default. The arcade diff belongs to a separate change.

## Acceptance evidence

| Check | Evidence | Result |
| --- | --- | --- |
| SC-001 · One project changes | Chromium and production watcher in an isolated lab. Hốc List synthetic transcript caused quiet → recent in 3,076 ms, then quiet in 2,989 ms when aged past the watch window. Three other projects stayed quiet. | Pass, fixture |
| SC-002 · Source loss and recovery | Initial HTTP 503 showed unavailable. A later 503 marked the snapshot stale and neutralized its artwork. Restoring HTTP responses recovered current status. | Pass, fixture |
| SC-003 · Readable controls | Inspected 1440 px and 390 px captures. No page overflow. Tab and Enter selected all four rooms. A map click opened the corresponding inspector. | Pass |
| SC-004 · Real session | On the daily server, one real Claude Code session in an Izu Office worktree went recent → quiet after the watch window, then quiet → recent after a new tool call. The corresponding Izu Office desk followed both transitions. | Pass for recency. Real running work remains unverified. |

Typecheck and Vite build succeeded in the isolated lab. The 63 focused tests passed. Chromium also loaded Scene V2 from the default URL. Test server, Chrome processes, profiles, fixture files and dependency junctions were removed. Browser visibility resume has implementation coverage only, with foreground behavior exercised in Chromium.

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
| `/`, `?scene=2d` and any other or empty `scene` value | Default Canvas 2D office, using `office-2d.ts` |
| `?scene=v2` | Painted chibi office, using `main.ts` and `BackdropScene` |
| `?scene=v1` | Legacy `OfficeScene` |
| `?phase4a-runner` and `?phase4a-smoke` | Existing runner and smoke entries, with precedence over the 2D flag |

Keep the read-only watcher, loopback guard, Claude and Codex activity adapters, snapshot projection and tests. T008 switched only the visual entry point (`src/entry.ts`) and the 2D page's back link (`?scene=v2`). Retirement of the Pixi renderers, their art and demo controls can be decided separately after the switch. The runner and Python core are outside this migration. The earlier uncommitted arcade change is separate from the 2D pilot.
