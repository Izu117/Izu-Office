from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Barrier
import unittest
from unittest.mock import patch

from imao import Blocked
from izu_office.authority import MockAuthority
from izu_office.contracts import AuditDecision, TaskContract, WorkResult, read_receipt, registry
from izu_office.scheduler import Scheduler


class SchedulerFixture:
    def setUp(self):
        Path("runs").mkdir(exist_ok=True)
        folder = tempfile.TemporaryDirectory(dir="runs")
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.db = self.root / "state.sqlite"
        self.rooms = registry("fixtures/rooms.json")
        self.now = 100
        self.authority = MockAuthority()
        self.planner, self.sol, self.auditor = {}, {}, {}
        for room in self.rooms:
            self.planner[room] = self.authority.enroll("claude-plan", "planner", room, f"{room}-plan")
            self.sol[room] = self.authority.enroll("codex-sol", "sol", room, f"{room}-sol")
            self.auditor[room] = self.authority.enroll("claude-audit", "auditor", room, f"{room}-audit")
        self.open_scheduler({"deepseek": 4, "gemini": 1})

    def open_scheduler(self, slots=None, budgets=None):
        self.scheduler = Scheduler(self.db, self.rooms, slots, lambda: self.now,
                                   authority=self.authority, provider_budgets=budgets)

    def submit(self, key="one", room="hoc-list", **changes):
        task = replace(TaskContract(key, room, "base", ("src.py",), f"{room}-plan",
                                    f"{room}-sol", key), **changes)
        self.scheduler.submit(task, self.planner[room])
        return task

    def claim(self, room="hoc-list"):
        return self.scheduler.claim(self.sol[room])

    def control(self, action, task="one", room="hoc-list", **kwargs):
        self.scheduler.control(room, task, action, self.sol[room], **kwargs)

    def status(self, task="one", room="hoc-list"):
        return self.scheduler.status(room, task, self.sol[room])

    def receipt(self, task="one", room="hoc-list"):
        return self.scheduler.receipt(room, task, self.sol[room])

    def complete(self, order):
        self.assertTrue(self.scheduler.execute(order, self.sol[order.project_id]))
        auditor = self.auditor[order.project_id]
        gate, digest = self.scheduler.evidence(order.project_id, order.task_id, auditor)
        self.assertEqual(gate["exit_code"], 0)
        return self.scheduler.audit(order.project_id, order.task_id,
                                    AuditDecision(f"{order.project_id}-audit", digest, True), auditor)


