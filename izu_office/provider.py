"""Mock provider interface used by the local scheduler client."""
from .runner import run_mock


class MockProvider:
    def execute(self, order, timeout=5, fault=None, check_lease=None):
        return run_mock(order, timeout=timeout, fault=fault, check_lease=check_lease)
