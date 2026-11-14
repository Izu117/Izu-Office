# Feature spec 005: viewer-only Izu Office (watch Claude and the AIs work)

Status: APPROVED by OWNER 2026-11-10 ("Duyệt 005"). Nothing here is implemented or verified.
Decision source: OWNER, 2026-11-10 ("bỏ giao việc; chỉ cần một văn phòng sống động để xem Claude và các AI đang làm gì; AI rảnh ra phòng giải lao; chat giao việc để sau").

## Problem
Izu Office mixes two jobs: a task composer with manual CLI handoff (extra steps, low value) and a scene driven by static demo data. The OWNER wants one thing: see, at a glance, which Claude sessions are active in which project and who they delegate to.

## Goal
A read-only office. For each project room, show the Claude session working there and the AIs it delegates to, derived from local session files. Idle staff go to the lounge. The app calls no AI and writes no task data.

## Scope (in)
1. **Remove the assignment features**: composer (recipients Claude, Sol, DeepSeek), "Mở CLI" button and `/__izu/cli/open`, task queue and handoff/ack states, the in-app DeepSeek run (`deepseek-bridge.mjs`, its Vite registration, UI, tests). Do NOT delete data already in the user's localStorage; just stop reading it.
2. **Presence per project.** One Claude character per project room (LoRA, Hốc List, Auto), shown only while a Claude Code session for that project root is active; hidden after a timeout. Four projects running means four Claude sessions, each in its own room. A fourth project needs a new allowlisted root and room (out of scope here, see Open items).
3. **Delegation view.** When a Claude session runs a delegation command, show the target character working in that room until the command ends: `codex exec` -> Sol, `opencode run` -> DeepSeek, Antigravity `agy` -> Gemini. Label = the first `TASK:` line of the delegated contract if present, else a generic "đang xử lý"; never show full prompt text.
4. **Idle behaviour.** Staff with no active work walk to the lounge (coffee, sofa) and return to desks on work, reusing the existing idle-behavior scheduler.
5. **Activity feed** lists recent delegations across all projects: time, project, actor -> target, short label, outcome (running / ended; exit status only if the transcript records it).
6. **Docs**: update AGENTS.md and docs/PRODUCT-SCOPE.md DeepSeek activation text (the in-app channel is removed; the Claude Code -> OpenCode CLI channel stays ACTIVE).

## Out of scope
Any task assignment or chat (future spec 006: click an employee to chat through the CLI); hooks or any change to `~/.claude` or other global settings; new rooms; visual redesign (spec 003 continues separately); Codex background runner (spec 001) and its panel are left untouched.

## Data sources (read-only, 0 model tokens)
- Claude Code session registry `~/.claude/sessions/*.json` and transcripts `~/.claude/projects/<project-dir>/*.jsonl` (existing `observeSessions()` already reads headers).
- Codex session files `~/.codex/sessions/YYYY/MM/DD/*.jsonl` for Codex's own activity.
- New: tail-read only the last 256 KiB of each recent transcript, poll every 3 s, parse only tool-use records whose command starts with a known delegation command, plus timestamps. Keep nothing else; never store or display prompt bodies, file contents, credentials or tokens. Ignore malformed or partial lines.

## Safety requirements
- Endpoint(s) stay loopback-only with exact Host/Origin, GET only; session ids and paths validated as today; only the four allowlisted watch roots are read (the three project roots plus Izu Office; the Codex runner allowlist in `cli-bridge.mjs` stays at three).
- Redact obvious secrets in any label; cap label length (80 chars).
- The app never writes to `~/.claude`, `~/.codex` or project repos.

## Acceptance criteria
- A1: With synthetic transcript fixtures (no real sessions), a Claude session in project X shows Claude in room X; none in other rooms; it disappears after the inactivity timeout.
- A2: Fixture transcripts containing `codex exec` / `opencode run` / `agy` commands show Sol / DeepSeek / Gemini working in that room while running and idle after; the label comes from the `TASK:` line; prompt bodies never reach the UI payload (test).
- A3: Two simultaneous fixture sessions in two projects show two Claudes and two independent delegations.
- A4: No remaining UI or endpoint can create a task, open a CLI or run an AI (tests assert the removed routes return 404 and the composer is absent).
- A5: Malformed, huge or missing transcript files never crash the server or the page.
- A6: Existing scene, camera, pathfinding, layout and idle-behavior tests pass; AGENTS.md and PRODUCT-SCOPE.md match the new channel list.
- A7 (live, no paid call): with this very Claude Code session active in the Izu Office root, the viewer shows it, and shows Sol while a real `codex exec` runs.

