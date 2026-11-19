# Existing watcher contract

The pilot reads same-origin `GET /__izu/watch` from the daily local launcher. The views require the keys of their watched rooms (`lora`, `hoc`, `auto`), each with `claude.active` and a delegations array. The watcher also scans the Izu Office root and returns `izu`, but no room reads it. An agents array is optional. `observedAt` is used when valid; otherwise the client records receipt time. Other fields and unknown project keys are ignored. `lastDelegation` is optional and additive; a missing or malformed one never invalidates a snapshot.

HTTP errors, malformed snapshots and timeouts mark the view as stale or unavailable. The view issues no writes, reads no transcripts itself, and uses no event replay. The watcher contract and its loopback guard stay intact.

## `lastDelegation` (PRs #52 and #53)

This section is the one authority for the rule. Code: `visual-office/session-watch.mjs` (`parseTranscriptTail`, `observe`, `settleLiveness`, `createDelegationLedger().latest`, `summarize`). Tests: `visual-office/tests/background-delegation.test.mjs` (BG1–BG14). The Studio wording is in [spec.md](../spec.md) FR-009; the daily 2D view does not show it.

**Shape.** One optional object per project: `{caller:"claude", cli:"OpenCode CLI"|"Codex CLI"|"Antigravity CLI", mode:"foreground"|"background", launchedAt, returnedAt, notifiedAt, live, outcome, reportDelivery:"unverified"}`. It carries no command, prompt, output, path, task id or model. `outcome` is `pending`, `completed`, `failed`, `killed` or `unknown`.

**What proves a launch.** A Claude `Bash` or `PowerShell` tool call whose command starts `codex exec`, `opencode run` or `opencode-cli run`, or `agy` (after wrappers, env assignments and simple variable expansion; text after a heredoc is ignored) is a launch. It proves Claude issued that command and nothing about the child.

**Background acknowledgement.** For `run_in_background`, the tool result carrying a valid `backgroundTaskId` only acknowledges the launch. It sets `returnedAt`. It does not mean completed; the task stays `pending`. An error or interrupted result is `failed`; an acknowledgement without a task id can never be matched and ends as `unknown`.

**Live evidence and expiry.** A background task is `live` only while its own evidence is at most 120 s old (`activeMs`, inclusive). Its evidence is its launch, its acknowledgement and any matched notification of any status. Unrelated writes to the parent transcript neither extend the window nor revive a task. When the window lapses it becomes `ended` with `outcome:"unknown"`, and a later matched terminal notification can still settle it. A foreground call is `live` while its session is active (transcript changed within 120 s).

**What a terminal notification proves.** A `<task-notification>` with status `completed`, `failed` or `killed` settles the outcome when it matches the launch: same parent transcript, same task id, and the same tool call when it names one. The first terminal notice wins; duplicates are harmless. `notifiedAt` is when the parent session was told, not when the child exited.

**Report delivery stays unknown.** `reportDelivery` is always `"unverified"`: nothing shows that the child's report reached the user or was used. The UI must say "Đã báo …", never imply the report arrived.

**Selection.** The newest launch of a project wins, foreground included, by launch time. A later launch replaces the retained snapshot; an older launch, or a late notice for an older task, never does. The snapshot's own entry still refreshes its outcome. `project.delegations` and its live counts are unchanged and independent.

**Cutoff and invalid timestamps.** A launch is a candidate only if its `startedAt` is a valid timestamp and no more than 24 h old (`LEDGER_TTL_MS`), measured from launch. An undated or malformed launch is never a candidate (there is no first-seen fallback), though it still appears in `project.delegations`. A transcript that stays in view does not reinsert an expired launch.

**Restart.** Nothing is persisted. The ledger is bounded RAM (64 entries) and starts empty. After a watcher restart only launches still inside the 256 KiB tail of the newest five transcripts (per project, across its worktrees) are re-derived on the next poll. Older launches and their notifications cannot be correlated, so the summary is absent until a new delegation appears.
