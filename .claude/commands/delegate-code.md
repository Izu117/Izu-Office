---
description: Assign one approved coding task directly to a Flash worker in OpenCode Build
argument-hint: <approved task brief path and assigned checkout>
---
Execute the approved coding task: $ARGUMENTS

1. Read current AGENTS.md and the brief. Sonnet Medium leads and may implement directly; dispatch Flash-01 or Flash-02 only when useful. Opus is optional advice, Fable OWNER-only. No nested delegation.
2. Confirm the assigned checkout, one active writer, allowed files, permitted test commands, acceptance criteria, evidence directory and task-specific timeout/cancellation. Inspect git status/diff and preserve existing work. An approved coding brief authorizes those writes/tests; ordinary tool capability does not require another permission request. Missing material scope or protected gates still stop the task.
3. STOP with BLOCKED if project-specific writer/read-only restrictions prohibit this coding worker. Hoc-List currently retains that gate. MAX runtime VERIFIED for one coding worker on 2026-11-12: session ses_e342f95ecffeFF7aTgBa6E6EEc, Build, Flash#max, real write/shell tools, independent test and four negative mutations passed. Prefer opencode-go/deepseek-v4.1-flash#max for Flash-01/02 approved coding. Concurrent MAX execution is UNTESTED. Per-run model/variant evidence remains required. Evidence: C:/Users/admin/Documents/ChatGPT/LOCAL AI/FLASH_MAX_CODING_20261112/REPORT.md. The installed CLI uses model#variant, not an unsupported --variant flag. From the assigned checkout use the shell tool to invoke this installed executable DIRECTLY (substitute the approved brief path; do not use Invoke-GoWorker.ps1):

```powershell
& 'C:\Users\admin\AppData\Local\Programs\ai.opencode.desktop\resources\opencode-cli.exe' run --standalone --agent build --model opencode-go/deepseek-v4.1-flash#max --format json --file '<approved-task-brief.md>' 'Implement only the approved task in the attached brief. Read, write, edit and run only its permitted tests within its scope. Preserve dirty work and all protected gates. Do not delegate, commit, push, deploy, access secrets or change models. Report changed files, tests and blockers.'
```

4. Execute with the brief's process deadline and process-tree cancellation; capture stdout JSON events and stderr separately. Record exit code, elapsed time, timeout, requested/effective model (UNKNOWN if absent), tool outcomes and usage (UNKNOWN if absent). Do not infer completion from launch alone. No --auto, plan/izu-ro override, all-deny cwd, Pro, blind retry or silent fallback.
5. Inspect the diff and independently run the permitted focused tests. Report CHANGED / VERIFIED / BLOCKED. This project has no delegate-go review route. Use Sonnet or Codex for independent review, distinct from the implementation owner; do not create/copy a wrapper. No paid probe is authorized by this command.
