import unittest

from imao import Blocked
from izu_office.contracts import TaskContract, authorize_promotion, registry, transition


class ContractTests(unittest.TestCase):
    def test_registry_and_contract(self):
        rooms = registry("fixtures/rooms.json")
        self.assertEqual(len(rooms), 3)
        TaskContract("one", "hoc-list", "base", ("source.py",), "plan", "sol", "fixture").validate(rooms["hoc-list"])

    def test_scope_and_promotion(self):
        room = registry("fixtures/rooms.json")["hoc-list"]
        with self.assertRaises(Blocked):
            TaskContract("one", "hoc-list", "base", ("../source.py",), "plan", "sol", "fixture").validate(room)
        with self.assertRaises(Blocked):
            authorize_promotion({"mode": "MOCK_ONLY"})

    def test_state_machine(self):
        transition("QUEUED", "RUNNING")
        with self.assertRaises(Blocked):
            transition("RUNNING", "ACCEPTED")
