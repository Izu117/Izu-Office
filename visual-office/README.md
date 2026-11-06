# Izu Office Visual Prototype

Phase 3A is a browser-only isometric prototype. The three rooms, six characters
and their tasks use synthetic data. The prototype binds to Windows loopback and
uses local assets. It has no IMAO, transcript, model or provider connection.

## Run on Windows

From the Izu Office repository root, use Node.js 22.18 or newer.

```powershell
# First run installs the locked packages in the ignored lab with scripts disabled.
.\visual-office\Start-VisualOffice.ps1 -Install

# Subsequent runs use the existing lab dependencies.
.\visual-office\Start-VisualOffice.ps1
```

Open [Izu Office on localhost](http://127.0.0.1:4173/). Stop Vite with Ctrl+C
in its terminal. The script stages source and dependencies under
`runs/phase3a-lab/app`.

Select a room tab to move the camera, or choose **Toàn cảnh** to reset. Drag
to pan and use the wheel or the +/− controls to zoom. Click a character or its
row to see its role and task. The four demo buttons change that character's
state. **Đi bộ** walks to the other position and returns to **Sẵn sàng** on
arrival. The preview state resets on refresh.

## Verify

After staging, run these commands from the Izu Office repository root.

```powershell
npm.cmd --prefix .\runs\phase3a-lab\app test
npm.cmd --prefix .\runs\phase3a-lab\app run build
python -B -m unittest discover -s tests
```

The JavaScript tests cover project and desk placement, an A* route in both
directions for all six characters, and projection round-trips. Browser QA
requires WebGL. The current prototype uses in-memory demo state and a single
desktop/mobile layout.

See [third-party attribution](THIRD_PARTY.md) for the pinned renderer and art.
