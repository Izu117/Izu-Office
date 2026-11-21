import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Runs the launcher's own Get-LabDrift (extracted by PowerShell's parser, so the launcher itself is not started)
// against temporary source and lab trees. No listener, port or real lab is involved.
// The tests run from visual-office/tests, or as staged copies from <checkout>/runs/phase3a-lab/app/tests where the
// launcher is not copied. Use the sibling launcher when present, otherwise the nearest ancestor checkout's.
function findLauncher() {
  const here = dirname(fileURLToPath(import.meta.url));
  const sibling = join(here, "..", "Start-VisualOffice.ps1");
  if (existsSync(sibling)) return sibling;
  for (let dir = here, parent = dirname(dir); parent !== dir; dir = parent, parent = dirname(dir)) {
    const candidate = join(dir, "visual-office", "Start-VisualOffice.ps1");
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Start-VisualOffice.ps1 not found beside or above " + here);
}
const launcher = findLauncher();
const harness = `
param([string]$Launcher, [string]$Source, [string]$Lab)
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$null, [ref]$null)
$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-LabDrift' }, $true)
Invoke-Expression $fn.Extent.Text
$text = Get-Content -LiteralPath $Launcher -Raw
$list = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$null).Find({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$items' }, $true).Right.Extent.Text
$items = Invoke-Expression $list
$drift = Get-LabDrift -Source $Source -Lab $Lab -Items $items
ConvertTo-Json -Compress -InputObject $drift
`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "izu-lab-sync-"));
  const source = join(root, "source");
  const files = {
    "package.json": "{}", "tsconfig.json": "{}", "index.html": "<html>", "session-watch.mjs": "watch", "agent-activity.mjs": "agent",
    "src/office-board.ts": "page", "src/deep/helper.ts": "helper", "tests/a.test.mjs": "test",
    "node_modules/dep/index.js": "dep", "src/debug.log": "log",
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(source, name, ".."), { recursive: true });
    writeFileSync(join(source, name), text);
  }
  const lab = join(root, "lab");
  cpSync(source, lab, { recursive: true });
  for (const skipped of ["tests", "node_modules", "src/debug.log"]) rmSync(join(lab, skipped), { recursive: true, force: true });
  return { root, source, lab };
}
const snapshot = (dir) => {
  const out = {};
  const walk = (base, rel = "") => { for (const e of readdirSync(join(base, rel), { withFileTypes: true })) {
    const p = rel ? rel + "/" + e.name : e.name; if (e.isDirectory()) walk(base, p); else out[p] = readFileSync(join(base, p), "utf8"); } };
  walk(dir);
  return out;
};
const drift = (f) => {
  const script = join(f.root, "drift.ps1");
  writeFileSync(script, harness);
  return JSON.parse(execFileSync("pwsh", ["-NoProfile", "-File", script, "-Launcher", launcher, "-Source", f.source, "-Lab", f.lab], { encoding: "utf8" }).trim());
};

test("matching copies report no drift, and tests, node_modules and logs are ignored", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.source, "tests/a.test.mjs"), "changed test");
    writeFileSync(join(f.source, "src/debug.log"), "changed log");
    assert.deepEqual(drift(f), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("one changed file is reported by relative path, and the check leaves the lab untouched", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.lab, "src/deep/helper.ts"), "HELPER"); // same length, different content
    const before = snapshot(f.lab);
    assert.deepEqual(drift(f), ["src/deep/helper.ts"]);
    assert.deepEqual(snapshot(f.lab), before);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("a missing required file and a partial manual sync are both reported", () => {
  const f = fixture();
  try {
    rmSync(join(f.lab, "session-watch.mjs"));
    writeFileSync(join(f.lab, "src/office-board.ts"), "stale page");
    assert.deepEqual(drift(f), ["session-watch.mjs", "src/office-board.ts"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("the launcher exits 3 for drift only inside the verified-lab branch and keeps its other branches", () => {
  const text = readFileSync(launcher, "utf8").replace(/\r\n/g, "\n");
  assert.match(text, /\$labDriftExit = 3/);
  const branch = text.slice(text.indexOf("if ($isLab -and -not ($Install"), text.indexOf("if ($isLab) { throw"));
  assert.match(branch, /Get-LabDrift/);
  assert.match(branch, /exit \$labDriftExit/);
  assert.match(text, /is not the Izu Office lab server/, "foreign listener message unchanged");
  assert.match(text, /Stop it first, then rerun with -Install/, "explicit modes still stop with a message");
  assert.equal(text.indexOf("Get-LabDrift -Source") > text.indexOf("$listener = Get-NetTCPConnection"), true);
});
