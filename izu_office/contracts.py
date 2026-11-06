"""Versioned records and pure authorization checks."""
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import re

from imao import Blocked, valid_scope

MOCK_ONLY = "MOCK_ONLY"
REAL_EXECUTION = "REAL_EXECUTION"
NOT_VERIFIED = "NOT_VERIFIED"
BLOCKED = "BLOCKED"
MOCK_BASE_SHA = hashlib.sha256(b"izu-office synthetic baseline v1").hexdigest()
MAX_UNITS = 1_000_000_000

TRANSITIONS = {
    "QUEUED": {"RUNNING", "PAUSED", "CANCELLED", "FAILED"},
    "RUNNING": {"QUARANTINED", "QUEUED", "PAUSED", "CANCELLED", "FAILED", "VERIFYING"},
    "QUARANTINED": {"QUEUED", "PAUSED", "CANCELLED", "FAILED"},
    "PAUSED": {"QUEUED", "CANCELLED"},
    "VERIFYING": {"AWAITING_AUDIT", "FAILED"},
    "AWAITING_AUDIT": {"ACCEPTED", "FAILED", "CANCELLED"},
}


def integer(value, minimum=1, maximum=MAX_UNITS):
    return type(value) is int and minimum <= value <= maximum


def canonical(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def sha(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()

@dataclass(frozen=True)
class Room:
    project_id: str
    host: str
    repository: str
    protected: tuple
    slots: int
    budget: int


def registry(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if data["version"] != 2:
        raise Blocked("Unsupported registry version")
    rooms = {}
    for row in data["rooms"]:
        room = Room(**row)
        if (not re.fullmatch(r"[a-z][a-z0-9-]*", room.project_id)
                or room.project_id in rooms or not room.repository.startswith("synthetic:")
                or not integer(room.slots, maximum=8) or not integer(room.budget)):
            raise Blocked("Invalid mock room")
        rooms[room.project_id] = room
    return rooms


@dataclass(frozen=True)
class TaskContract:
    task_id: str
    project_id: str
    base: str
    scope: tuple
    planner_session: str
    sol_session: str
    worktree: str
    provider: str = "deepseek"
    cost: int = 1
    attempts: int = 2
    timeout: int = 30
    priority: int = 0
    mode: str = MOCK_ONLY
    budget: int | None = None

    def validate(self, room):
        if (self.project_id != room.project_id or self.mode != MOCK_ONLY
                or not all(type(value) is str and 0 < len(value) <= 128 for value in
                           (self.task_id, self.planner_session, self.sol_session, self.worktree))
                or self.base not in ("base", MOCK_BASE_SHA)
                or type(self.scope) not in (list, tuple) or not self.scope
                or self.planner_session == self.sol_session or self.provider not in {"deepseek", "gemini"}
                or not integer(self.cost) or not integer(self.attempts, maximum=8)
                or not integer(self.timeout, maximum=3600) or not integer(self.priority, -100, 100)
                or (self.budget is not None and not integer(self.budget))):
            raise Blocked("Invalid mock contract")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", self.worktree):
            raise Blocked("Worktree must be a synthetic slot ID")
        for path in self.scope:
            valid_scope(path, room.protected)


@dataclass(frozen=True)
class WorkOrder:
    project_id: str
    task_id: str
    lease: str
    provider: str
    operation: str
    generation: int = 0


@dataclass(frozen=True)
class WorkResult:
    project_id: str
    task_id: str
    lease: str
    output: str
    generation: int = 0


@dataclass(frozen=True)
class GateReport:
    digest: str
    exit_code: int
    tests: int
    passed: int
    project_id: str
    task_id: str
    attempt: int
    attempt_id: str
    base_sha: str
    diff_sha: str
    policy_hash: str
    manifest_version: str
    manifest_hash: str
    command: list
    stdout: str
    stderr: str


@dataclass(frozen=True)
class AuditDecision:
    session: str
    digest: str
    accepted: bool


def transition(current, target):
    if target not in TRANSITIONS.get(current, set()):
        raise Blocked(f"Invalid transition {current} to {target}")


def read_receipt(path):
    try:
        return parse_receipt(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeError) as exc:
        raise Blocked("Invalid receipt encoding or unreadable receipt") from exc


def _hex(value, size=64):
    return type(value) is str and bool(re.fullmatch(r"[0-9a-f]{" + str(size) + "}", value))


def _events(events):
    return type(events) is list and all(
        type(event) is dict and set(event) == {"kind", "at"}
        and type(event["kind"]) is str and bool(event["kind"])
        and type(event["at"]) in (float, int) and -1e15 < event["at"] < 1e15
        and math.isfinite(event["at"])
        for event in events
    )


def valid_gate(gate):
    return (type(gate) is dict and set(gate) == set(GateReport.__dataclass_fields__)
            and all(_hex(gate[key]) for key in ("digest", "base_sha", "diff_sha",
                                               "policy_hash", "manifest_hash"))
            and _hex(gate["attempt_id"], 32) and integer(gate["attempt"], maximum=8)
            and all(type(gate[key]) is str and gate[key] for key in
                    ("project_id", "task_id", "manifest_version"))
            and integer(gate["exit_code"], 0, 255) and integer(gate["tests"], 0, 10000)
            and integer(gate["passed"], 0, gate["tests"])
            and type(gate["command"]) is list and bool(gate["command"])
            and all(type(arg) is str for arg in gate["command"])
            and all(type(gate[key]) is str for key in ("stdout", "stderr")))


def parse_receipt(value):
    def unique(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError("Duplicate field")
        return data

    try:
        row = json.loads(value, object_pairs_hook=unique)
        if (type(row) is not dict or not integer(row.get("schema_version"), 1, 3)
                or row.get("mode") != MOCK_ONLY or not isinstance(row.get("task_id"), str)
                or not row["task_id"] or not isinstance(row.get("status"), str) or not row["status"]):
            raise ValueError
        if row["schema_version"] == 1:
            if row["status"] not in {"READY", "AUDITED", "BLOCKED", "FAILED", "COMPLETE"}:
                raise ValueError
            return row
        if (not isinstance(row.get("project_id"), str) or not row["project_id"]
                or row["status"] not in {"ACCEPTED", "FAILED", "CANCELLED"}
                or not _events(row.get("events")) or not row["events"]):
            raise ValueError
        if row["schema_version"] == 2:
            if not {"digest", "gate", "audit_session"} <= row.keys():
                raise ValueError
            gate, digest, auditor = row["gate"], row["digest"], row["audit_session"]
            if ((digest is not None and not _hex(digest))
                    or (auditor is not None and (type(auditor) is not str or not auditor))
                    or (gate is not None and (
                        type(gate) is not dict or set(gate) != {"digest", "exit_code", "tests"}
                        or not _hex(gate["digest"]) or not integer(gate["exit_code"], 0, 255)
                        or not integer(gate["tests"], 0, 10000)))
                    or (row["status"] == "ACCEPTED" and (
                        not gate or digest != gate["digest"] or gate["exit_code"] or not gate["tests"]
                        or not auditor))):
                raise ValueError
            return row
        if (set(row) != {"schema_version", "mode", "task_id", "project_id", "status",
                         "attempt", "attempt_id", "gate", "audit", "events"}
                or not integer(row["attempt"], 0, 8)
                or (not _hex(row["attempt_id"], 32) if row["attempt"] else row["attempt_id"] is not None)):
            raise ValueError
        gate, audit = row["gate"], row["audit"]
        if gate is not None and (not valid_gate(gate) or any(
                row[key] != gate[key] for key in ("project_id", "task_id", "attempt", "attempt_id"))):
            raise ValueError
        if audit is not None and (type(audit) is not dict
                or set(audit) != {"session", "principal", "evidence", "accepted"}
                or not all(type(audit[key]) is str and audit[key] for key in ("session", "principal"))
                or type(audit["accepted"]) is not bool or gate is None
                or audit["evidence"] != sha(canonical(gate))):
            raise ValueError
        if row["status"] == "ACCEPTED" and (
                not audit or not audit["accepted"] or gate["exit_code"] or not gate["tests"]
                or gate["tests"] != gate["passed"]):
            raise ValueError
        return row
    except (TypeError, ValueError, RecursionError) as exc:
        raise Blocked("Invalid receipt schema") from exc


def authorize_promotion(receipt):
    raise Blocked("Promotion is unavailable in the mock runtime")
