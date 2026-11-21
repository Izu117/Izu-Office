# Implementation Plan: Izu Office work board

**Date**: 2026-11-17, updated 2026-11-21 · [Spec](spec.md)

## Summary

Reuse `GET /__izu/watch` for the one office view: the read-only work board (T017, T018): watched projects, active projects with latest handoffs, and the selected project's details. T019 (2026-11-21) retired the pixel-art 2D floor (built under T002–T012) and the print-studio view (T013); `?scene=2d`, `v1`, `v2` and `studio` open the board with a dismissible notice. The explicit runner entry points keep precedence over every scene flag.

## Technical Context

Existing Vite and TypeScript with native controls for accessible project selection. The board polls every three seconds in the foreground with a two-second request deadline. Its activity pulse requires a live connection and a motion preference that allows animation.

## Constitution Check

The board displays the three watched projects. It reads the established, redacted watcher response and calls no models. Legacy scene URLs open the board with a dismissible notice. The existing runner routes retain precedence. Scripted browser evidence and a real user session have separate acceptance.

## Project Structure

- `visual-office/index.html`, `src/entry.ts` and `src/route.ts` — the runner flags load `src/runner-page.ts` first (it mounts the existing runner controls independently of every scene); everything else (`/`, `?scene=board`, the legacy aliases, unknown scenes) loads `office-board.ts`. `legacy-notice.ts` builds the alias notice once at load. `index.html` carries the board's static title.
- `visual-office/src/office-2d.css` — kept only for the runner page. The 2D floor drawing (`office-2d.ts`) is removed (T019).
- `visual-office/src/office-snapshot.ts` — validated projection of the existing watcher response.
- `visual-office/tests/office-2d.test.mjs` — projection regressions; `legacy-routes.test.mjs` — routing and the notice.
- `specs/007-office-2d/` — decisions, acceptance and handoff.

Historical (superseded by T019): the T011 and Studio paragraphs below describe the retired views and are kept as the record of what was built.

T010 disconnects the old renderer from the runner and excludes the legacy art from the build. Preserve the watcher and existing runner approval flow.

T011 (desktop 2560×1440): `office-rooms.ts` exports `pixelScale`; `office-2d.ts` `fitFloor` sizes the canvas backing store to floor × integer scale (CSS size = backing / DPR) and draws through the same transform, hit-testing in floor units. Below 2× the canvas stays fluid (390 px and 1440 px behavior unchanged). `office-2d.css` widens the shell, fixes the inspector at 440 px beside the floor and raises the root font size at ≥2200 px. The workshop hides the facts list and update time. No new art, package or AGY call.

PRs #51–#53 add the opt-in `/?scene=studio` view (`office-studio.ts`, `studio-live.ts`, `watch-feed.ts`) and the watcher's `lastDelegation` summary. Routing and mapping rules live in `spec.md` FR-008/FR-009; the data rules live once in `contracts/watcher.md`. No new timer: Studio reuses the 3 s poll and 9 s staleness rule. The work board (`board-model.ts`, `office-board.ts`) is the default view after PR #55 and the board-default change; `entry.ts` holds the route order.
