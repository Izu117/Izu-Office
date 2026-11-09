"""Representative local fixture runs. Writes only into the IMAO runs directory."""
import json
import uuid

import imao


def main():
    results = []
    base = {"kind": "GIT", "head": "0" * 40, "status": "CLEAN"}
    for project, profile in imao.PROFILES.items():
        plan = {"task_id": uuid.uuid4().hex, "project": project,
                "initial_git": base, "scope": ["src/fixture.py"]}
        options = dict(plan=plan, baseline=base, implement=True,
                       implementer=imao.MockProvider("fixture-writer", "writer"),
                       reviewer=imao.MockProvider("fixture-reviewer", "reviewer"),
                       verifier=imao.MockProvider("fixture-verifier", "verifier"),
                       protected=profile["protected"])
        variants = {
            "complete": {"promote": True},
            "promotion_blocked": {},
            "simulated_failure": {"implementer": imao.MockProvider("fixture-writer", "writer", ["TIMEOUT"])},
            "scope_blocked": {"plan": dict(plan, scope=["AGENTS.md"])},
        }
        expected = {"complete": "COMPLETE", "promotion_blocked": "BLOCKED",
                    "simulated_failure": "FAILED", "scope_blocked": "BLOCKED"}
        for label, overrides in variants.items():
            task_id = uuid.uuid4().hex
            arguments = dict(options, **overrides)
            arguments["plan"] = dict(arguments["plan"], task_id=task_id)
            report, path = imao.run_pilot(imao.HOME_DIR / "runs", arguments, label, expected[label])
            results.append({"project": project, "fixture": label,
                            "status": report["status"], "run": path})
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
