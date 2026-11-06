"""Transactional scheduler for local synthetic tasks."""
from contextlib import contextmanager
from dataclasses import asdict
import hashlib
import json
import sqlite3
import time
from uuid import uuid4

from imao import Blocked
from .contracts import MOCK_ONLY, TaskContract, WorkOrder, transition


class Scheduler:
    def __init__(self, path, rooms, provider_slots=None, clock=time.time):
        self.path = path
        self.rooms = rooms
        self.slots = {"deepseek": 2, "gemini": 1} if provider_slots is None else dict(provider_slots)
        if any(not 1 <= count <= 8 for count in self.slots.values()):
            raise ValueError("Provider capacity must be between 1 and 8")
        self.clock = clock
        with self.transaction() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS tasks (
                seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, room TEXT NOT NULL,
                contract TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
                lease TEXT, expires REAL, deadline REAL, digest TEXT, gate TEXT, receipt TEXT
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS events (
                seq INTEGER PRIMARY KEY, task TEXT NOT NULL, kind TEXT NOT NULL, at REAL NOT NULL
            )""")

            db.execute("""CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY, room TEXT NOT NULL, role TEXT NOT NULL
            )""")

    def bind_session(self, db, session, room, role):
        db.execute("INSERT OR IGNORE INTO sessions VALUES (?, ?, ?)", (session, room, role))
        bound = db.execute("SELECT room, role FROM sessions WHERE id=?", (session,)).fetchone()
        if tuple(bound) != (room, role):
            raise Blocked("Session already bound to another room or role")

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def event(self, db, task, kind):
        db.execute("INSERT INTO events(task, kind, at) VALUES (?, ?, ?)", (task, kind, self.clock()))

    def move(self, db, row, status, event=None):
        transition(row["status"], status)
        db.execute("UPDATE tasks SET status=?, lease=NULL, expires=NULL, deadline=NULL WHERE id=?",
                   (status, row["id"]))
        self.event(db, row["id"], event or status)
        if status in {"ACCEPTED", "FAILED", "CANCELLED"}:
            self.save_receipt(db, row["room"], row["id"])

    def save_receipt(self, db, project, task, audit_session=None):
        row = self.get(db, project, task)
        events = [dict(event) for event in db.execute(
            "SELECT kind, at FROM events WHERE task=? ORDER BY seq", (task,))]
        receipt = {"schema_version": 2, "mode": MOCK_ONLY, "task_id": task, "project_id": project,
                   "status": row["status"], "digest": row["digest"], "audit_session": audit_session,
                   "gate": json.loads(row["gate"]) if row["gate"] else None, "events": events}
        db.execute("UPDATE tasks SET receipt=? WHERE id=?", (json.dumps(receipt), task))
        return receipt

    def submit(self, contract, role):
        room = self.rooms.get(contract.project_id)
        if role != "claude" or room is None:
            raise Blocked("Claude contract and registered room required")
        contract.validate(room)
        payload = json.dumps(asdict(contract), sort_keys=True)
        with self.transaction() as db:
            row = db.execute("SELECT contract FROM tasks WHERE id=?", (contract.task_id,)).fetchone()
            if row:
                if row["contract"] != payload:
                    raise Blocked("Task ID already used for a different contract")
                return
            self.bind_session(db, contract.planner_session, contract.project_id, "planner")
            self.bind_session(db, contract.sol_session, contract.project_id, "sol")
            db.execute("INSERT INTO tasks(id, room, contract, status) VALUES (?, ?, ?, 'QUEUED')",
                       (contract.task_id, contract.project_id, payload))
            self.event(db, contract.task_id, "QUEUED")

    def get(self, db, project, task):
        row = db.execute("SELECT * FROM tasks WHERE id=? AND room=?", (task, project)).fetchone()
        if row is None:
            raise Blocked("Unknown task in room")
        return row

    def recover(self, db):
        now = self.clock()
        for row in db.execute("SELECT * FROM tasks WHERE status='RUNNING' AND expires<=?", (now,)).fetchall():
            contract = TaskContract(**json.loads(row["contract"]))
            retry = row["attempt"] < contract.attempts
            cause = "TIMEOUT" if row["deadline"] <= now else "LEASE_EXPIRED"
            self.move(db, row, "QUEUED" if retry else "FAILED", cause)

    def claim(self, role, lease_seconds=5):
        if role != "sol" or lease_seconds <= 0:
            raise Blocked("Sol and a positive lease required")
        with self.transaction() as db:
            self.recover(db)
            rows = db.execute("SELECT * FROM tasks ORDER BY seq").fetchall()
            active = [TaskContract(**json.loads(row["contract"])) for row in rows if row["status"] == "RUNNING"]
            queued = [(row, TaskContract(**json.loads(row["contract"]))) for row in rows if row["status"] == "QUEUED"]
            for row, task in sorted(queued, key=lambda item: -item[1].priority):
                room = self.rooms[task.project_id]
                if row["attempt"] >= task.attempts:
                    self.move(db, row, "FAILED", "ATTEMPTS_EXHAUSTED")
                    continue
                if (sum(t.provider == task.provider for t in active) >= self.slots.get(task.provider, 0)
                        or sum(t.project_id == task.project_id for t in active) >= room.slots
                        or any(t.worktree == task.worktree for t in active)):
                    continue
                spent = sum(json.loads(item["contract"])["cost"] * item["attempt"]
                            for item in rows if item["room"] == task.project_id)
                if spent + task.cost > room.budget:
                    self.move(db, row, "PAUSED", "BUDGET_EXCEEDED")
                    continue
                now = self.clock()
                token = uuid4().hex
                transition(row["status"], "RUNNING")
                db.execute("""UPDATE tasks SET status='RUNNING', lease=?, expires=?, deadline=?,
                    attempt=attempt+1 WHERE id=?""",
                           (token, now + min(lease_seconds, task.timeout), now + task.timeout, task.task_id))
                self.event(db, task.task_id, "LEASED")
                operation = "visual_findings" if task.provider == "gemini" else "engineering"
                return WorkOrder(task.project_id, task.task_id, token, task.provider, operation)
        return None

    def live(self, db, order):
        row = self.get(db, order.project_id, order.task_id)
        if row["status"] != "RUNNING" or row["lease"] != order.lease or row["expires"] <= self.clock():
            raise Blocked("Stale lease")
        return row

    def heartbeat(self, order, seconds=5):
        if seconds <= 0:
            raise Blocked("Positive heartbeat interval required")
        with self.transaction() as db:
            row = self.live(db, order)
            db.execute("UPDATE tasks SET expires=? WHERE id=?",
                       (min(self.clock() + seconds, row["deadline"]), row["id"]))

    def control(self, project, task, action, role, base=None):
        if role != "sol":
            raise Blocked("Sol controls execution")
        target = {"pause": "PAUSED", "resume": "QUEUED", "cancel": "CANCELLED"}[action]
        with self.transaction() as db:
            row = self.get(db, project, task)
            if action == "resume" and json.loads(row["contract"])["base"] != base:
                raise Blocked("Checkpoint baseline mismatch")
            self.move(db, row, target)

    def finish(self, result, gate, role):
        if role != "sol":
            raise Blocked("Sol submits integrated evidence")
        with self.transaction() as db:
            row = self.live(db, result)
            digest = hashlib.sha256(result.output.encode()).hexdigest()
            self.move(db, row, "VERIFYING")
            verified = db.execute("SELECT * FROM tasks WHERE id=?", (row["id"],)).fetchone()
            if gate is not None:
                db.execute("UPDATE tasks SET gate=? WHERE id=?", (json.dumps(asdict(gate)), row["id"]))
            if gate is None or gate.exit_code != 0 or gate.tests < 1 or gate.digest != digest:
                self.move(db, verified, "FAILED", "GATE_FAILED_ROLLBACK")
                return False
            db.execute("UPDATE tasks SET digest=? WHERE id=?", (digest, row["id"]))
            self.move(db, verified, "AWAITING_AUDIT")
            return True

    def audit(self, project, task, decision, role):
        if role != "claude":
            raise Blocked("Claude audit required")
        with self.transaction() as db:
            row = self.get(db, project, task)
            contract = json.loads(row["contract"])
            if (not decision.session or decision.session in {contract["planner_session"], contract["sol_session"]}
                    or not row["digest"] or row["digest"] != decision.digest):
                raise Blocked("Independent audit with matching evidence required")
            self.bind_session(db, decision.session, project, "audit")
            status = "ACCEPTED" if decision.accepted else "FAILED"
            self.move(db, row, status)
            return self.save_receipt(db, project, task, decision.session)

    def status(self, project, task):
        with self.transaction() as db:
            row = self.get(db, project, task)
            return row["status"], row["attempt"]

    def receipt(self, project, task):
        with self.transaction() as db:
            value = self.get(db, project, task)["receipt"]
            return json.loads(value) if value else None
    def assert_live(self, order):
        with self.transaction() as db:
            self.live(db, order)