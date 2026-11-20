# Implementation Plan: A small live 2D office

**Date**: 2026-11-17 · [Spec](spec.md)

## Summary

Use one daily browser viewer at `/` and reuse `GET /__izu/watch`. Render one pixel-art floor, a text status for every desk and a desk inspector. T008 made 2D the default after T007. T009 sends legacy scene bookmarks to 2D and keeps the explicit runner entry points.

## Technical Context

Existing Vite and TypeScript, Canvas 2D for the floor and native controls for accessible selection. No package, hosting, hook, or provider changes. Poll every three seconds in the foreground with a two-second request deadline. Redraw the floor on selection or activity change; no animation loop. The visual change is a monitor lighting up next to the same stationary character.

## Constitution Check

Personal scope is the three watched project rooms plus the unassigned workshop (the watcher also scans the Izu Office root, which no room reads). The app reads only the established, redacted watcher response. Model budget is zero. Existing scene and runner routes retain their behavior. Scripted browser evidence and a real user session have separate acceptance.

## Project Structure

- `visual-office/index.html` and `src/entry.ts` — route ordinary visits and old scene bookmarks to 2D. The runner flags load `src/runner-page.ts`, which mounts the existing runner controls independently of the old scene.
- `visual-office/src/office-2d.ts` and `office-2d.css` — desk UI, polling, and original floor drawing.
- `visual-office/src/office-snapshot.ts` — validated projection of the existing watcher response.
- `visual-office/tests/office-2d.test.mjs` — projection and routing regressions.
- `specs/007-office-2d/` — decisions, acceptance and handoff.

T010 disconnects the old renderer from the runner and excludes the legacy art from the build. Preserve the watcher and existing runner approval flow.

T011 (desktop 2560×1440): `office-rooms.ts` exports `pixelScale`; `office-2d.ts` `fitFloor` sizes the canvas backing store to floor × integer scale (CSS size = backing / DPR) and draws through the same transform, hit-testing in floor units. Below 2× the canvas stays fluid (390 px and 1440 px behavior unchanged). `office-2d.css` widens the shell, fixes the inspector at 440 px beside the floor and raises the root font size at ≥2200 px. The workshop hides the facts list and update time. No new art, package or AGY call.

PRs #51–#53 add the opt-in `/?scene=studio` view (`office-studio.ts`, `studio-live.ts`, `watch-feed.ts`) and the watcher's `lastDelegation` summary. Routing and mapping rules live in `spec.md` FR-008/FR-009; the data rules live once in `contracts/watcher.md`. No new timer: Studio reuses the 3 s poll and 9 s staleness rule. The work board (`board-model.ts`, `office-board.ts`) is the default view after PR #55 and the board-default change; `entry.ts` holds the route order.
