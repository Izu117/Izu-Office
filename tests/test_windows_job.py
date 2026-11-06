"""Windows integration checks using only synthetic process trees."""
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

from imao import Blocked
from izu_office.runner import _run
from test_scheduler import SchedulerFixture


def _tree(folder):
    marker = ("from pathlib import Path; import os, time; "
              "Path({path}).write_text(str(os.getpid())); ")
    wait = "time.sleep(60)"
    grandchild = marker.format(path=repr(str(folder / "grandchild"))) + wait
    launch = "subprocess.Popen([sys.executable, '-I', '-S', '-B', '-c', {program}]); "
    child = ("import subprocess, sys; " + marker.format(path=repr(str(folder / "child")))
             + launch.format(program=repr(grandchild)) + wait)
    return ("import subprocess, sys; " + marker.format(path=repr(str(folder / "worker")))
            + launch.format(program=repr(child)) + wait)


@unittest.skipUnless(sys.platform == "win32", "requires Windows Job Objects")
class WindowsJobTests(SchedulerFixture, unittest.TestCase):
    def _watch_tree(self):
        pids = []
        for name in ("worker", "child", "grandchild"):
            try:
                pids.append(int((self.root / name).read_text()))
            except (FileNotFoundError, ValueError):
                return None
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        open_process = kernel.OpenProcess
        open_process.argtypes = wintypes.DWORD, wintypes.BOOL, wintypes.DWORD
        open_process.restype = wintypes.HANDLE
        close = kernel.CloseHandle
        close.argtypes = (wintypes.HANDLE,)
        close.restype = wintypes.BOOL
        wait = kernel.WaitForSingleObject
        wait.argtypes = wintypes.HANDLE, wintypes.DWORD
        wait.restype = wintypes.DWORD
        handles = []
        for pid in pids:
            handle = open_process(0x00100000, False, pid)  # SYNCHRONIZE
            self.assertTrue(handle, f"Expected live PID {pid}")
            self.addCleanup(close, handle)
            self.assertEqual(wait(handle, 0), 258, f"PID {pid} unexpectedly stopped before the test")
            handles.append(handle)
        return lambda: [wait(handle, 5000) for handle in handles]

    def test_timeout_reaps_child_and_grandchild(self):
        wait_for_exit = None

        def observe():
            nonlocal wait_for_exit
            if wait_for_exit is None:
                wait_for_exit = self._watch_tree()

        with self.assertRaises(subprocess.TimeoutExpired):
            _run(_tree(self.root.resolve()), timeout=2, check_live=observe)
        self.assertIsNotNone(wait_for_exit)
        self.assertEqual(wait_for_exit(), [0, 0, 0])

    def test_killed_broker_closes_job_and_restart_holds_unknown_attempt(self):
        self.submit(worktree="same")
        self.submit("two", "ai-trainer", worktree="same")
        code = """
from izu_office.authority import MockAuthority
from izu_office.contracts import registry
from izu_office.runner import _run
from izu_office.scheduler import Scheduler
from unittest.mock import patch
import sys

authority = MockAuthority()
session = authority.enroll("codex-sol", "sol", "hoc-list", "hoc-list-sol")
broker = Scheduler(sys.argv[1], registry("fixtures/rooms.json"), clock=lambda: 100,
                   authority=authority)

def fixture(order, *, timeout, fault, check_lease, started):
    _run(sys.argv[2], timeout=30, started=started, check_live=lambda: check_lease(order))

with patch.object(broker._provider, "execute", side_effect=fixture):
    broker.execute(broker.claim(session), session)
"""
        argv = [sys.executable, "-B", "-c", code, str(self.db.resolve()), _tree(self.root.resolve())]
        with subprocess.Popen(argv, cwd=Path.cwd()) as controller:
            try:
                deadline = time.monotonic() + 10
                wait_for_exit = None
                while wait_for_exit is None and time.monotonic() < deadline:
                    self.assertIsNone(controller.poll())
                    wait_for_exit = self._watch_tree()
                    time.sleep(0.02)
                self.assertIsNotNone(wait_for_exit)
            finally:
                controller.kill()
                controller.wait(timeout=5)
        self.assertEqual(wait_for_exit(), [0, 0, 0])
        self.now += 6
        self.open_scheduler()
        self.assertIsNone(self.claim("ai-trainer"))
        self.assertIsNone(self.claim())
        self.assertEqual(self.status(), ("QUARANTINED", 1))
        with self.scheduler._transaction() as db:
            self.assertEqual(tuple(db.execute("SELECT billing, actual FROM attempts").fetchone()),
                             ("UNKNOWN", None))
            self.assertEqual(db.execute("SELECT stage FROM processes").fetchone()[0], "worker")

    def test_fake_environment_secret_and_repo_working_directory_not_inherited(self):
        program = "import os; print(os.environ.get('IZU_FAKE_SECRET')); print(os.getcwd())"
        with patch.dict(os.environ, {"IZU_FAKE_SECRET": "synthetic-secret"}):
            _, code, stdout, stderr = _run(program, timeout=5)
        self.assertEqual((code, stderr), (0, ""))
        self.assertEqual(stdout.splitlines(), ["None", str(Path(sys.executable).parent)])