## Open items (do not assume)
- VERIFIED 2026-11-11 on two real transcripts of this project (Claude Code 2.1.321, read-only, shapes only): a tool call is a line with `type:"assistant"`, top-level `timestamp`, `cwd`, `sessionId`, `version`, and `message.content[]` parts `{type:"tool_use", id, name:"Bash", input:{command, description, timeout?}}`. Its end is a line with `type:"user"`, `message.content[]` part `{type:"tool_result", tool_use_id, is_error}` and top-level `toolUseResult:{stdout, stderr, interrupted, ...}`. No exit code is recorded: outcome is `is_error` / `interrupted` only. Parser notes: (a) lines of `type:"api-request-blob"` repeat earlier `tool_use` parts and must be skipped (match on `type` exactly); (b) shell commands can also come through the `PowerShell` tool, same `input.command`; (c) lines can be very large (67 lines in a 256 KiB tail), so the first partial line must be dropped and a tail may hold few records. Still UNVERIFIED: stability across Claude Code versions (one version seen).
- VERIFIED 2026-11-11 (one observation): the transcript mtime equalled the wall clock in the same second as a running tool call, so a 3 s poll is plausible, but this is one observation and not proof; re-check in step 3.
- Whether to show Claude sessions whose project root is not one of the three rooms (default: ignore).
- Whether the runner (spec 001) panel stays visible (default: untouched).
- DECIDED 2026-11-12 (OWNER, "ok thêm đi"): Izu Office is a fourth WATCH root (`session-watch.mjs` `watchRoots`, id `izu`), shown in the existing hub room (the coordinator's Claude). It is NOT added to `cli-bridge.mjs` `projects`, so the runner cannot target this repo. A `codex exec`/`agy` run from the Izu Office root has no Sol/Gemini seat to wake (the hub has none): it appears in the feed as project "Izu Office" only; `opencode run` still wakes a DeepSeek worker. VERIFIED live 2026-11-12: `/__izu/watch` reports `izu` active while this Claude Code session runs. UNVERIFIED: Sol working in the hub (no seat) and a real `codex exec` from the Izu Office root (paid call, needs OWNER OK).
- DECIDED 2026-11-13 (OWNER): each watched project also counts transcripts of its Git-registered worktrees (`git worktree list --porcelain -z` on the watch root, NUL-delimited so non-ASCII paths are exact (git 2.36+; older git falls back to the root alone), read-only, 2 s timeout, result cached 30 s per root, stale/prunable entries skipped; failure falls back to the root alone). Membership is Git registration, never a folder-name prefix. The newest 5 transcripts across the root and its worktrees are used (the 120 s activity window, 256 KiB tail and delegation limits are unchanged); the endpoint still returns no paths. Tests use synthetic fixtures. VERIFIED live 2026-11-14 (one observation, LoRA): a real Claude Code session in a Git-registered LoRA worktree (one short `claude -p` run started by Claude on the OWNER's word, not an OWNER work session) made `/__izu/watch` report `lora` active 8 s after it ended, and `?scene=v2` showed the LoRA-room Claude with its "Claude · LoRA" label; 151 s after the session both were off again. Only the worktree's transcript folder was fresh (the root's newest transcript was about 33 hours old), so the detection came through worktree discovery. UNVERIFIED: Hốc List with a real session, and worktree sessions of the other projects.
- Still open: one Claude character per project room (needs per-room seat spots and sprites; art step with OWNER review).
- A further project beyond these four: needs an allowlisted root, a room and layout space; separate change.

## Plan outline (after approval)
1. Remove assignment features and update docs (Sol, with tests asserting removal).
2. Read-only watch endpoint and parser with fixtures (Sol).
3. Bind presence and delegations to the scene, feed and idle behavior (Sol).
4. Live check A7 in the browser (Claude). Owner: Codex Sol High in short sessions; Claude audits and runs build/tests outside the sandbox.
