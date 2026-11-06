# Phase 2.6 verification and re-audit handoff

Local branch `fix/phase25-hardening` starts at the audited
`d24243684700121e4a4e506c0b30301928d23749`. The initial checkout was clean.
Implementation commit `8afbbc3ae5f937a1ba30a86449642de208fec98f` introduced
the mock broker boundary, trusted gate, lease fencing, reservations and
receipts. Commit `01333beeaef0ce6e7e384dee0150ce422b6b1c4b` adds adversarial
replays and Windows failure injection. Use the branch HEAD for the
independent audit.

## Findings and evidence

The pre-fix replay ran against the audited checkout using a temporary SQLite
database and synthetic room definitions. The original 36 tests passed.
The additional probe exited 0 and reported these results.

| Baseline observation | Observed result |
| --- | --- |
| Self-declared Claude and Sol strings, with `cost=float("nan")` | The forged task was submitted and leased. |
| Known task ID in a second room | An uncredentialed status call returned `QUEUED`. |
| Fake output, caller-built `GateReport` with 900 tests and self-appointed audit session | The task became `ACCEPTED`. No test ran. |
| Expired lease with no cleanup acknowledgement | The same task received a replacement lease. |
| Minimal fabricated v2 receipt with `ACCEPTED` and no gate or events | The parser returned `ACCEPTED`. |

| Finding | Disposition | Remediation and verification |
| --- | --- | --- |
| A. Trusted identity, HIGH | PARTIALLY FIXED | Scoped opaque grants, immutable session binding in SQLite, contract assignment, and distinct auditor principal. Replays reject role strings, reused and foreign grants, known cross-room IDs and direct privileged calls through the worker-facing surface. Three rooms complete independently. Strong OS identity separation remains blocked. |
| B. Quality gate, HIGH | PARTIALLY FIXED | A separate pinned unittest subprocess supplies actual command, exit code, executed count, passing count and logs. Replays reject fabricated gate or log, zero tests, wrong manifest or base, changed artifact and changed diff. Mock evidence cannot promote. The verified base and artifact are synthetic. Real Git base and diff capture and isolated execution of real project tests remain incomplete. |
| C. Lease and cleanup, HIGH | FIXED AND VERIFIED | The mock scheduler fences generation and attempt, rejects duplicate launch and late completion, and holds the writer slot during quarantine. Tests cover worker exit 7, timeout, cancellation, heartbeat loss, competing worktrees and restart during unresolved cleanup. A Windows integration test killed the broker while worker, child and grandchild were alive. All three handles signaled exit and restart preserved `QUARANTINED` and `UNKNOWN`. Live provider IDs, cancellation and idempotency are outside this verification. |
| D. OS isolation, HIGH | BLOCKED | Windows Job Object process-tree cleanup and synthetic environment filtering passed. Filesystem enforcement, cross-room OS isolation, reparse-point escape prevention and network egress have no verified real-worker boundary. OS sandbox status **PARTIAL**. See the [Windows assessment and boundary design](security.md). |
| E. Budget and quota, HIGH | PARTIALLY FIXED | The NaN bypass is closed. Whole-unit accounting rejects NaN, both infinities, negative or zero costs, booleans, fractional and malformed inputs, and excessive integers. Races verify transactional room and provider limits. Tests cover the per-task limit, held unknown reservation, and trusted usage above the reservation. Live pricing, billing reconciliation and provider-side request deduplication remain unverified. |
| F. Receipt integrity, MEDIUM | FIXED AND VERIFIED | The broker validates the v3 schema and project, task, attempt and evidence linkage on read. Truncated, mismatched, stale and mode-substituted receipts fail closed and leave a diagnostic. Legacy v1 mock receipts remain readable. Offline files are historical records. |

## Files and functions

- `izu_office/authority.py` adds `MockAuthority.__init__`, `enroll` and `_authorize`.
- `izu_office/contracts.py` adds `integer`, `canonical`, `sha`, `_hex`, `_events`, `valid_gate` and `parse_receipt`, and updates `registry`, `TaskContract.validate` and `read_receipt`. The record changes affect `TaskContract`, `WorkOrder`, `WorkResult`, `GateReport` and the transition table.
- `izu_office/scheduler.py` changes `Scheduler.__init__`, `submit`, `claim`, `heartbeat`, `control`, `finish`, `audit`, `status` and `receipt`, and adds `execute` and `evidence`. Internal functions are `_transaction`, `_authorize`, `_bind`, `_event`, `_get`, `_receipt`, `_move`, `_revoke`, `_retry_target`, `_recover`, `_budget_allows`, `_operation`, `_sol_task`, `_live`, `_binding`, `_verify_gate`, `_process_started`, `_settle`, `_mock_usage`, `_evidence` and `_inspect`. The old public helpers `assert_live`, `bind_session`, `event`, `get`, `live`, `move`, `recover`, `save_receipt` and `transaction` are removed from the public API.
- `izu_office/provider.py` updates `MockProvider.execute` and adds `authorize_real_execution`. `izu_office/runner.py` adds `_run` and `verify_fixture`, updates `run_mock` and removes the caller-side `fixture_gate`. `izu_office/windows_job.py` adds `_api`, `_check` and `WindowsJob.__init__`, `assign`, `stop` and `close`.
- `tests/test_scheduler.py` retains all 15 original scheduler cases. `SchedulerFixture` adapts setup, submission, dispatch, control, inspection and completion to the authorized broker path. `tests/test_hardening.py` adds 14 exploit and failure-injection cases. `tests/test_windows_job.py` adds three Windows integration cases. The original IMAO source, pilot, schema and regression file match the audited baseline.
- `README.md`, `docs/architecture.md`, `docs/security.md` and this document record the workflow, limitations and rollback.

## Verification results

| Command or check | Result |
| --- | --- |
| `python -B -m unittest discover -s tests -v` at the audited commit | 36 passed, exit 0. |
| `python -B -m unittest discover -s tests -v` after remediation | 53 passed, exit 0. The original 36 cases and all 17 added cases ran on Windows with Python 3.12.10. |
| `python -B -m izu_office rooms` | Three synthetic rooms, exit 0. |
| `python -B pilot.py` | 12 legacy fixtures. Three completed, six blocked and three intentionally failed. Exit 0. |
| Legacy source diff against the audited baseline | Exit 0 for `imao.py`, `imao.cmd`, `pilot.py`, `tests/test_imao.py` and `docs/report.schema.json`. |
| Protected checkout metadata before and after the final test run | Matching HEAD and porcelain-status fingerprints for Hốc List, COTK Auto Bot and eight Auto Bot worktrees. The COTK directory and two worktree containers did not yield Git metadata. No local AI Trainer checkout was identified. Status fingerprints cannot detect an edit that preserves an existing dirty status. No implementation or tests targeted these paths. |

Logs and exit codes are under the ignored `runs/phase26-verification/`
directory. Source and runtime rollback are documented in [Architecture](architecture.md).
The commits use a command-scoped local Codex author identity because Git
had no configured author.

**Keep M3 blocked.** A fresh independent Claude audit of
the final commit is required. Real-worker OS isolation, real Git evidence
and provider billing and cancellation controls need separate verification
before owner authorization for M3.
