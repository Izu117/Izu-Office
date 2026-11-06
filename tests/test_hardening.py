"""Phase 2.5 exploit replays and failure injection against synthetic state."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
import json
import sqlite3
from threading import Barrier, Event
import unittest
from unittest.mock import patch

from imao import Blocked
from izu_office.authority import MockAuthority
from izu_office.contracts import (
    MOCK_BASE_SHA, AuditDecision, WorkResult, authorize_promotion, canonical, read_receipt, sha,
)
from izu_office.provider import authorize_real_execution
from izu_office.runner import CleanupUnconfirmed, verify_fixture
from izu_office.scheduler import Scheduler
from test_scheduler import SchedulerFixture


class HardeningTests(SchedulerFixture, unittest.TestCase):
    def test_forged_claude_sol_gate_and_audit(self):
        task = self.submit()
        order = self.claim()
        payload = "fabricated"
        gate = {"digest": sha(payload), "exit_code": 0, "tests": 900, "stderr": "Ran 900 tests"}
        result = WorkResult(task.project_id, task.task_id, order.lease, payload, order.generation)
        decision = AuditDecision("self-appointed-audit", gate["digest"], True)
        with self.assertRaises(Blocked):
            self.scheduler.submit(replace(task, task_id="forgery"), "claude")
        with self.assertRaises(Blocked):
            self.scheduler.claim("sol")
        with self.assertRaises(Blocked):
            self.scheduler.execute(order, "sol")
        with self.assertRaises(Blocked):
            self.scheduler.finish(result, gate, self.sol["hoc-list"])
        with self.assertRaises(Blocked):
            self.scheduler.audit(task.project_id, task.task_id, decision, "claude")
        self.assertEqual(self.status(), ("RUNNING", 1))

    def test_privileged_operations_have_no_worker_endpoint(self):
        self.submit()
        order = self.claim()
        for name in ("transaction", "get", "bind_session", "save_receipt", "recover", "live"):
            self.assertFalse(hasattr(self.scheduler, name), name)
        with self.assertRaises(Blocked):
            self.scheduler.execute(order, order.lease)
        with self.assertRaises(Blocked):
            self.scheduler.execute(order, object())
        with self.assertRaises(Blocked):
            authorize_real_execution()
        with self.assertRaises(Blocked):
            authorize_promotion({"mode": "REAL_EXECUTION", "status": "ACCEPTED"})

    def test_reused_session_and_principal_across_restart(self):
        self.submit()
        with self.assertRaises(Blocked):
            self.authority.enroll("claude-audit", "auditor", "hoc-list", "hoc-list-plan")
        replacement = MockAuthority()
        alias = replacement.enroll("other-principal", "planner", "hoc-list", "hoc-list-plan")
        false_auditor = replacement.enroll("claude-plan", "auditor", "hoc-list", "new-audit")
        broker = Scheduler(self.db, self.rooms, authority=replacement)
        for grant in (alias, false_auditor, self.planner["hoc-list"], "hoc-list-plan"):
            with self.subTest(grant=grant), self.assertRaises(Blocked):
                broker.status("hoc-list", "one", grant)

    def test_three_room_cross_scope_read_claim_finish_audit(self):
        for room in self.rooms:
            self.submit(room, room)
        order = self.claim("cotk-restoration")
        victim = order.project_id
        for attacker in ("hoc-list", "ai-trainer"):
            with self.subTest(attacker=attacker):
                for action in (
                    lambda: self.scheduler.status(victim, victim, self.sol[attacker]),
                    lambda: self.scheduler.receipt(victim, victim, self.sol[attacker]),
                    lambda: self.scheduler.execute(order, self.sol[attacker]),
                    lambda: self.scheduler.heartbeat(order, self.sol[attacker]),
                    lambda: self.scheduler.control(victim, victim, "cancel", self.sol[attacker]),
                    lambda: self.scheduler.evidence(victim, victim, self.auditor[attacker]),
                    lambda: self.scheduler.audit(victim, victim, AuditDecision("fake", "bad", True),
                                                 self.auditor[attacker]),
                    lambda: self.scheduler.status(attacker, victim, self.sol[attacker]),
                ):
                    with self.assertRaises(Blocked):
                        action()
                claimed = self.claim(attacker)
                self.assertEqual((claimed.project_id, claimed.task_id), (attacker, attacker))

    def test_task_scope_and_audit_read_required(self):
        self.submit()
        scoped = self.authority.enroll("claude-audit", "auditor", "hoc-list", "scoped-audit", task="two")
        with self.assertRaises(Blocked):
            self.scheduler.status("hoc-list", "one", scoped)
        order = self.claim()
        self.assertTrue(self.scheduler.execute(order, self.sol["hoc-list"]))
        with self.scheduler._transaction() as db:
            digest = db.execute("SELECT gate_hash FROM tasks").fetchone()[0]
        decision = AuditDecision("hoc-list-audit", digest, True)
        with self.assertRaises(Blocked):
            self.scheduler.audit("hoc-list", "one", decision, self.sol["hoc-list"])
        with self.assertRaises(Blocked):
            self.scheduler.audit("hoc-list", "one", decision, self.auditor["hoc-list"])
        gate, evidence = self.scheduler.evidence("hoc-list", "one", self.auditor["hoc-list"])
        self.assertEqual(evidence, digest)
        self.assertEqual(gate["base_sha"], MOCK_BASE_SHA)
        receipt = self.scheduler.audit("hoc-list", "one", decision, self.auditor["hoc-list"])
        with self.assertRaises(Blocked):
            authorize_promotion(receipt)

    def test_mandatory_count_and_wrong_manifest_rejected(self):
        faults = ({"tests": 0, "passed": 0}, {"manifest_version": "worker-manifest"},
                  {"manifest_hash": "0" * 64}, {"base_sha": "0" * 64})
        for index, values in enumerate(faults):
            key = f"case-{index}"
            self.submit(key)
            with self.subTest(values=values), patch(
                    "izu_office.scheduler.verify_fixture",
                    side_effect=lambda *args, **kwargs: replace(verify_fixture(*args, **kwargs), **values)):
                self.assertFalse(self.scheduler.execute(self.claim(), self.sol["hoc-list"]))
            self.assertEqual(self.status(key)[0], "FAILED")
        with self.assertRaises(Blocked):
            self.submit("bad-base", base="f" * 40)

    def test_fabricated_log_or_artifact_change_after_gate_rejected(self):
        for field, value in (("output", "new artifact"), ("gate", None)):
            self.submit(field)
            self.assertTrue(self.scheduler.execute(self.claim(), self.sol["hoc-list"]))
            _, evidence = self.scheduler.evidence("hoc-list", field, self.auditor["hoc-list"])
            with self.scheduler._transaction() as db:
                if field == "gate":
                    gate = json.loads(db.execute("SELECT gate FROM tasks WHERE id='gate'").fetchone()[0])
                    gate["stderr"] = "fabricated test log with a passing count"
                    db.execute("UPDATE tasks SET gate=? WHERE id='gate'", (canonical(gate),))
                else:
                    db.execute("UPDATE tasks SET output=? WHERE id='output'", (value,))
            with self.subTest(field=field), self.assertRaises(Blocked):
                self.scheduler.audit("hoc-list", field, AuditDecision("hoc-list-audit", evidence, True),
                                     self.auditor["hoc-list"])

    def test_source_diff_changed_after_audit_and_corrupt_receipts(self):
        self.submit("one")
        original = self.complete(self.claim())
        malformed = ("{", canonical({**original, "project_id": "ai-trainer"}),
                     canonical({**original, "attempt_id": "a" * 32}),
                     canonical({**original, "status": "CANCELLED"}),
                     canonical({**original, "mode": "REAL_EXECUTION"}))
        for payload in malformed:
            with self.scheduler._transaction() as db:
                db.execute("UPDATE tasks SET receipt=?", (payload,))
            with self.assertRaises(Blocked):
                self.receipt()
        with self.scheduler._transaction() as db:
            db.execute("UPDATE tasks SET receipt=?, source_diff='injected diff'", (canonical(original),))
        with self.assertRaisesRegex(Blocked, "evidence or snapshot mismatch"):
            self.receipt()
        with self.assertRaisesRegex(Blocked, "evidence or snapshot mismatch"):
            self.status()
        with self.scheduler._transaction() as db:
            reasons = [row["reason"] for row in db.execute("SELECT reason FROM receipt_errors")]
            self.assertEqual(len(reasons), len(malformed) + 2)
            self.assertIn("Receipt does not match authoritative task state", reasons)
        forged = self.root / "legacy-forgery.json"
        forged.write_text('{"schema_version":2,"mode":"MOCK_ONLY","task_id":"forged",'
                          '"status":"ACCEPTED","events":[]}', encoding="utf-8")
        with self.assertRaises(Blocked):
            read_receipt(forged)

    def test_invalid_costs_and_fixed_precision(self):
        for index, cost in enumerate((float("nan"), float("inf"), -float("inf"), -1, 0,
                                      "1", True, None, 1.0, 0.1, 10 ** 100)):
            with self.subTest(cost=cost), self.assertRaises(Blocked):
                self.submit(f"cost-{index}", cost=cost)
        with self.scheduler._transaction() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM tasks").fetchone()[0], 0)

    def test_concurrent_provider_and_room_budget_reservation(self):
        for same_room in (False, True):
            with self.subTest(same_room=same_room):
                self.db = self.root / f"race-{same_room}.sqlite"
                self.rooms["hoc-list"] = replace(self.rooms["hoc-list"], slots=2)
                self.open_scheduler({"deepseek": 4}, {"deepseek": 30 if same_room else 20})
                first, second = "hoc-list", "hoc-list" if same_room else "ai-trainer"
                self.submit("one", first, cost=11)
                self.submit("two", second, cost=11)
                barrier = Barrier(2)

                def claim(room):
                    barrier.wait(timeout=5)
                    return self.claim(room)

                with ThreadPoolExecutor(max_workers=2) as pool:
                    orders = list(pool.map(claim, (first, second), timeout=10))
                self.assertEqual(sum(order is not None for order in orders), 1)
                with self.scheduler._transaction() as db:
                    self.assertEqual(db.execute("SELECT sum(reserved) FROM attempts").fetchone()[0], 11)

    def test_task_budget_and_overrun_reconcile(self):
        self.submit("task-cap", cost=3, budget=2)
        self.assertIsNone(self.claim())
        self.assertEqual(self.status("task-cap"), ("PAUSED", 0))
        self.submit("overrun", cost=2)
        self.submit("next", "ai-trainer")
        with patch.object(self.scheduler, "_mock_usage", return_value=3):
            self.assertFalse(self.scheduler.execute(self.claim(), self.sol["hoc-list"]))
        self.assertIsNone(self.claim("ai-trainer"))
        self.assertEqual(self.status("overrun")[0], "FAILED")
        with self.scheduler._transaction() as db:
            attempt = db.execute("SELECT reserved, actual, billing FROM attempts").fetchone()
            self.assertEqual(tuple(attempt), (2, 3, "SETTLED"))

    def test_unknown_billing_and_restart_keep_worktree_quarantined(self):
        self.submit(worktree="same")
        self.submit("two", "ai-trainer", worktree="same")
        order = self.claim()
        with patch.object(self.scheduler._provider, "execute", side_effect=CleanupUnconfirmed):
            with self.assertRaises(CleanupUnconfirmed):
                self.scheduler.execute(order, self.sol["hoc-list"])
        self.now += 60
        self.open_scheduler()
        self.assertEqual(self.status(), ("QUARANTINED", 1))
        for room in ("hoc-list", "ai-trainer"):
            self.assertIsNone(self.claim(room))
        with self.assertRaises(Blocked):
            self.control("resume", base="base")
        with self.assertRaises(Blocked):
            self.scheduler.execute(order, self.sol["hoc-list"])
        with self.scheduler._transaction() as db:
            self.assertEqual(tuple(db.execute("SELECT billing, actual FROM attempts").fetchone()),
                             ("UNKNOWN", None))

    def test_heartbeat_loss_duplicate_dispatch_and_late_completion(self):
        self.submit(worktree="same")
        self.submit("two", "ai-trainer", worktree="same")
        order = self.claim()
        started, release = Event(), Event()

        def late_result(*args, **kwargs):
            started.set()
            if not release.wait(timeout=5):
                raise RuntimeError("Test did not release delayed worker")
            return WorkResult(order.project_id, order.task_id, order.lease,
                              "fixture result", order.generation)

        with patch.object(self.scheduler._provider, "execute", side_effect=late_result):
            with ThreadPoolExecutor(max_workers=1) as pool:
                running = pool.submit(self.scheduler.execute, order, self.sol["hoc-list"])
                try:
                    self.assertTrue(started.wait(timeout=5))
                    with self.assertRaisesRegex(Blocked, "already dispatched"):
                        self.scheduler.execute(order, self.sol["hoc-list"])
                    self.now += 6
                    self.assertIsNone(self.claim("ai-trainer"))
                    self.assertEqual(self.status(), ("QUARANTINED", 1))
                    self.control("cancel")
                    self.assertIsNone(self.claim("ai-trainer"))
                finally:
                    release.set()
                with self.assertRaisesRegex(Blocked, "Stale lease"):
                    running.result(timeout=5)
        self.assertEqual(self.receipt()["status"], "CANCELLED")
        self.assertEqual(self.claim("ai-trainer").task_id, "two")

    def test_legacy_db_refused_without_modification(self):
        legacy = self.root / "legacy.sqlite"
        with closing(sqlite3.connect(legacy)) as db, db:
            db.execute("CREATE TABLE tasks (id TEXT)")
            db.execute("INSERT INTO tasks VALUES ('legacy-fixture')")
        before = legacy.read_bytes()
        with self.assertRaisesRegex(Blocked, "archive it"):
            Scheduler(legacy, self.rooms)
        self.assertEqual(legacy.read_bytes(), before)
