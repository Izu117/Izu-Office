"""Local mock-only orchestration. The project boundary has no write interface."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import subprocess
import sys
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

HOME_DIR = Path(__file__).resolve().parent
PROFILES = json.loads((HOME_DIR / "config/projects.json").read_text(encoding="utf-8"))
RULE_FILES = ("AGENTS.md", "AGENTS.override.md", "CLAUDE.md", "CLAUDE.local.md",
              ".claude/CLAUDE.md", ".claude/settings.json", ".claude/settings.local.json",
              ".claude/rules", ".codex/config.toml", ".codex/AGENTS.md",
              ".github/copilot-instructions.md", ".cursor/rules", ".kilo/rules",
              "opencode.json", ".opencode")
STAGES = ("DISCOVER", "BASELINE", "IMPACT ANALYSIS", "PLAN", "CONTRACT",
          "APPROVAL GATE", "IMPLEMENT", "INDEPENDENT REVIEW", "VERIFY",
          "PROMOTION GATE", "COMPLETE")
MAX_CORRECTIONS = 2
GIT_TIMEOUT = 12


class Blocked(Exception):
    """An expected constraint prevented an operation."""


def now():
    return datetime.now(timezone.utc).isoformat()


def within(path, parent):
    return path == parent or parent in path.parents


def no_redirect(path):
    for part in (path, *path.parents):
        if part.is_symlink() or getattr(part, "is_junction", lambda: False)():
            raise Blocked("Path traverses a symlink or junction")


def expected_root(path, allowed):
    path = Path(path)
    allowed = Path(allowed)
    if not path.is_absolute() or not allowed.is_absolute() or ".." in path.parts:
        raise Blocked("An absolute configured root without traversal is required")
    no_redirect(path)
    if not within(path.resolve(), allowed.resolve()):
        raise Blocked("Project path outside expected workspace")
    if not path.is_dir():
        raise Blocked("Project path missing or inaccessible")
    return path.resolve()


def valid_scope(value, protected=()):
    if not isinstance(value, str) or not value:
        raise Blocked("Empty scope")
    raw = value.replace("\\", "/").split("/")
    win = PureWindowsPath(value)
    if (win.anchor or any(not part or part in (".", "..") or
                         part.endswith((" ", ".")) or ":" in part or
                         PureWindowsPath(part).is_reserved() or
                         re.search(r'[<>"|?*\x00-\x1f]', part) for part in raw)):
        raise Blocked("Unsafe scope path")
    parts = tuple(part.casefold() for part in raw)
    for part in parts:
        if (part in (".git", ".claude", ".codex", ".agents", ".cursor", ".opencode",
                     ".kilo", ".github", ".gemini", ".windsurf", ".ssh", ".aws")
                or part.startswith((".env", "agents.", "claude.", "credential", "secret"))
                or part.endswith((".pem", ".pfx", ".key", ".kdbx"))
                or part in ("settings.local.json", "opencode.json")):
            raise Blocked("Protected or secret path")
    for item in protected:
        prefix = tuple(p.casefold() for p in item.replace("\\", "/").split("/"))
        if parts[:len(prefix)] == prefix or prefix[:len(parts)] == parts:
            raise Blocked("Scope overlaps a project-protected path")
    return "/".join(raw)


def run_local(argv, cwd, timeout=GIT_TIMEOUT, env=None):
    try:
        return subprocess.run(argv, cwd=cwd, env=env, shell=False,
                              capture_output=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        raise Blocked("Local command exceeded its timeout") from None
    except OSError:
        raise Blocked("Local executable unavailable or inaccessible") from None


def git_baseline(root):
    marker = root / ".git"
    no_redirect(marker)
    if not marker.exists():
        return {"kind": "NON_GIT", "head": None, "status": "NOT_APPLICABLE"}
    if marker.is_file() or (marker / "commondir").exists():
        raise Blocked("Linked worktree requires separate review of its Git metadata location")
    executable = shutil.which("git.exe" if os.name == "nt" else "git")
    if not executable:
        raise Blocked("Git executable not found")
    env = {key: val for key, val in os.environ.items()
           if not key.upper().startswith(("GIT_", "GH_"))}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GIT_NO_LAZY_FETCH="1")
    base = [executable, "--no-optional-locks", "-c", "core.fsmonitor=false",
            "-c", "core.untrackedCache=false", "-c", "gc.auto=0",
            "-c", "maintenance.auto=false"]

    def git(*args, accepted=(0,), overrides=()):
        result = run_local([*base, *overrides, *args], root, env=env)
        if result.returncode not in accepted:
            raise Blocked("Git read-only metadata query failed (exit %d)" % result.returncode)
        return result.stdout

    top = git("rev-parse", "--show-toplevel").decode("utf-8").strip()
    if Path(top).resolve() != root:
        raise Blocked("Git root does not match configured project root")
    head = git("rev-parse", "HEAD").decode("ascii").strip()
    branch = git("rev-parse", "--abbrev-ref", "HEAD").decode("utf-8").strip()
    # Disable repository-defined clean/process filters before status touches files.
    filter_keys = git("config", "--name-only", "--get-regexp", r"^filter\.", accepted=(0, 1))
    overrides = []
    for key in filter_keys.decode("utf-8").splitlines():
        if re.fullmatch(r"filter\.[\w.-]+\.(clean|smudge|process|required)", key):
            overrides.extend(("-c", key + ("=false" if key.endswith(".required") else "=")))
        elif key.endswith((".clean", ".smudge", ".process", ".required")):
            raise Blocked("Unrecognized Git filter configuration")
    status = git("status", "--porcelain=v1", "-z", "--ignore-submodules=all",
                 "--no-renames", "--untracked-files=normal", overrides=overrides)
    return {"kind": "GIT", "head": head, "branch": branch,
            "status": "DIRTY" if status else "CLEAN",
            "status_entries": len(status.split(b"\0")) - 1,
            "status_digest": hashlib.sha256(status).hexdigest()}


def rule_inventory(root):
    result = []
    for directory in (root, *root.parents):
        for name in RULE_FILES:
            path = directory / name
            if path.exists():
                result.append({"path": str(path), "loaded": "NOT_VERIFIED"})
    for home_subpath in (".codex/AGENTS.md", ".claude/CLAUDE.md",
                         ".config/opencode/AGENTS.md", ".config/kilo/AGENTS.md"):
        path = Path.home() / home_subpath
        if path.is_file():
            result.append({"path": str(path), "loaded": "NOT_VERIFIED"})
    return result


def audit(project, profile, workspace):
    records = []
    for index, candidate in enumerate(profile["candidates"]):
        path = Path(candidate)
        boundary = workspace
        record = {"root": str(path), "selected": profile["selected"] == index}
        try:
            root = expected_root(path, boundary)
            record["baseline"] = git_baseline(root)
            record["rules"] = rule_inventory(root)
            record["layout"] = {item: (root / item).exists() for item in profile["paths"]}
            record["status"] = "AUDITED"
        except Blocked as exc:
            record.update(status="BLOCKED", reason=str(exc))
        records.append(record)
    available = [row for row in records if row["status"] == "AUDITED"]
    selected = next((row for row in available if row["selected"]), None)
    return {"schema_version": 1, "project": project, "mode": "READ_ONLY",
            "status": "AUDITED" if available else "BLOCKED",
            "selection": "SELECTED" if selected else "UNCONFIRMED",
            "candidates": records, "boundaries": profile["boundaries"],
            "checks": profile["checks"]}


def make_plan(project, profile, report, description, scope=()):
    if not description.strip() or len(description) > 600:
        raise Blocked("Task description must be 1–600 characters; use a non-sensitive summary")
    paths = [valid_scope(item, profile["protected"]) for item in scope]
    selected = next((row for row in report["candidates"]
                     if row["selected"] and row["status"] == "AUDITED"), None)
    if selected:
        root = Path(selected["root"])
        for item in paths:
            destination = root / item
            no_redirect(destination)
            if not within(destination.resolve(), root.resolve()):
                raise Blocked("Scope resolves outside the project")
    issues = [] if selected else ["No confirmed repository selection"]
    if selected and selected["baseline"]["status"] != "CLEAN":
        issues.append("A clean Git baseline is required before future implementation")
    if not paths:
        issues.append("No implementation file scope supplied")
    issues.append("Real implementation and promotion are disabled")
    return {"schema_version": 1, "task_id": uuid.uuid4().hex, "created_utc": now(),
            "project": project, "description": description, "mode": "MOCK_ONLY",
            "root": selected["root"] if selected else None,
            "initial_git": selected["baseline"] if selected else None,
            "scope": paths, "non_goals": profile["boundaries"],
            "permitted_tools": ["fixed local Git metadata reads", "in-memory mock providers"],
            "sandbox_policy": "Target projects read-only; no real provider process",
            "risk": "MOCK_ONLY", "worker_count": 1, "correction_limit": MAX_CORRECTIONS,
            "verification_commands": ["python -B -m unittest discover -s tests -v"],
            "criteria": {"AC1": "Scope and baseline are verified",
                         "AC2": "Isolated review and verification supply evidence",
                         "AC3": "Implementation and promotion have separate mock grants"},
            "evidence": {}, "status": "BLOCKED", "stage": "APPROVAL GATE",
            "unresolved": issues}


@contextmanager
def project_lock(state, project):
    if not re.fullmatch(r"[a-z][a-z0-9-]*", project):
        raise Blocked("Invalid project identifier")
    lock_dir = state / "locks"
    no_redirect(lock_dir)
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock = lock_dir / (project + ".lock")
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        raise Blocked("Project lock already held; inspect the owner before manual recovery") from None
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"pid": os.getpid(), "created_utc": now()}))
        yield
    finally:
        lock.unlink()


class MockProvider:
    """Fixed local fixtures only. No provider command or project payload is passed."""
    def __init__(self, model, session, outcomes=("PASS",)):
        self.model, self.session = model, session
        self.outcomes = tuple(outcomes)
        if not self.outcomes:
            raise ValueError("At least one mock outcome required")

    def outcome(self, turn):
        return self.outcomes[min(turn, len(self.outcomes) - 1)]


def mock_workflow(plan, baseline, implementer, reviewer, verifier, *, implement=False,
                  promote=False, workers=1, parallel_approved=False, protected=()):
    """Simulate a contract. No writes, process launches or real approvals."""
    events = list(STAGES[:6])
    evidence = {}

    def result(status, issue=None):
        return {"schema_version": 1, "mode": "MOCK_ONLY", "task_id": plan["task_id"],
                "project": plan["project"], "status": status, "events": events[:],
                "evidence": evidence, "unresolved": [issue] if issue else [],
                "implementation_grant": implement, "promotion_grant": promote,
                "review": {"model": reviewer.model if reviewer else None,
                           "session": reviewer.session if reviewer else None,
                           "independence": "MOCK_SIMULATION_ONLY"}}

    if workers != 1:
        return result("BLOCKED", "Parallel execution unavailable" if parallel_approved
                      else "Parallel execution requires approval")
    if not implement:
        return result("BLOCKED", "Implementation grant missing")
    if baseline != plan["initial_git"] or not baseline or baseline.get("status") != "CLEAN":
        return result("BLOCKED", "Stale or dirty baseline")
    try:
        if not plan["scope"]:
            raise Blocked("Empty scope")
        for path in plan["scope"]:
            valid_scope(path, protected)
    except Blocked as exc:
        return result("BLOCKED", str(exc))
    evidence["AC1"] = "Mock baseline and scope checked"
    if not reviewer or not implementer.session or not reviewer.session or (
            reviewer.session == implementer.session or not reviewer.model or
            not implementer.model or reviewer.model.casefold() == implementer.model.casefold()):
        return result("BLOCKED", "Missing reviewer or cross-model session isolation")

    for correction in range(MAX_CORRECTIONS + 1):
        events.append("IMPLEMENT")
        outcome = implementer.outcome(correction)
        if outcome != "PASS":
            events.append("ROLLBACK")
            return result("FAILED", "Simulated implementation " + outcome)
        events.append("INDEPENDENT REVIEW")
        review = reviewer.outcome(correction)
        if review == "PASS":
            break
        if review != "CHANGES" or correction == MAX_CORRECTIONS:
            events.append("ROLLBACK")
            return result("FAILED", "Review did not pass within correction policy")
    events.append("VERIFY")
    if not verifier or verifier.outcome(0) != "PASS":
        return result("BLOCKED", "Verification unavailable or did not pass")
    evidence["AC2"] = "Distinct fixture model/session and simulated verification passed"
    events.append("PROMOTION GATE")
    if not promote:
        return result("BLOCKED", "Separate promotion grant missing")
    evidence["AC3"] = "Both mock grants present"
    events.append("COMPLETE")
    return result("COMPLETE")


def run_pilot(state, arguments, label, expected):
    plan = arguments["plan"]
    task_id = plan["task_id"]
    if not re.fullmatch(r"[a-f0-9]{32}", task_id):
        raise Blocked("Invalid task ID")
    no_redirect(state)
    with project_lock(state, plan["project"]):
        report = mock_workflow(**arguments)
        if report["status"] != expected:
            raise RuntimeError("Unexpected pilot result: " + label)
        report["fixture"] = label
        run_dir = state / task_id
        run_dir.mkdir(exist_ok=False)
        with (run_dir / "report.json").open("x", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
    return report, str(run_dir)


def doctor():
    tools = {name: bool(shutil.which(name)) for name in
             ("git", "powershell", "pwsh", "codex", "claude")}
    return {"schema_version": 1, "status": "READY" if tools["git"] else "BLOCKED",
            "reason": None if tools["git"] else "Git executable not found",
            "python": sys.version.split()[0], "executables_on_path": tools,
            "provider_defaults": {"implementer": "codex", "effort": "high",
                                  "optional_reviewer": "claude"},
            "authentication": "NOT_VERIFIED", "model_availability": "NOT_VERIFIED",
            "execution_mode": "MOCK_ONLY"}


def display(report):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="backslashreplace")
    print(report["status"])
    for key, value in report.items():
        if key != "status":
            print(f"{key}: {json.dumps(value, ensure_ascii=False)}")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    json_output = "--json" in argv
    argv = [arg for arg in argv if arg != "--json"]
    parser = argparse.ArgumentParser(description="IMAO local mock-only orchestration")
    parser.add_argument("--json", action="store_true", help="emit machine-readable output")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor")
    commands.add_parser("projects")
    for command in ("audit", "plan", "status"):
        sub = commands.add_parser(command)
        choices = list(PROFILES) + (["all"] if command == "audit" else [])
        sub.add_argument("--project", choices=choices, required=True)
        if command == "plan":
            sub.add_argument("--task", required=True)
            sub.add_argument("--file", action="append", default=[])
    args = parser.parse_args(argv)
    try:
        workspace = HOME_DIR
        if args.command == "doctor":
            report = doctor()
        elif args.command == "projects":
            report = {"schema_version": 1, "status": "READY", "projects": PROFILES}
        elif args.command == "status":
            state = HOME_DIR / "runs"
            no_redirect(state)
            reports = []
            for path in state.glob("*/report.json"):
                no_redirect(path)
                item = json.loads(path.read_text(encoding="utf-8"))
                if item.get("project") == args.project:
                    reports.append({"task_id": item["task_id"], "status": item["status"]})
            report = {"schema_version": 1, "status": "READY", "project": args.project,
                      "mode": "MOCK_ONLY", "runs": reports}
        elif args.project == "all":
            projects = [audit(key, profile, workspace) for key, profile in PROFILES.items()]
            report = {"schema_version": 1, "status": "BLOCKED" if
                      any(row["status"] == "BLOCKED" for row in projects) else "AUDITED",
                      "projects": projects}
        else:
            profile = PROFILES[args.project]
            report = audit(args.project, profile, workspace)
            if args.command == "plan":
                report = make_plan(args.project, profile, report, args.task, args.file)
    except (Blocked, OSError, ValueError, KeyError) as exc:
        report = {"schema_version": 1, "status": "BLOCKED",
                  "reason": str(exc) if isinstance(exc, Blocked) else "Local input or filesystem unavailable"}
    if json_output:
        print(json.dumps(report, ensure_ascii=True, indent=2))
    else:
        display(report)
    return 2 if report["status"] == "BLOCKED" else 0


if __name__ == "__main__":
    raise SystemExit(main())
