from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from threading import Barrier
import unittest

from imao import Blocked
from izu_office.contracts import AuditDecision, TaskContract, read_receipt, registry
from izu_office.provider import MockProvider
from izu_office.runner import fixture_gate
from izu_office.scheduler import Scheduler


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        Path("runs").mkdir(exist_ok=True)
        folder = tempfile.TemporaryDirectory(dir="runs")
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.db = self.root / "state.sqlite"
        self.rooms = registry("fixtures/rooms.json")
        self.now = 100
        self.scheduler = Scheduler(self.db, self.rooms, {"deepseek": 4, "gemini": 1}, lambda: self.now)
        self.provider = MockProvider()

    def submit(self, key="one", room="hoc-list", **changes):
        task = replace(TaskContract(key, room, "base", ("src.py",), f"{room}-plan",
                                    f"{room}-sol", key), **changes)
        self.scheduler.submit(task, "claude")
        return task

    def complete(self, order):
        result = self.provider.execute(order)
        gate = fixture_gate(result, "fixture result")
        self.assertEqual(gate.exit_code, 0)
        self.assertTrue(self.scheduler.finish(result, gate, "sol"))
        return self.scheduler.audit(order.project_id, order.task_id,
                                    AuditDecision(f"{order.project_id}-audit", gate.digest, True), "claude")

    def test_success_and_atomic_receipt(self):
        self.submit()
        receipt = self.complete(self.scheduler.claim("sol"))
        self.assertEqual(receipt, self.scheduler.receipt("hoc-list", "one"))
        self.assertEqual(receipt["status"], "ACCEPTED")
        self.assertEqual(receipt["gate"]["tests"], 1)

    def test_process_timeout_and_deadline(self):
        self.submit(timeout=1, attempts=1)
        order = self.scheduler.claim("sol")
        with self.assertRaises(subprocess.TimeoutExpired):
            self.provider.execute(order, timeout=0.1, fault="timeout")
        self.now += 1
        self.assertIsNone(self.scheduler.claim("sol"))
        self.assertEqual(self.scheduler.receipt("hoc-list", "one")["events"][-1]["kind"], "TIMEOUT")

    def test_worker_crash_scheduler_restart_and_stale_lease(self):
        self.submit()
        order = self.scheduler.claim("sol")
        with self.assertRaises(subprocess.CalledProcessError) as caught:
            self.provider.execute(order, fault="crash")
        self.assertEqual(caught.exception.returncode, 7)
        self.now += 6
        self.scheduler = Scheduler(self.db, self.rooms, clock=lambda: self.now)
        replacement = self.scheduler.claim("sol")
        self.assertNotEqual(replacement.lease, order.lease)
        with self.assertRaises(Blocked):
            self.scheduler.heartbeat(order)
        self.assertEqual(self.complete(replacement)["status"], "ACCEPTED")
        self.assertEqual(self.scheduler.status("hoc-list", "one"), ("ACCEPTED", 2))

    def test_pause_resume_checkpoint_and_cancel(self):
        self.submit()
        order = self.scheduler.claim("sol")
        self.scheduler.control("hoc-list", "one", "pause", "sol")
        self.assertIsNone(self.scheduler.claim("sol"))
        with self.assertRaises(Blocked):
            self.scheduler.control("hoc-list", "one", "resume", "sol", base="stale")
        self.scheduler.control("hoc-list", "one", "resume", "sol", base="base")
        replacement = self.scheduler.claim("sol")
        self.scheduler.control("hoc-list", "one", "cancel", "sol")
        for lease in (order, replacement):
            with self.assertRaises(Blocked):
                self.scheduler.heartbeat(lease)
        self.assertEqual(self.scheduler.receipt("hoc-list", "one")["status"], "CANCELLED")

    def test_duplicate_and_budget(self):
        task = self.submit(cost=20)
        self.scheduler.submit(task, "claude")
        with self.assertRaises(Blocked):
            self.scheduler.submit(replace(task, cost=1), "claude")
        self.complete(self.scheduler.claim("sol"))
        self.submit("two")
        self.assertIsNone(self.scheduler.claim("sol"))
        self.assertEqual(self.scheduler.status("hoc-list", "two"), ("PAUSED", 0))

    def test_heartbeat_respects_hard_timeout(self):
        self.submit(timeout=10, attempts=1)
        order = self.scheduler.claim("sol")
        self.now += 4
        self.scheduler.heartbeat(order, 30)
        self.now += 6
        with self.assertRaises(Blocked):
            self.scheduler.heartbeat(order)

    def test_race_and_single_writer(self):
        self.submit(worktree="same")
        self.submit("two", "cotk-restoration", worktree="same")
        barrier = Barrier(2)

        def claim():
            barrier.wait(timeout=5)
            return self.scheduler.claim("sol")

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(claim) for _ in range(2)]
            orders = [future.result(timeout=10) for future in futures]
        self.assertEqual(sum(order is not None for order in orders), 1)

    def test_three_rooms_concurrently(self):
        for room in self.rooms:
            self.submit(room, room)
        barrier = Barrier(3)

        def run():
            order = self.scheduler.claim("sol")
            barrier.wait(timeout=5)
            return self.complete(order)

        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [pool.submit(run) for _ in range(3)]
            receipts = [future.result(timeout=15) for future in futures]
        self.assertEqual({item["project_id"] for item in receipts}, set(self.rooms))
        self.assertTrue(all(item["status"] == "ACCEPTED" for item in receipts))

    def test_provider_and_project_capacity(self):
        self.scheduler.slots["deepseek"] = 1
        self.submit()
        self.submit("two", "cotk-restoration")
        self.submit("visual", provider="gemini")
        first = self.scheduler.claim("sol")
        self.assertIsNone(self.scheduler.claim("sol"))
        self.complete(first)
        self.assertEqual(self.scheduler.claim("sol").task_id, "two")
        self.assertEqual(self.scheduler.claim("sol").operation, "visual_findings")

    def test_room_scope_and_roles(self):
        self.submit()
        with self.assertRaises(Blocked):
            self.scheduler.status("ai-trainer", "one")
        with self.assertRaises(Blocked):
            self.scheduler.claim("claude")
        with self.assertRaises(Blocked):
            self.submit("escape", scope=("../outside.txt",))
        with self.assertRaises(Blocked):
            self.submit("protected", scope=("production/data.txt",))

    def test_missing_evidence_and_rollback(self):
        sentinel = self.root / "source.txt"
        sentinel.write_text("original", encoding="utf-8")
        self.submit()
        order = self.scheduler.claim("sol")
        self.assertFalse(self.scheduler.finish(self.provider.execute(order), None, "sol"))
        self.assertEqual(sentinel.read_text(encoding="utf-8"), "original")
        self.assertEqual(self.scheduler.receipt("hoc-list", "one")["events"][-1]["kind"],
                         "GATE_FAILED_ROLLBACK")

    def test_audit_independence_and_transaction_rollback(self):
        task = self.submit()
        result = self.provider.execute(self.scheduler.claim("sol"))
        gate = fixture_gate(result, "fixture result")
        self.scheduler.finish(result, gate, "sol")
        with self.assertRaises(Blocked):
            self.scheduler.audit(task.project_id, task.task_id,
                                 AuditDecision(task.planner_session, gate.digest, True), "claude")
        with self.assertRaises(RuntimeError), self.scheduler.transaction() as db:
            db.execute("UPDATE tasks SET status='FAILED'")
            raise RuntimeError("injected")
        self.assertEqual(self.scheduler.status(task.project_id, task.task_id)[0], "AWAITING_AUDIT")

    def test_corrupt_receipt_and_v1_compatibility(self):
        file = self.root / "receipt.json"
        file.write_text("{", encoding="utf-8")
        with self.assertRaises(Blocked):
            read_receipt(file)
        v1 = {"schema_version": 1, "task_id": "sample", "status": "COMPLETE", "mode": "MOCK_ONLY"}
        file.write_text(json.dumps(v1), encoding="utf-8")
        self.assertEqual(read_receipt(file), v1)

    def test_session_isolation_across_rooms(self):
        first = self.submit()
        with self.assertRaises(Blocked):
            self.submit("second", "ai-trainer", planner_session=first.planner_session)

    def test_active_cancel_reaches_runner_cleanup(self):
        self.submit()
        order = self.scheduler.claim("sol")
        calls = []

        def cancel_after_poll(lease):
            calls.append(lease)
            if len(calls) == 2:
                self.scheduler.control("hoc-list", "one", "cancel", "sol")
            self.scheduler.assert_live(lease)

        with self.assertRaisesRegex(Blocked, "Stale lease"):
            self.provider.execute(order, fault="timeout", check_lease=cancel_after_poll)
        self.assertEqual(self.scheduler.status("hoc-list", "one")[0], "CANCELLED")