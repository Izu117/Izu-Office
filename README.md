# Izu Office

Izu Office is a Windows localhost Work Board that displays activity from the local session watcher. The board, launcher, and optional runner live in `visual-office/`. The runner host uses `izu_office/windows_job.py` to manage its process tree.

See the [Visual Office guide](visual-office/README.md) for launch, verification, and runner modes.

## Local verification

Use Node.js 22.18 or newer and Python 3.12 on Windows. With the locked npm dependencies available in `visual-office/`, run these commands from the repository root.

```powershell
npm.cmd --prefix .\visual-office run typecheck
python -B -m unittest discover -s tests -v
```

## History

The retired mock CLI and scheduler are documented in the [IMAO migration record](docs/migration/imao.md) and [Phase 2.6 verification record](docs/phase26-verification.md). Earlier source and assets are available in Git history.
