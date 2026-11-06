# IMAO migration

Source: G:\AI-Workstation\Agents\Izu-MultiAgent-Orchestrator. The root had no .git marker. Git traversal was denied, so upstream history and external consumers are unverified. Imported by explicit allowlist. Python standard library only.

Original source SHA-256:
- imao.py 6FDF3767CA5072FA564B92294D14256E7CE8905AEA75B66F8B81524106A1B482
- imao.cmd 9A3B5BD9D4E9E09D081B79237D7C4198766BE5CBC501F358DB2D5C97AF19BEFA
- pilot.py DB78800E4945AA9093EA34E3D721A626500B8B14C8113053D2B12657E8676C94
- tests/test_imao.py 64A8FB14D25FA9718C1C67E9F6DF2E27997521C83AEEA89C3D9A9F5CAA1F14DA
- docs/report.schema.json FF6F8BEF18B33FB269FFC99418867070C97BBEB465FACFD9BCD77BA27FA65B23

Retained: CLI, baseline and scope guards, v1 report schema, mock workflow, pilot and compatibility tests. Adapted: root boundary and synthetic profiles. Excluded: original project mappings, receipts, cache and runtime data. The original installation stays in place pending a separate migration gate.
