"""Mock provider interface used by the local scheduler client."""
from imao import Blocked

from .runner import run_mock


class MockProvider:
    def execute(self, order, timeout=5, fault=None, check_lease=None, started=None):
        kwargs = {"started": started} if started is not None else {}
        return run_mock(order, timeout=timeout, fault=fault, check_lease=check_lease, **kwargs)


def authorize_real_execution():
    raise Blocked("Real provider execution requires independently verified OS isolation and authorization")
