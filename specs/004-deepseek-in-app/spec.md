# Feature spec 004: DeepSeek read-only worker inside Izu Office

Status: DRAFT, awaiting OWNER approval. Nothing here is implemented or verified.
Authority: AGENTS.md says runtime self-dispatch of DeepSeek needs a separate feature spec and approval. This is that spec.

## Problem
Izu Office only saves tasks and opens a terminal; the user must copy, paste and confirm by hand. For lightweight analysis (log reading, file inspection, short reviews) this adds steps and saves no quota.

## Goal
A task addressed to "DeepSeek" runs in the app through the standard OpenCode CLI, read-only, and shows the answer and measured token usage in the feed. Claude and Codex stay terminal-only with manual handoff, unchanged.

## Scope (in)
1. New recipient "DeepSeek (Flash)" in the composer. Model fixed to `opencode-go/deepseek-v4.1-flash` (variant only if later verified, see Open items).
2. Local endpoint `/__izu/ds` in the existing Vite bridge pattern (loopback, exact Host/Origin, POST, `x-izu-cli`-style header). It spawns `opencode-cli.exe run` directly. No wrapper, no new CLI install.
3. Fixed read-only agent `izu-ro` defined in an Izu-owned config directory (`runs/deepseek-ro/opencode.json`, project-local, git-ignored). All tools denied. No `--auto`. `--standalone` to keep the session private.
4. Input = task text plus up to N user-selected files from the three allowlisted roots, attached with `--file`. Size cap per file and in total (value set in plan, justified there).
5. Output captured as stdout, stderr, exit code and JSON events. Feed shows answer text, `tokens` (input/output/reasoning) from the `step_finish` event, elapsed time, and the failure reason if any. Cost is shown only if the CLI reports it; otherwise "unknown".
6. Hard ceiling per run (default 180 s), explicit process-tree cancel button, no automatic retry. On timeout: state "timed out", keep captured output.
7. Additive storage only: optional `run` object on the task. Existing keys and T006-T007 behaviour unchanged.

## Out of scope
Write access, shell, web, MCP; Luna, Terra, Pro, Gemini; background queues or concurrency above the pool limit (2); Claude/Codex auto-run; Himoe; changing global OpenCode config; Hốc List write access (it stays read-only: files are only attached, never written).

## Safety requirements
- Endpoint rejects non-loopback, wrong Origin/Host, unknown project IDs, paths outside the allowlisted roots, symlink escapes, files over the cap.
- The agent config denies every tool; a test must show a denied-tool attempt is refused WITHOUT paid inference (using a stub CLI), and one approved live test must show no tool event in the JSON stream.
- No credentials or service passwords in logs, feed or evidence.
- Prompt text is data; the answer is displayed as plain text, never executed or auto-applied.
- Usage counter shows calls this session; no silent model change, no silent retry.

## Acceptance criteria
- A1: With a stub `opencode-cli` (fixture script, 0 model tokens), a DeepSeek task shows answer, tokens, elapsed time; stderr and non-zero exit show as failures.
- A2: Timeout and Cancel kill the whole process tree (verified by a stub that spawns a child).
- A3: Path escape, unknown project, oversize file, wrong Origin: each returns an error and spawns nothing (tests).
- A4: Existing tests (35 Node, 53 Python at HEAD 68ece34) still pass; T006-T007 behaviour unchanged.
- A5 (needs OWNER approval, one paid call): live run on a synthetic fixture file returns an answer, `tokens` populated, no tool events.

## Open items (do not assume)
- `#max` variant acceptance is still unverified; the first live test uses the default Flash variant unless OWNER approves a comparison.
- Whether `--file` works for paths outside the config directory while all tools (incl. `external_directory`) are denied. Test with the stub, then with the one approved live call.
- Cause of the first 150 s hang on a cold `--standalone` start: unknown; the ceiling and cancel exist because of it.
- Token and cost fields are measured per run only; no savings percentage is claimed.

## Plan outline (for plan.md after approval)
1. Contract tests with stub CLI (Sol, node tests, `--test-isolation=none` in sandbox).
2. Bridge endpoint + agent config template + process control.
3. Composer recipient, feed rendering, task `run` field.
4. One OWNER-approved live test (A5), evidence under `runs/`.
Owner of implementation: Codex Sol High, one session, 0 images. Claude audits diff and runs build/tests outside the sandbox.
