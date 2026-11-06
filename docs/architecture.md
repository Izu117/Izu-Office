# Architecture

IMAO supplies local policy and mock workflow foundations. One core owns
contracts, room state and receipts. Repository identities reference separate
repositories. The IMAO v1 CLI, pilot, schema and tests remain available for
compatibility.

## Mock scheduler

The registry declares three synthetic rooms. Trusted bootstrap code
provisions planner, Sol and auditor grants and gives the broker its SQLite
path. The API takes an enrolled handle for submission, dispatch, control,
inspection and audit. The broker runs the fixed worker and separately runs a
pinned unittest manifest over the collected artifact. It records the command,
exit code, executed and passing counts, and logs. Evidence binds the pinned
synthetic base digest, artifact and diff digests, policy and manifest, room,
task and attempt. The synthetic fixture has an empty source diff. The auditor
reads the authoritative report and returns a decision referencing that exact
evidence. Acceptance and receipt creation occur in one transaction.

Claims reserve fixed integer mock units under task, room and provider caps in
the same transaction as issuing the lease. A reservation that never launches
can be released. A launched attempt holds its reservation as `UNKNOWN`
until the trusted runner confirms cleanup and reconciles the fixture price.
An overrun records actual usage, fails the attempt and freezes subsequent
claims for that provider. Provider capacity accepts one to eight slots and
defaults to two engineering slots. Each provider defaults to 60 mock units.
The schema reserves a request-ID field for a future adapter. No provider
requests are issued in the mock.

The lease binds a random attempt ID and increasing generation. Launch changes
the attempt from reserved to active exactly once. Revoking an active attempt
keeps the worktree, room and provider slot quarantined until cleanup is
confirmed. A late result cannot publish after revocation. After restart, an
expired active attempt is quarantined. The broker cannot safely infer cleanup
from a saved PID, so uncertainty keeps the slot and reservation held.

## Receipts and rollback

Broker-generated receipts use v3. The schema checks mode, project, task,
attempt, status, events, gate evidence and audit linkage. The broker compares
the receipt against its authoritative state and rehashes the evidence when
reading an accepted receipt or status. Corruption records a diagnostic in
`receipt_errors` and an event in the task trail. The standalone reader can
display v1 and structurally valid v2 receipts and parse v3 files. An exported
file by itself has no authoritative linkage or promotion authority.

1. Stop new claims. Cancel active work through the broker and wait for
   `PROCESS_STOP_CONFIRMED` or verified isolation before releasing any slot.
   Keep quarantined attempts blocked if cleanup or billing is uncertain.
2. After stopping the broker, retain a consistent copy of the SQLite database
   and any journal sidecars, process and attempt records, and verification
   receipts. Record the source commit and broker policy used for that run.
   Treat the copy as forensic state and keep it out of Git.
3. For source rollback, switch a clean checkout to
   `feature/imao-mock-core` at
   `d24243684700121e4a4e506c0b30301928d23749`. Keep the remediation branch.
   Use the legacy source for fixture reproduction only because it contains
   the audited exploits.
4. Keep legacy and hardened SQLite state separate. The hardened broker rejects
   legacy state without migration. Use a fresh path for a new isolated mock
   run and preserve the old database read-only. If restoring a hardened
   snapshot, reopen it under the matching broker and policy and retain
   quarantine until cleanup and usage are independently resolved. A fresh
   database does not make a previously quarantined writable location safe.
