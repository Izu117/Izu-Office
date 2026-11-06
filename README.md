# Izu Office

Local Python orchestration core for isolated project rooms. Phase 2 uses synthetic workloads and mock providers.

The intended private GitHub repository is `Izu117/izu-office`.

## Local verification

Use Python 3.12 and Git. There are no third-party Python dependencies.

- List v2 rooms with `python -B -m izu_office rooms`.
- Run the tests with `python -B -m unittest discover -s tests -v`.
- Run historical IMAO scenarios with `python -B pilot.py`. This writes only mock receipts under local `runs/`.

The SQLite scheduler is exposed as a Python API. The three-room integration test
runs three mock children after acquiring three independent leases and checks
their terminal receipts. See [architecture](docs/architecture.md),
[security](docs/security.md) and [provenance](docs/migration/imao.md).
