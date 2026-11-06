"""Versioned records and pure authorization checks."""
from dataclasses import dataclass
import json
from pathlib import Path
import re

from imao import Blocked, valid_scope

MOCK_ONLY = "MOCK_ONLY"
REAL_EXECUTION = "REAL_EXECUTION"
NOT_VERIFIED = "NOT_VERIFIED"
BLOCKED = "BLOCKED"

TRANSITIONS = {
    "QUEUED": {"RUNNING", "PAUSED", "CANCELLED", "FAILED"},
    "RUNNING": {"QUEUED", "PAUSED", "CANCELLED", "FAILED", "VERIFYING"},
    "PAUSED": {"QUEUED", "CANCELLED"},
    "VERIFYING": {"AWAITING_AUDIT", "FAILED"},
    "AWAITING_AUDIT": {"ACCEPTED", "FAILED", "CANCELLED"},
}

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
                or not 1 <= room.slots <= 8 or room.budget < 1):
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

    def validate(self, room):
        if (self.project_id != room.project_id or self.mode != MOCK_ONLY
                or not all((self.task_id, self.base, self.scope, self.planner_session,
                            self.sol_session, self.worktree))
                or self.planner_session == self.sol_session or self.provider not in {"deepseek", "gemini"}
                or min(self.cost, self.attempts, self.timeout) < 1):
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


@dataclass(frozen=True)
class WorkResult:
    project_id: str
    task_id: str
    lease: str
    output: str


@dataclass(frozen=True)
class GateReport:
    digest: str
    exit_code: int
    tests: int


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
        row = json.loads(Path(path).read_text(encoding="utf-8"))
        if not isinstance(row, dict) or row.get("schema_version") not in (1, 2):
            raise ValueError
        if not row.get("task_id") or not row.get("status") or row.get("mode") != MOCK_ONLY:
            raise ValueError
        if row["schema_version"] == 2 and not isinstance(row.get("events"), list):
            raise ValueError
        return row
    except (OSError, ValueError) as exc:
        raise Blocked("Invalid receipt") from exc


def authorize_promotion(receipt):
    raise Blocked("Promotion is unavailable in the mock runtime")
