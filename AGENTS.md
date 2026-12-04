# Izu Office repository rules

## Effective routing — OWNER 2026-12-03 (supersedes 2026-11-29)

Canonical global rules live in `G:\AI-Workstation\SHARED_BRAIN\GLOBAL_RULES.md`. Project-specific gates below remain binding.

- **Coordinator (Antigravity / Neon):** Explores, critiques, briefs with `graphify` CLI (package `graphifyy`), splits non-overlapping tasks, and independently verifies results (reproducing findings deterministically before returning bugs to a writer). Coordinator does not write implementation code, scripts, or tests on a writer's behalf.
- **Lead Coder (UI/UX & Frontend):** Claude Sonnet `medium` (`--model sonnet --effort medium`). Escalate to Claude Opus `medium`/`high` only with explicit Owner approval or for 1 rescue/hard art-direction pass when Sonnet is stuck.
- **Backend / Core / Worker / Tool:** Codex `gpt-6.2-sol` `high` (`service_tier="priority"`). Up to 2 non-overlapping Sol workers allowed.
- **Independent Review & Audit:** 1× Codex `gpt-6.2-sol` `medium` (`-s read-only`) at the end of each major milestone/Phase, or `gpt-6-luna` `high` for lightweight checks. Implementer and independent reviewer must remain separate sessions/roles.
- **Antigravity:** Unchanged. **Fable:** OWNER-only.
- **RETIRED (2026-11-29, expired 2026-12-01):** DeepSeek, OpenCode-Go, `opencode-cli.exe`, Flash-01/02, `Flash#max`, `/delegate-code`, and `/delegate-go`. Do not invoke them or recreate wrappers for them. Historical receipts, logs, and `runs/` evidence remain archived for provenance only.
- **Dispatch discipline:** One active writer per task/worktree. Flat dispatch only — no nested delegation, no blind retries, and no silent model fallback. Apply a 5–10 minute watchdog (`300–600s`) to Claude and Codex CLI runs, with explicit process-tree cancellation and capture of stdout, stderr, exit code, requested/effective model & effort, session ID, timeout, and tool evidence. No paid probe, commit, push, merge, or deploy is authorized without explicit task approval.

## Project-specific rules & gates

- **Working rules:** Minimise quota and redundant handoffs; do not duplicate planning; use Spec Kit or Archify only when useful; prefer deterministic tests before a Fable review; keep the CLI-first single-window workflow; never mix IZU and Himoe environments.
- **Task contracts:** Concise English (`TASK / PROJECT / OWNER / OBJECTIVE / CURRENT_STATE / RELEVANT_INPUTS / ALLOWED_ACTIONS / CONSTRAINTS / ACCEPTANCE_CRITERIA / VERIFICATION / EXPECTED_OUTPUT`), omitting irrelevant fields. Pass targeted file paths and focused context, not whole directories.
- **Runtime scope:** Izu Office viewer/board runtime self-dispatch of external models stays out of scope and requires a separate feature spec and Owner approval. Keep historical logs, receipts, and rollback files intact.
- **Gemini visual/design work (OWNER decision 2026-11-10):** Antigravity CLI (`agy`) may be orchestrated directly for image generation and visual review (findings only for review; repo edits go through the assigned implementation owner). Conditions: Owner states a numeric budget of outer `agy` calls before the first paid call; review a 1-call pilot before any batch; one outer call produces one deliverable; at most one redo per asset class after changing a relevant condition; no silent model change; at most two `agy` agents in parallel, each writing to its own directory under `runs/`. Record exact command, session ID, output SHA-256, observed internal call count, and elapsed time. Local checks and previews use 0 model tokens. Brief template: `specs/003-visual-rebuild/antigravity-brief-guide.md`.
- **Isolation & security:** Use synthetic fixtures. Protected project gates (including the Hốc List read-only/writer rules) remain binding. Changes to other repositories require a separate approved contract. Never modify global agent configuration without explicit Owner authorization. Keep secrets, datasets, and sensitive logs out of Git. Record provenance, verify gates with independent evidence, and document rollback.
