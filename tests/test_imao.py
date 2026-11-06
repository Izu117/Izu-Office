import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import imao


class FrameworkTests(unittest.TestCase):
    def setUp(self):
        (imao.HOME_DIR / "runs").mkdir(exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(prefix="test-", dir=imao.HOME_DIR / "runs")
        self.addCleanup(self.tmp.cleanup)
        self.workspace = Path(self.tmp.name)
        self.root = self.workspace / "Hốc List có khoảng trắng"
        self.root.mkdir()
        self.profile = {"candidates": [str(self.root)], "selected": 0,
                        "paths": ["code.py"], "protected": ["assets"],
                        "boundaries": ["mock only"], "checks": ["static only"]}
        self.base = {"kind": "GIT", "head": "a" * 40, "status": "CLEAN"}
        self.plan = {"task_id": "demo", "project": "lora", "initial_git": self.base,
                     "scope": ["code.py"]}
        self.writer = imao.MockProvider("fixture-writer", "session1")
        self.reader = imao.MockProvider("fixture-review", "session2")
        self.verifier = imao.MockProvider("fixture-verify", "session3")

    def run_mock(self, **options):
        arguments = dict(plan=self.plan, baseline=self.base, implementer=self.writer,
                         reviewer=self.reader, verifier=self.verifier, implement=True,
                         promote=True, protected=("assets",))
        arguments.update(options)
        return imao.mock_workflow(**arguments)

    def audit(self):
        return imao.audit("lora", self.profile, self.workspace)

    def test_missing_project_path(self):
        self.profile["candidates"] = [str(self.workspace / "missing")]
        self.assertIn("missing", self.audit()["candidates"][0]["reason"])

    def test_outside_workspace(self):
        self.profile["candidates"] = [str(self.workspace.parent)]
        self.assertIn("outside", self.audit()["candidates"][0]["reason"])

    def test_dirty_git_fixture(self):
        git = shutil.which("git.exe" if os.name == "nt" else "git")
        self.assertIsNotNone(git, "git required for fixture")
        env = {key: val for key, val in os.environ.items()
               if not key.upper().startswith(("GIT_", "GH_"))}
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        for args in (("init", "--template="), ("-c", "user.name=Fixture", "-c",
                                               "user.email=fixture@example.invalid", "-c",
                                               "commit.gpgSign=false", "commit", "--allow-empty",
                                               "-m", "fixture")):
            subprocess.run([git, *args], cwd=self.root, env=env, check=True, capture_output=True)
        (self.root / "code.py").write_text("fixture", encoding="utf-8")
        baseline = self.audit()["candidates"][0]["baseline"]
        self.assertEqual(baseline["status"], "DIRTY")
        self.assertNotIn("code.py", json.dumps(baseline))

    def test_non_git_lora(self):
        self.assertEqual(self.audit()["candidates"][0]["baseline"]["kind"], "NON_GIT")

    def test_instruction_and_protected_scope(self):
        for path in ["AGENTS.md", "src/claude.md", ".claude/rules.txt", "assets/test.png"]:
            with self.subTest(path=path), self.assertRaises(imao.Blocked):
                imao.valid_scope(path, self.profile["protected"])

    def test_secret_file_exclusion(self):
        (self.root / ".env").write_text("SECRET_FIXTURE_SENTINEL", encoding="utf-8")
        report = json.dumps(self.audit())
        self.assertNotIn("SECRET_FIXTURE_SENTINEL", report)
        self.assertNotIn(".env", report)
        for name in (".env", "a/.ENV.local", "key.pem", "a/secret.txt", "file:stream"):
            with self.subTest(name=name), self.assertRaises(imao.Blocked):
                imao.valid_scope(name)

    def test_stale_baseline(self):
        self.assertEqual(self.run_mock(baseline=dict(self.base, head="b" * 40))["status"], "BLOCKED")

    def test_concurrent_writer_rejection(self):
        state = self.workspace / "state"
        with imao.project_lock(state, "lora"):
            with self.assertRaises(imao.Blocked), imao.project_lock(state, "lora"):
                self.fail("two locks acquired")

    def test_reviewer_missing_failed_or_same_model(self):
        for provider in (None, imao.MockProvider("fixture-writer", "other"),
                         imao.MockProvider("another", "session1")):
            self.assertEqual(self.run_mock(reviewer=provider)["status"], "BLOCKED")
        failed = self.run_mock(reviewer=imao.MockProvider("another", "other", ["FAIL"]))
        self.assertEqual(failed["status"], "FAILED")

    def test_blocked_verification(self):
        result = self.run_mock(verifier=None)
        self.assertEqual(result["status"], "BLOCKED")
        self.assertNotIn("PROMOTION GATE", result["events"])

    def test_timeout(self):
        with self.assertRaisesRegex(imao.Blocked, "timeout"):
            imao.run_local([sys.executable, "-B", "-c", "import time; time.sleep(5)"],
                           self.root, timeout=0.25)

    def test_aborted_workflow_has_no_target_mutations(self):
        path = self.root / "code.py"
        path.write_bytes(b"original")
        report = self.run_mock(implementer=imao.MockProvider("other", "session1", ["TIMEOUT"]))
        self.assertEqual(report["events"][-1], "ROLLBACK")
        self.assertEqual(list(self.root.iterdir()), [path])
        self.assertEqual(path.read_bytes(), b"original")

    def test_windows_scope_unicode_and_aliases(self):
        self.assertEqual(imao.valid_scope(r"mã nguồn\thử.py"), "mã nguồn/thử.py")
        for path in (r"C:\temp\script.py", r"..\secret.txt", r"\\server\share\file",
                     "src/con.txt", "src/AGENTS.md ", "src/.git./config"):
            with self.subTest(path=path), self.assertRaises(imao.Blocked):
                imao.valid_scope(path)

    def test_json_output_and_status(self):
        command = [sys.executable, "-B", str(imao.HOME_DIR / "imao.py"), "projects", "--json"]
        result = subprocess.run(command, cwd=self.root, check=True, capture_output=True)
        report = json.loads(result.stdout)
        self.assertEqual(report["schema_version"], 1)
        self.assertEqual(set(report["projects"]), {"lora", "auto-cotk", "hoc-list"})

    def test_human_cli_with_legacy_windows_encoding(self):
        command = [sys.executable, "-B", str(imao.HOME_DIR / "imao.py"), "projects"]
        env = dict(os.environ, PYTHONIOENCODING="cp1252:strict")
        result = subprocess.run(command, cwd=self.root, env=env, check=True, capture_output=True)
        self.assertTrue(result.stdout.startswith(b"READY"))
        self.assertIn(b"Hoc-List", result.stdout)

    def test_correction_limit(self):
        report = self.run_mock(reviewer=imao.MockProvider("another", "other", ["CHANGES"]))
        self.assertEqual(report["events"].count("IMPLEMENT"), 3)
        self.assertEqual(report["status"], "FAILED")

    def test_unauthorized_promotion(self):
        self.assertEqual(self.run_mock(implement=False)["status"], "BLOCKED")
        self.assertEqual(self.run_mock(promote=False)["status"], "BLOCKED")
        self.assertEqual(self.run_mock()["events"], list(imao.STAGES))

    def test_parallel_requires_approval_and_is_not_enabled(self):
        self.assertIn("requires approval", self.run_mock(workers=2)["unresolved"][0])
        self.assertIn("unavailable", self.run_mock(workers=2, parallel_approved=True)["unresolved"][0])
