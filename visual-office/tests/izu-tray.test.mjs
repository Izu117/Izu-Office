import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const buildScript = fileURLToPath(new URL("../tray/Build-IzuTray.ps1", import.meta.url));
const skip = process.platform !== "win32" ? "WinForms requires Windows"
  : !existsSync(buildScript) ? "The staged Vite lab does not include the desktop tray sources" : false;

const checks = [
  "snapshot", "lanes", "alerts", "tooltip", "icons", "state", "server-identity", "transport", "stale-20s",
  "repo-arguments", "launcher-logs", "teardown", "browser-guard", "tray-palette", "mini-hud",
];

const lockedBuild = `
$ErrorActionPreference = 'Stop'
$lock = [IO.File]::Open($env:IZU_TRAY_TEST_EXE, 'Open', 'Read', 'Read')
try {
    & $env:IZU_TRAY_TEST_BUILD -OutputPath $env:IZU_TRAY_TEST_EXE
} finally {
    $lock.Dispose()
}
`;

for (const [shell, version] of [["pwsh", /^\d+\./], ["powershell.exe", /^5\.1\./]]) {
  test(`IzuTray builds and protects a locked executable with ${shell}`, { skip }, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "Izu Tray test "));
    const binary = join(dir, "IzuTray.exe");
    const log = join(dir, "child.log");
    const env = { ...process.env, IZU_TRAY_TEST_BUILD: buildScript, IZU_TRAY_TEST_EXE: binary };
    const run = (file, args, timeout) => {
      const fd = openSync(log, "w");
      let child;
      try {
        child = spawnSync(file, args, { stdio: ["ignore", fd, fd], env, windowsHide: true, timeout });
      } finally {
        closeSync(fd);
      }
      return { error: child.error, status: child.status, output: readFileSync(log, "utf8") };
    };
    const shellArgs = ["-NoProfile", "-NonInteractive"];
    const build = () => {
      const result = run(shell, [...shellArgs, "-File", buildScript, "-OutputPath", binary], 30_000);
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /IzuTray\.exe.*SHA-256 [0-9A-F]{64}/);
      assert.ok(statSync(binary).size < 200_000);
    };
    const sha256 = () => createHash("sha256").update(readFileSync(binary)).digest("hex");

    try {
      const probe = run(shell, [...shellArgs, "-Command", "$PSVersionTable.PSVersion.ToString()"], 15_000);
      if (probe.error?.code === "ENOENT") {
        t.skip(`${shell} is not installed`);
        return;
      }
      assert.ifError(probe.error);
      assert.equal(probe.status, 0, probe.output);
      assert.match(probe.output.trim(), version);

      build();
      t.diagnostic(`IzuTray.exe: ${statSync(binary).size} bytes`);
      const selfTest = run(binary, ["--self-test"], 25_000);
      assert.ifError(selfTest.error);
      assert.equal(selfTest.status, 0, selfTest.output);
      assert.deepEqual(JSON.parse(selfTest.output), { result: "PASS", checks });

      for (const args of [["--repo"], ["--repo", "--show"], ["--repo", dir]]) {
        const invalid = run(binary, args, 5_000);
        assert.ifError(invalid.error);
        assert.equal(invalid.status, 1, invalid.output);
        assert.match(invalid.output, /--repo/);
      }

      appendFileSync(binary, "locked destination fixture");
      const before = sha256();
      const locked = run(shell, [...shellArgs, "-Command", lockedBuild], 30_000);
      assert.ifError(locked.error);
      assert.equal(locked.status, 1, locked.output);
      assert.match(locked.output, /Replace/);
      assert.equal(sha256(), before, "failed replace must preserve the complete destination");
      assert.deepEqual(readdirSync(dir).sort(), ["IzuTray.exe", "child.log"]);

      build();
      assert.notEqual(sha256(), before, "the unlocked destination must be replaceable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
