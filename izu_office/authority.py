"""Opaque grants for trusted local mock controllers.

The bootstrap and scheduler share a Python process. Only fixed subprocesses
run as workers, with no Python object or broker transport passed to them.
"""
from dataclasses import dataclass

from imao import Blocked


_ACTIONS = {
    "planner": frozenset({"submit", "read"}),
    "sol": frozenset({"claim", "execute", "heartbeat", "control", "read"}),
    "auditor": frozenset({"audit", "read"}),
}


@dataclass(frozen=True)
class _Grant:
    principal: str
    role: str
    room: str
    label: str
    task: str | None


class MockAuthority:
    """Provision grants from the trusted bootstrap, never from worker input."""

    def __init__(self):
        self._sessions = {}
        self._labels = set()

    def enroll(self, principal, role, room, label, *, task=None):
        if (not all(type(value) is str and 0 < len(value) <= 128
                    for value in (principal, role, room, label))
                or role not in _ACTIONS or label in self._labels
                or (task is not None and (type(task) is not str or not task))):
            raise Blocked("Invalid or reused mock session enrollment")
        handle = object()
        self._sessions[handle] = _Grant(principal, role, room, label, task)
        self._labels.add(label)
        return handle

    def _authorize(self, handle, action, room=None, task=None):
        grant = self._sessions.get(handle) if type(handle) is object else None
        if (grant is None or action not in _ACTIONS[grant.role]
                or (room is not None and grant.room != room)
                or (task is not None and grant.task not in (None, task))):
            raise Blocked("Enrolled mock session with matching authority required")
        return grant
