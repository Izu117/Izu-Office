# Izu Office AI Workflow

## Effective routing — OWNER 2026-11-29 (supersedes 2026-11-12)

Canonical policy: `G:\AI-Workstation\SHARED_BRAIN\GLOBAL_RULES.md` and repository `AGENTS.md`.

- **Coordinator (Antigravity / Neon):** Explores the codebase, challenges assumptions, generates focused context with `graphify` CLI, splits non-overlapping task contracts, dispatches writers/reviewers directly (flat — no nested delegation), and runs deterministic acceptance checks before returning findings.
- **Lead Coder:** Claude Opus 5.5 `medium`.
- **Backend / Worker / Independent Review & Audit:** Codex `gpt-6.2-sol` `high`. Independent review must run in a separate role/session from the implementation owner.
- **RETIRED (2026-11-29, expired 2026-12-01):** DeepSeek, OpenCode-Go, `opencode-cli.exe`, Flash-01/02, `Flash#max`, `/delegate-code`, and `/delegate-go`. Do not invoke them or recreate wrappers.

## Execution & Evidence Discipline

1. Inspect `git status` and `git diff` before editing; preserve all dirty/untracked user work. One active writer per worktree.
2. Apply a 5–10 minute watchdog (`300–600s`) to Claude and Codex CLI runs with explicit process-tree cancellation.
3. Record for every delegated run: requested/effective model and effort, session ID (if available), exit code, elapsed time, timeout ceiling, changed files, and verified test output.
4. The Izu Office viewer/board runtime does not self-dispatch external models. Historical receipts under `runs/` are preserved for audit provenance only.
5. No paid probe, commit, push, merge, or deploy without explicit Owner authorization.
