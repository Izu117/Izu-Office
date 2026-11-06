# Architecture

IMAO supplies local policy and mock workflow foundations. One core owns contracts, room state and receipts. Future APIs and dashboards consume that core. Repository identities are references to separate repositories.

## Phase 2

The v2 registry declares three synthetic rooms. A single SQLite scheduler owns
task, lease, session and receipt state. The IMAO v1 command and fixture workflow
are retained for compatibility, with no real dispatch. New scheduling is
implemented only in the v2 core.

Claude submits contracts and audits evidence from a session distinct from the
planner and Sol. Sol claims work and submits fixture gate results. The runner
uses fixed Python subprocesses and separate output checks. Retry takes place
when claims recover expired leases. Budgets count simulated cost per attempt.
Provider capacity accepts 1 to 8 slots and defaults to two engineering slots.

## Rollback

Stop the mock runner. Preserve receipts as needed and switch the Izu Office
checkout to the local main baseline. The feature branch and its history remain
available. Use a fresh SQLite path for a new run. No migration of an external
project is involved.
