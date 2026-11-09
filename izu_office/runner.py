"""Process runner and independently executed synthetic verification manifest."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from .contracts import GateReport, WorkResult
from .windows_job import WindowsJob


class CleanupUnconfirmed(RuntimeError):
    pass


_START = "import sys\nif sys.stdin.buffer.read(1) != b'1': raise SystemExit(125)\n"
_EXPECTED = {"deepseek": "fixture result", "gemini": "visual finding"}
_MANIFEST = """
import json
import unittest

data = json.load(sys.stdin)

class ApprovedFixture(unittest.TestCase):
    def test_artifact_and_empty_diff(self):
        self.assertEqual(data["output"], data["expected"])
        self.assertEqual(data["diff"], "")

suite = unittest.defaultTestLoader.loadTestsFromTestCase(ApprovedFixture)
result = unittest.TextTestRunner(verbosity=2).run(suite)
print(json.dumps({"tests": result.testsRun,
                  "passed": result.testsRun - len(result.skipped) - len(result.failures)
                            - len(result.errors) - len(result.expectedFailures)
                            - len(result.unexpectedSuccesses)}))
raise SystemExit(not result.wasSuccessful())
"""
MANIFEST_VERSION = "synthetic-unittest-v1"
MANIFEST_HASH = hashlib.sha256(_MANIFEST.encode()).hexdigest()


def _run(program, *, timeout, payload=b"", check_live=lambda: None, started=lambda pid: None):
    argv = [sys.executable, "-I", "-S", "-B", "-c", _START + program]
    env = {key: os.environ[key] for key in ("SystemRoot",) if key in os.environ}
    deadline = time.monotonic() + timeout
    job = WindowsJob() if sys.platform == "win32" else None
    child = None
    assigned = False
    try:
        child = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, env=env, cwd=Path(sys.executable).parent,
                                 close_fds=True, creationflags=subprocess.CREATE_NO_WINDOW if job else 0)
        if job:
            job.assign(child)
            assigned = True
        started(child.pid)
        check_live()
        child.stdin.write(b"1" + payload)
        child.stdin.close()
        child.stdin = None
        while True:
            check_live()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise subprocess.TimeoutExpired(argv, timeout)
            try:
                stdout, stderr = child.communicate(timeout=min(0.1, remaining))
                return argv, child.returncode, stdout.decode("utf-8"), stderr.decode("utf-8")
            except subprocess.TimeoutExpired:
                continue
    finally:
        try:
            if child is not None:
                if assigned:
                    job.stop()
                elif child.poll() is None:
                    child.kill()
                child.wait(timeout=3)
                for stream in (child.stdin, child.stdout, child.stderr):
                    if stream is not None:
                        stream.close()
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise CleanupUnconfirmed("Process-tree termination could not be confirmed") from exc
        finally:
            if job:
                try:
                    job.close()
                except OSError as exc:
                    raise CleanupUnconfirmed("Process-tree handle could not be closed") from exc


def run_mock(order, timeout=5, fault=None, check_lease=None, started=lambda pid: None):
    output = _EXPECTED[order.provider]
    programs = {
        None: "print(" + repr(output) + ")",
        "timeout": "import time; time.sleep(60)",
        "crash": "raise SystemExit(7)",
    }
    argv, code, stdout, stderr = _run(
        programs[fault], timeout=timeout, started=started,
        check_live=lambda: check_lease(order) if check_lease else None,
    )
    if code:
        raise subprocess.CalledProcessError(code, argv, stdout, stderr)
    return WorkResult(order.project_id, order.task_id, order.lease, stdout.strip(), order.generation)


def verify_fixture(provider, output, source_diff, binding, *, check_live, started):
    payload = json.dumps({"output": output, "diff": source_diff,
                          "expected": _EXPECTED[provider]}).encode()
    argv, code, stdout, stderr = _run(_MANIFEST, timeout=5, payload=payload,
                                    check_live=check_live, started=started)
    try:
        result = json.loads(stdout)
        count = result["tests"]
        passed = result["passed"]
        if type(count) is not int or type(passed) is not int or not 0 <= passed <= count:
            raise ValueError
    except (ValueError, KeyError, TypeError):
        count = passed = 0
    return GateReport(**binding, manifest_version=MANIFEST_VERSION, manifest_hash=MANIFEST_HASH,
                      command=argv, exit_code=code, tests=count, passed=passed,
                      stdout=stdout, stderr=stderr)