class SchedulerTests(SchedulerFixture, unittest.TestCase):
    def test_success_and_atomic_receipt(self):
        self.submit()
        receipt = self.complete(self.claim())
        self.assertEqual(receipt, self.receipt())
        self.assertEqual(receipt["status"], "ACCEPTED")
        self.assertEqual(receipt["gate"]["tests"], 1)
        self.assertIn("Ran 1 test", receipt["gate"]["stderr"])
        self.assertEqual(receipt["attempt_id"], receipt["gate"]["attempt_id"])

    def test_process_timeout_and_deadline(self):
        self.submit(timeout=1, attempts=1)
        order = self.claim()
        with self.assertRaises(subprocess.TimeoutExpired):
            self.scheduler.execute(order, self.sol["hoc-list"], timeout=0.1, fault="timeout")
        self.now += 1
        self.assertIsNone(self.claim())
        self.assertEqual(self.receipt()["events"][-1]["kind"], "TIMEOUT")

    def test_worker_crash_scheduler_restart_and_stale_lease(self):
        self.submit()
        order = self.claim()
        with self.assertRaises(subprocess.CalledProcessError) as caught:
            self.scheduler.execute(order, self.sol["hoc-list"], fault="crash")
        self.assertEqual(caught.exception.returncode, 7)
        self.now += 6
        self.open_scheduler()
        replacement = self.claim()
        self.assertNotEqual(replacement.lease, order.lease)
        with self.assertRaises(Blocked):
            self.scheduler.heartbeat(order, self.sol["hoc-list"])
        self.assertEqual(self.complete(replacement)["status"], "ACCEPTED")
        self.assertEqual(self.status(), ("ACCEPTED", 2))

    def test_pause_resume_checkpoint_and_cancel(self):
        self.submit()
        order = self.claim()
        self.control("pause")
        self.assertIsNone(self.claim())
        with self.assertRaises(Blocked):
            self.control("resume", base="stale")
        self.control("resume", base="base")
        replacement = self.claim()
        self.control("cancel")
        for lease in (order, replacement):
            with self.assertRaises(Blocked):
                self.scheduler.heartbeat(lease, self.sol["hoc-list"])
        self.assertEqual(self.receipt()["status"], "CANCELLED")

    def test_duplicate_and_budget(self):
        task = self.submit(cost=20)
        self.scheduler.submit(task, self.planner["hoc-list"])
        with self.assertRaises(Blocked):
            self.scheduler.submit(replace(task, cost=1), self.planner["hoc-list"])
        self.complete(self.claim())
        self.submit("two")
        self.assertIsNone(self.claim())
        self.assertEqual(self.status("two"), ("PAUSED", 0))

    def test_heartbeat_respects_hard_timeout(self):
        self.submit(timeout=10, attempts=1)
        order = self.claim()
        self.now += 4
        self.scheduler.heartbeat(order, self.sol["hoc-list"], 30)
        self.now += 6
        with self.assertRaises(Blocked):
            self.scheduler.heartbeat(order, self.sol["hoc-list"])

    def test_race_and_single_writer(self):
        self.submit(worktree="same")
        self.submit("two", "cotk-restoration", worktree="same")
        barrier = Barrier(2)

        def claim(room):
            barrier.wait(timeout=5)
            return self.claim(room)

        with ThreadPoolExecutor(max_workers=2) as pool:
            orders = list(pool.map(claim, ("hoc-list", "cotk-restoration"), timeout=10))
        self.assertEqual(sum(order is not None for order in orders), 1)

    def test_three_rooms_concurrently(self):
        for room in self.rooms:
            self.submit(room, room)
        barrier = Barrier(3)

        def run(room):
            order = self.claim(room)
            barrier.wait(timeout=5)
            return self.complete(order)

        with ThreadPoolExecutor(max_workers=3) as pool:
            receipts = list(pool.map(run, self.rooms, timeout=15))
        self.assertEqual({item["project_id"] for item in receipts}, set(self.rooms))
        self.assertTrue(all(item["status"] == "ACCEPTED" for item in receipts))

    def test_provider_and_project_capacity(self):
        self.open_scheduler({"deepseek": 1, "gemini": 1})
        self.submit()
        self.submit("two", "cotk-restoration")
        self.submit("visual", provider="gemini")
        first = self.claim()
        self.assertIsNone(self.claim())
        self.assertIsNone(self.claim("cotk-restoration"))
        self.complete(first)
        self.assertEqual(self.claim("cotk-restoration").task_id, "two")
        self.assertEqual(self.claim().operation, "visual_findings")

    def test_room_scope_and_roles(self):
        self.submit()
        with self.assertRaises(Blocked):
            self.scheduler.status("ai-trainer", "one", self.sol["hoc-list"])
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
        order = self.claim()
        result = WorkResult(order.project_id, order.task_id, order.lease, "forged PASS", order.generation)
        with self.assertRaises(Blocked):
            self.scheduler.finish(result, None, self.sol["hoc-list"])
        with patch.object(self.scheduler._provider, "execute", return_value=result):
            self.assertFalse(self.scheduler.execute(order, self.sol["hoc-list"]))
        self.assertEqual(sentinel.read_text(encoding="utf-8"), "original")
        self.assertEqual(self.receipt()["events"][-1]["kind"], "GATE_FAILED_ROLLBACK")

    def test_audit_independence_and_transaction_rollback(self):
        task = self.submit()
        self.assertTrue(self.scheduler.execute(self.claim(), self.sol["hoc-list"]))
        auditor = self.auditor[task.project_id]
        _, digest = self.scheduler.evidence(task.project_id, task.task_id, auditor)
        with self.assertRaises(Blocked):
            self.scheduler.audit(task.project_id, task.task_id,
                                 AuditDecision(task.planner_session, digest, True), auditor)
        with self.assertRaises(RuntimeError), self.scheduler._transaction() as db:
            db.execute("UPDATE tasks SET status='FAILED'")
            raise RuntimeError("injected")
        self.assertEqual(self.status()[0], "AWAITING_AUDIT")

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
        order = self.claim()
        record = self.scheduler._process_started

        def cancel_before_fixture_release(*args):
            record(*args)
            self.control("cancel")
            self.assertEqual(self.status()[0], "QUARANTINED")
            self.assertIsNone(self.claim())

        with patch.object(self.scheduler, "_process_started", side_effect=cancel_before_fixture_release):
            with self.assertRaisesRegex(Blocked, "Stale lease"):
                self.scheduler.execute(order, self.sol["hoc-list"], fault="timeout")
        self.assertEqual(self.status()[0], "CANCELLED")
        self.assertIn("PROCESS_STOP_CONFIRMED", [e["kind"] for e in self.receipt()["events"]])
