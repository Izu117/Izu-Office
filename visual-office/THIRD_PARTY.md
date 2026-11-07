# Third-party attribution

## OfficeAI

[OfficeAI by OfficeAI Team](https://github.com/dykyi-roman/office-ai) at
[`41a069e76a86e0ae9e8f7c9d633fcc7e7362bda8`](https://github.com/dykyi-roman/office-ai/commit/41a069e76a86e0ae9e8f7c9d633fcc7e7362bda8).
The GitHub source archive used for this port had SHA-256
`1218a83c456d788cce76f38de2543c5a6bb03038472a23bd3fb89cc1d5a8d8fc`.

Copyright (c) 2026 OfficeAI. The upstream MIT notice is preserved verbatim
in [public/OfficeAI-LICENSE.txt](public/OfficeAI-LICENSE.txt) and shipped with
the built web files.

- `src/vendor/office-ai/renderer/` adapts OfficeAI's `OfficeScene`,
  `CameraController`, `AgentSprite`, `AnimationController`, `Pathfinder`,
  `DeskManager`, `SpeechBubble` and `utils/isometric`. The scene retains
  OfficeAI's Pixi initialization, asset loading, isometric placement, agent
  selection and renderer components. The browser adapter supplies the map
  and local state in place of Tauri events and Svelte settings.
- `src/vendor/office-ai/types/` retains the OfficeAI agent and office types,
  with a demo source added. Imports were adjusted for the smaller project.
- `public/static/tiles/` and `public/static/sprites/agents/` contain the
  upstream tile and character atlases from the same commit. The upstream
  `scripts/generate-tiles.ts` and `scripts/generate-sprites.ts` document their
  generation. The Izu layout, signs and room boards are drawn locally.

PixiJS and Vite are pinned in `package-lock.json` at 8.16.0 and 7.3.1.

## Izu Office Chibi art

`public/static/chibi/` contains four original pixel-art atlases. The local
generator `tools/build_chibi.py` draws transparent 96×96 frames for the
OfficeAI animation names. Pillow is needed only to regenerate the atlases.
The new workstations and plants are drawn in the PixiJS scene. The scene
still uses OfficeAI's tile atlas for floors and the retained furniture.
