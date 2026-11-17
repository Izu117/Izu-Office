# Implementation Plan: A small live 2D office

**Date**: 2026-11-17 · [Spec](spec.md)

## Summary

Add a browser view at `/?scene=2d`. Reuse `GET /__izu/watch`. Render one original pixel-art floor and a textual desk inspector. Keep the explicit runner entry points. T008 changes the default to `/` after the measured real-session run (T007); `?scene=v2` and `?scene=v1` keep the chibi scenes.

## Technical Context

Existing Vite and TypeScript, Canvas 2D for the floor and native controls for accessible selection. No package, hosting, hook, or provider changes. Poll every three seconds in the foreground with a two-second request deadline. Redraw the floor on selection or activity change; no animation loop. The visual change is a monitor lighting up next to the same stationary character.

## Constitution Check

Personal scope is the existing three project rooms plus the Izu watcher root. The app reads only the established, redacted watcher response. Model budget is zero. Existing scene and runner routes retain their behavior. Scripted browser evidence and a real user session have separate acceptance.

## Project Structure

- `visual-office/index.html` and `src/entry.ts` — routing. `/` and `?scene=2d` open the 2D office, `?scene=v2` and `?scene=v1` open the chibi scenes, and the runner flags keep precedence.
- `visual-office/src/office-2d.ts` and `office-2d.css` — desk UI, polling, and original floor drawing.
- `visual-office/src/office-snapshot.ts` — validated projection of the existing watcher response.
- `visual-office/tests/office-2d.test.mjs` — projection and routing regressions.
- `specs/007-office-2d/` — decisions, acceptance and handoff.

Stop after the four desk states, source failure and recovery, and responsive browser checks. Any further animation is outside this pass. The default switch is T008.
