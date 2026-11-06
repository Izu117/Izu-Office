"""Broker-owned SQLite state for synthetic project rooms."""
from contextlib import contextmanager
from dataclasses import asdict
import json
import sqlite3
import subprocess
import time
from uuid import uuid4

from imao import Blocked
from .authority import MockAuthority
from .contracts import (
    MOCK_BASE_SHA, MOCK_ONLY, AuditDecision, TaskContract, WorkOrder, WorkResult, canonical,
    integer, parse_receipt, sha, transition, valid_gate,
)
from .provider import MockProvider
from .runner import MANIFEST_HASH, MANIFEST_VERSION, verify_fixture

_PROVIDERS = {"deepseek", "gemini"}
_TERMINAL = {"ACCEPTED", "FAILED", "CANCELLED"}


class Scheduler:
    def __init__(self, path, rooms, provider_slots=None, clock=time.time, *,
                 authority=None, provider_budgets=None):
        self._path = path
        self._rooms = dict(rooms)
        self._authority = authority if authority is not None else MockAuthority()
        self._slots = dict(provider_slots if provider_slots is not None else {"deepseek": 2, "gemini": 1})
        self._budgets = dict(provider_budgets if provider_budgets is not None else dict.fromkeys(_PROVIDERS, 60))
        if (not self._slots.keys() <= self._budgets.keys() <= _PROVIDERS
                or any(not integer(count, maximum=8) for count in self._slots.values())
                or any(not integer(limit) for limit in self._budgets.values())
                or any(not integer(room.budget) or not integer(room.slots, maximum=8)
                       for room in self._rooms.values())):
            raise Blocked("Invalid broker capacity or budget")
        self._clock = clock
        self._provider = MockProvider()
        with self._transaction() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version == 3:
                return
            if version != 0 or db.execute("SELECT 1 FROM sqlite_master WHERE type='table'").fetchone():
                raise Blocked("Legacy or unknown scheduler state; archive it and use a fresh database")
            db.execute("""CREATE TABLE tasks (
                seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, room TEXT NOT NULL,
                provider TEXT NOT NULL, worktree TEXT NOT NULL, contract TEXT NOT NULL,
                status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, attempt_id TEXT,
                expires REAL, deadline REAL, revoke_to TEXT, output TEXT, source_diff TEXT,
                gate TEXT, gate_hash TEXT, audit TEXT, receipt TEXT
            )""")
            db.execute("""CREATE TABLE attempts (
                id TEXT PRIMARY KEY, task TEXT NOT NULL, generation INTEGER NOT NULL,
                phase TEXT NOT NULL, reserved INTEGER NOT NULL, billing TEXT NOT NULL,
                actual INTEGER, request_id TEXT UNIQUE, failure TEXT, UNIQUE(task, generation),
                FOREIGN KEY(task) REFERENCES tasks(id)
            )""")
            db.execute("""CREATE TABLE processes (
                attempt_id TEXT NOT NULL, stage TEXT NOT NULL, pid INTEGER NOT NULL,
                started REAL NOT NULL, PRIMARY KEY(attempt_id, stage),
                FOREIGN KEY(attempt_id) REFERENCES attempts(id)
            )""")
            db.execute("""CREATE TABLE events (
                seq INTEGER PRIMARY KEY, task TEXT NOT NULL, kind TEXT NOT NULL, at REAL NOT NULL
            )""")
            db.execute("""CREATE TABLE sessions (
                id TEXT PRIMARY KEY, principal TEXT NOT NULL, room TEXT NOT NULL,
                role TEXT NOT NULL, task TEXT
            )""")
            db.execute("""CREATE TABLE receipt_errors (
                seq INTEGER PRIMARY KEY, task TEXT NOT NULL, reason TEXT NOT NULL, at REAL NOT NULL
            )""")
            db.execute("""CREATE TABLE audit_reads (
                attempt_id TEXT NOT NULL, session TEXT NOT NULL, evidence TEXT NOT NULL,
                PRIMARY KEY(attempt_id, session), FOREIGN KEY(attempt_id) REFERENCES attempts(id)
            )""")
            db.execute("PRAGMA user_version=3")

    @contextmanager
    def _transaction(self):
        db = sqlite3.connect(self._path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def _authorize(self, session, action, room=None, task=None):
        grant = self._authority._authorize(session, action, room, task)
        if grant.room not in self._rooms:
            raise Blocked("Unregistered mock room")
        return grant

    def _bind(self, db, grant):
        scope = (grant.principal, grant.room, grant.role, grant.task)
        db.execute("INSERT OR IGNORE INTO sessions VALUES (?, ?, ?, ?, ?)", (grant.label, *scope))
        bound = db.execute("SELECT principal, room, role, task FROM sessions WHERE id=?",
                           (grant.label,)).fetchone()
        if tuple(bound) != scope or db.execute(
                "SELECT 1 FROM sessions WHERE principal=? AND role<>?",
                (grant.principal, grant.role)).fetchone():
            raise Blocked("Session or principal already bound to a different authority")

    def _event(self, db, task, kind):
        db.execute("INSERT INTO events(task, kind, at) VALUES (?, ?, ?)", (task, kind, self._clock()))

    def _get(self, db, project, task):
        row = db.execute("SELECT * FROM tasks WHERE id=? AND room=?", (task, project)).fetchone()
        if row is None:
            raise Blocked("Unknown task in room")
        return row

    def _receipt(self, db, row):
        events = [dict(event) for event in db.execute(
            "SELECT kind, at FROM events WHERE task=? AND kind<>'RECEIPT_INVALID' ORDER BY seq",
            (row["id"],))]
        return {"schema_version": 3, "mode": MOCK_ONLY, "task_id": row["id"], "project_id": row["room"],
                "status": row["status"], "attempt": row["attempt"], "attempt_id": row["attempt_id"],
                "gate": json.loads(row["gate"]) if row["gate"] else None,
                "audit": json.loads(row["audit"]) if row["audit"] else None, "events": events}

    def _move(self, db, row, status, event=None):
        transition(row["status"], status)
        db.execute("UPDATE tasks SET status=?, revoke_to=NULL WHERE id=?", (status, row["id"]))
        self._event(db, row["id"], event or status)
        if status in _TERMINAL:
            receipt = self._receipt(db, self._get(db, row["room"], row["id"]))
            db.execute("UPDATE tasks SET receipt=? WHERE id=?", (canonical(receipt), row["id"]))

    def submit(self, contract, session=None):
        grant = self._authorize(session, "submit", contract.project_id, contract.task_id)
        if grant.label != contract.planner_session:
            raise Blocked("Contract planner does not match the enrolled session")
        contract.validate(self._rooms[grant.room])
        payload = canonical(asdict(contract))
        with self._transaction() as db:
            self._bind(db, grant)
            row = db.execute("SELECT contract FROM tasks WHERE id=?", (contract.task_id,)).fetchone()
            if row:
                if row["contract"] != payload:
                    raise Blocked("Task ID already used for a different contract")
                return
            db.execute("""INSERT INTO tasks(id, room, provider, worktree, contract, status)
                          VALUES (?, ?, ?, ?, ?, 'QUEUED')""",
                       (contract.task_id, grant.room, contract.provider, contract.worktree, payload))
            self._event(db, contract.task_id, "QUEUED")

    def _revoke(self, db, row, target, cause):
        attempt = db.execute("SELECT phase FROM attempts WHERE id=?", (row["attempt_id"],)).fetchone()
        if attempt["phase"] == "RESERVED":
            db.execute("UPDATE attempts SET phase='STOPPED', billing='RELEASED' WHERE id=?",
                       (row["attempt_id"],))
            self._move(db, row, target, cause)
        else:
            self._move(db, row, "QUARANTINED", cause)
            db.execute("UPDATE tasks SET revoke_to=? WHERE id=?", (target, row["id"]))
            self._event(db, row["id"], "QUARANTINED")

    def _retry_target(self, row):
        return "QUEUED" if row["attempt"] < json.loads(row["contract"])["attempts"] else "FAILED"

    def _recover(self, db):
        now = self._clock()
        for row in db.execute("SELECT * FROM tasks WHERE status='RUNNING' AND expires<=?", (now,)).fetchall():
            cause = "TIMEOUT" if row["deadline"] <= now else "LEASE_EXPIRED"
            self._revoke(db, row, self._retry_target(row), cause)

    def _budget_allows(self, db, task):
        if task.provider not in self._slots:
            return False
        charges = db.execute("""SELECT t.id, t.room, t.provider, a.reserved, a.billing, a.actual
                               FROM attempts a JOIN tasks t ON t.id=a.task""").fetchall()
        if any(row["provider"] == task.provider and row["actual"] is not None
               and row["actual"] > row["reserved"] for row in charges):
            return False
        for key, value, limit in (
            ("id", task.task_id, task.budget if task.budget is not None else task.cost * task.attempts),
            ("room", task.project_id, self._rooms[task.project_id].budget),
            ("provider", task.provider, self._budgets[task.provider]),
        ):
            used = sum((row["actual"] if row["actual"] is not None else row["reserved"])
                       for row in charges if row[key] == value and row["billing"] != "RELEASED")
            if used + task.cost > limit:
                return False
        return True

    def claim(self, session=None, lease_seconds=5):
        grant = self._authorize(session, "claim")
        if not integer(lease_seconds, maximum=3600):
            raise Blocked("Invalid lease interval")
        with self._transaction() as db:
            self._bind(db, grant)
            self._recover(db)
            active = db.execute("SELECT * FROM tasks WHERE status IN ('RUNNING', 'QUARANTINED')").fetchall()
            queued = db.execute("SELECT * FROM tasks WHERE status='QUEUED' AND room=? ORDER BY seq",
                                (grant.room,)).fetchall()
            eligible = [(row, TaskContract(**json.loads(row["contract"]))) for row in queued
                        if grant.task in (None, row["id"])]
            for row, task in sorted(eligible, key=lambda item: -item[1].priority):
                if task.sol_session != grant.label:
                    continue
                if row["attempt"] >= task.attempts:
                    self._move(db, row, "FAILED", "ATTEMPTS_EXHAUSTED")
                    continue
                if (sum(item["provider"] == task.provider for item in active) >= self._slots.get(task.provider, 0)
                        or sum(item["room"] == grant.room for item in active) >= self._rooms[grant.room].slots
                        or any(item["worktree"] == task.worktree for item in active)):
                    continue
                if not self._budget_allows(db, task):
                    self._move(db, row, "PAUSED", "BUDGET_EXCEEDED")
                    continue
                now, token, generation = self._clock(), uuid4().hex, row["attempt"] + 1
                self._move(db, row, "RUNNING", "LEASED")
                db.execute("""UPDATE tasks SET attempt=?, attempt_id=?, expires=?, deadline=? WHERE id=?""",
                           (generation, token, now + min(lease_seconds, task.timeout),
                            now + task.timeout, task.task_id))
                db.execute("""INSERT INTO attempts(id, task, generation, phase, reserved, billing)
                              VALUES (?, ?, ?, 'RESERVED', ?, 'RESERVED')""",
                           (token, task.task_id, generation, task.cost))
                return WorkOrder(grant.room, task.task_id, token, task.provider,
                                 self._operation(task.provider), generation)
        return None

    @staticmethod
    def _operation(provider):
        return "visual_findings" if provider == "gemini" else "engineering"

    def _sol_task(self, db, grant, task):
        self._bind(db, grant)
        row = self._get(db, grant.room, task)
        if json.loads(row["contract"])["sol_session"] != grant.label:
            raise Blocked("Task assigned to a different Sol session")
        return row

    def _live(self, db, grant, order):
        row = self._sol_task(db, grant, order.task_id)
        if (row["status"] != "RUNNING" or row["attempt_id"] != order.lease
                or row["attempt"] != order.generation or row["expires"] <= self._clock()
                or row["provider"] != order.provider or order.operation != self._operation(order.provider)):
            raise Blocked("Stale lease")
        return row

    def heartbeat(self, order, session=None, seconds=5):
        grant = self._authorize(session, "heartbeat", order.project_id, order.task_id)
        if not integer(seconds, maximum=3600):
            raise Blocked("Invalid heartbeat interval")
        with self._transaction() as db:
            row = self._live(db, grant, order)
            db.execute("UPDATE tasks SET expires=? WHERE id=?",
                       (max(row["expires"], min(self._clock() + seconds, row["deadline"])), row["id"]))

    def control(self, project, task, action, session=None, base=None):
        grant = self._authorize(session, "control", project, task)
        target = {"pause": "PAUSED", "resume": "QUEUED", "cancel": "CANCELLED"}.get(action)
        if target is None:
            raise Blocked("Unknown execution control")
        with self._transaction() as db:
            row = self._sol_task(db, grant, task)
            if action == "resume" and json.loads(row["contract"])["base"] != base:
                raise Blocked("Checkpoint baseline mismatch")
            if row["status"] == "RUNNING" and action in ("pause", "cancel"):
                self._revoke(db, row, target, action.upper() + "_REQUESTED")
            elif row["status"] == "QUARANTINED":
                if action != "cancel":
                    raise Blocked("Quarantined attempt requires confirmed cleanup")
                db.execute("UPDATE tasks SET revoke_to='CANCELLED' WHERE id=?", (task,))
                self._event(db, task, "CANCEL_REQUESTED")
            else:
                self._move(db, row, target)

    def _binding(self, row, output, source_diff):
        return {"digest": sha(output), "project_id": row["room"], "task_id": row["id"],
                "attempt": row["attempt"], "attempt_id": row["attempt_id"], "base_sha": MOCK_BASE_SHA,
                "diff_sha": sha(source_diff), "policy_hash": sha(canonical({
                    "contract": json.loads(row["contract"]), "room": asdict(self._rooms[row["room"]]),
                    "provider_budget": self._budgets[row["provider"]],
                }))}

    def _verify_gate(self, row, output, source_diff, gate):
        return (valid_gate(gate) and gate["manifest_version"] == MANIFEST_VERSION
                and gate["manifest_hash"] == MANIFEST_HASH
                and all(gate[key] == value for key, value in self._binding(row, output, source_diff).items())
                and gate["exit_code"] == 0 and gate["tests"] > 0 and gate["tests"] == gate["passed"])

    def _process_started(self, grant, order, stage, pid):
        with self._transaction() as db:
            self._live(db, grant, order)
            db.execute("INSERT INTO processes VALUES (?, ?, ?, ?)",
                       (order.lease, stage, pid, self._clock()))

    def _settle(self, db, row, actual):
        attempt = db.execute("SELECT phase, reserved FROM attempts WHERE id=?",
                             (row["attempt_id"],)).fetchone()
        if attempt["phase"] != "ACTIVE" or not integer(actual, 0):
            raise Blocked("Invalid trusted usage reconciliation")
        db.execute("UPDATE attempts SET phase='STOPPED', billing='SETTLED', actual=? WHERE id=?",
                   (actual, row["attempt_id"]))
        self._event(db, row["id"], "PROCESS_STOP_CONFIRMED")
        if actual > attempt["reserved"]:
            self._move(db, row, "FAILED", "BUDGET_RESERVATION_OVERRUN")
            return False
        if row["status"] == "QUARANTINED":
            self._move(db, row, row["revoke_to"])
            return False
        return True

    def _mock_usage(self, contract):
        return contract["cost"]  # Fixed fixture price; no worker billing input.

    def execute(self, order, session=None, *, timeout=5, fault=None):
        grant = self._authorize(session, "execute", order.project_id, order.task_id)
        if type(timeout) not in (int, float) or not 0 < timeout <= 3600 or fault not in (None, "timeout", "crash"):
            raise Blocked("Invalid mock execution parameters")
        with self._transaction() as db:
            row = self._live(db, grant, order)
            claimed = db.execute("""UPDATE attempts SET phase='ACTIVE', billing='UNKNOWN'
                                    WHERE id=? AND phase='RESERVED'""", (order.lease,))
            if claimed.rowcount != 1:
                raise Blocked("Attempt already dispatched")
            self._event(db, row["id"], "DISPATCH_STARTED")

        def check_live():
            with self._transaction() as db:
                self._live(db, grant, order)

        source_diff = ""  # The fixed mock workload does not apply source changes.
        try:
            result = self._provider.execute(
                order, timeout=timeout, fault=fault, check_lease=lambda _: check_live(),
                started=lambda pid: self._process_started(grant, order, "worker", pid))
            if (type(result) is not WorkResult
                    or (result.project_id, result.task_id, result.lease, result.generation)
                    != (order.project_id, order.task_id, order.lease, order.generation)
                    or type(result.output) is not str or len(result.output) > 4096):
                raise Blocked("Worker response does not match the live attempt")
            gate = asdict(verify_fixture(
                order.provider, result.output, source_diff, self._binding(row, result.output, source_diff),
                check_live=check_live, started=lambda pid: self._process_started(grant, order, "gate", pid)))
        except (subprocess.SubprocessError, Blocked, OSError) as exc:
            with self._transaction() as db:
                self._recover(db)
                current = self._get(db, grant.room, row["id"])
                failure = {"type": type(exc).__name__}
                if isinstance(exc, subprocess.CalledProcessError):
                    failure.update(exit_code=exc.returncode, stdout=exc.stdout, stderr=exc.stderr)
                db.execute("UPDATE attempts SET failure=? WHERE id=?", (canonical(failure), order.lease))
                if self._settle(db, current, self._mock_usage(json.loads(row["contract"]))):
                    cause = "TIMEOUT" if isinstance(exc, subprocess.TimeoutExpired) else "EXECUTION_FAILED"
                    self._move(db, current, self._retry_target(current), cause)
            raise
        except BaseException as exc:
            # Unconfirmed cleanup retains the slot and reservation, including across restart.
            with self._transaction() as db:
                current = self._get(db, grant.room, row["id"])
                if current["status"] == "RUNNING":
                    self._revoke(db, current, self._retry_target(current), "EXECUTION_UNCONFIRMED")
                self._event(db, row["id"], "BILLING_UNKNOWN")
                db.execute("UPDATE attempts SET failure=? WHERE id=?",
                           (canonical({"type": type(exc).__name__}), order.lease))
            raise

        with self._transaction() as db:
            self._recover(db)
            current = self._get(db, grant.room, row["id"])
            revoked = current["status"] == "QUARANTINED"
            settled = self._settle(db, current, self._mock_usage(json.loads(row["contract"])))
            if settled:
                self._live(db, grant, order)
                self._move(db, current, "VERIFYING")
                current = self._get(db, grant.room, row["id"])
                verified = self._verify_gate(current, result.output, source_diff, gate)
                encoded = canonical(gate) if valid_gate(gate) else None
                db.execute("UPDATE tasks SET output=?, source_diff=?, gate=?, gate_hash=? WHERE id=?",
                           (result.output, source_diff, encoded, sha(encoded) if encoded else None, row["id"]))
                self._move(db, current, "AWAITING_AUDIT" if verified else "FAILED",
                           None if verified else "GATE_FAILED_ROLLBACK")
        if revoked:
            raise Blocked("Stale lease")
        return settled and verified

    def finish(self, result, gate=None, session=None):
        raise Blocked("Only the broker may collect and verify mock results")

    def _evidence(self, row):
        if not all(type(row[key]) is str for key in ("output", "source_diff", "gate")):
            raise Blocked("Missing authoritative gate evidence")
        try:
            gate = json.loads(row["gate"])
            if (sha(canonical(gate)) == row["gate_hash"]
                    and self._verify_gate(row, row["output"], row["source_diff"], gate)):
                return gate, sha(canonical(gate))
        except (ValueError, TypeError, KeyError, RecursionError):
            pass
        raise Blocked("Gate evidence or snapshot mismatch")

    def evidence(self, project, task, session=None):
        grant = self._authorize(session, "audit", project, task)
        with self._transaction() as db:
            self._bind(db, grant)
            row = self._get(db, project, task)
            if row["status"] != "AWAITING_AUDIT":
                raise Blocked("Task is not awaiting audit")
            gate, digest = self._evidence(row)
            db.execute("INSERT OR REPLACE INTO audit_reads VALUES (?, ?, ?)",
                       (row["attempt_id"], grant.label, digest))
            return gate, digest

    def audit(self, project, task, decision, session=None):
        grant = self._authorize(session, "audit", project, task)
        if (type(decision) is not AuditDecision or decision.session != grant.label
                or type(decision.accepted) is not bool):
            raise Blocked("Decision must come from the enrolled auditor")
        with self._transaction() as db:
            self._bind(db, grant)
            row = self._get(db, project, task)
            if (row["status"] != "AWAITING_AUDIT" or decision.digest != self._evidence(row)[1]
                    or not db.execute("SELECT 1 FROM audit_reads WHERE attempt_id=? AND session=? AND evidence=?",
                                      (row["attempt_id"], grant.label, decision.digest)).fetchone()):
                raise Blocked("Independent audit with matching evidence required")
            db.execute("UPDATE tasks SET audit=? WHERE id=?", (canonical({
                "session": grant.label, "principal": grant.principal,
                "evidence": decision.digest, "accepted": decision.accepted,
            }), task))
            self._move(db, row, "ACCEPTED" if decision.accepted else "FAILED")
            return parse_receipt(self._get(db, project, task)["receipt"])

    def status(self, project, task, session=None):
        return self._inspect(project, task, session, include_receipt=False)

    def receipt(self, project, task, session=None):
        return self._inspect(project, task, session, include_receipt=True)

    def _inspect(self, project, task, session, *, include_receipt):
        grant = self._authorize(session, "read", project, task)
        with self._transaction() as db:
            self._bind(db, grant)
            row = self._get(db, project, task)
            status = row["status"], row["attempt"]
            if not include_receipt and row["status"] != "ACCEPTED":
                return status
            if row["receipt"] is None and row["status"] not in _TERMINAL:
                return None
            try:
                receipt = parse_receipt(row["receipt"])
                if receipt != self._receipt(db, row) or row["status"] not in _TERMINAL:
                    raise Blocked("Receipt does not match authoritative task state")
                if row["audit"]:
                    self._evidence(row)
                return receipt if include_receipt else status
            except (Blocked, ValueError, TypeError, RecursionError) as exc:
                reason = str(exc) if isinstance(exc, Blocked) else "Invalid stored evidence"
                self._event(db, task, "RECEIPT_INVALID")
                # Record a bounded diagnostic separately from immutable terminal receipt events.
                db.execute("INSERT INTO receipt_errors(task, reason, at) VALUES (?, ?, ?)",
                           (task, reason, self._clock()))
        raise Blocked(reason)
