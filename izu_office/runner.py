"""Run fixed synthetic child processes with bounded lifetime."""
import hashlib
import subprocess
import sys
import time

from .contracts import GateReport, WorkResult


def run_mock(order, timeout=5, fault=None, check_lease=None):
    output = "visual finding" if order.provider == "gemini" else "fixture result"
    programs = {
        None: "print(" + repr(output) + ")",
        "timeout": "import time; time.sleep(60)",
        "crash": "raise SystemExit(7)",
    }
    argv = [sys.executable, "-I", "-B", "-c", programs[fault]]
    deadline = time.monotonic() + timeout
    with subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
        try:
            while True:
                if check_lease is not None:
                    check_lease(order)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(argv, timeout)
                try:
                    stdout, stderr = child.communicate(timeout=min(0.1, remaining))
                    break
                except subprocess.TimeoutExpired:
                    continue
        finally:
            if child.poll() is None:
                child.kill()
                child.communicate()
        if child.returncode:
            raise subprocess.CalledProcessError(child.returncode, argv, stdout, stderr)
    return WorkResult(order.project_id, order.task_id, order.lease, stdout.strip())


def fixture_gate(result, expected):
    """Verify fixture output outside the mock child process."""
    digest = hashlib.sha256(result.output.encode()).hexdigest()
    return GateReport(digest, int(result.output != expected), 1)
