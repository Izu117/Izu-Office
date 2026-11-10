import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const prompt = args.at(-1);
const emit = (type, part = {}) => console.log(JSON.stringify({ type, part }));
if (prompt.startsWith("tree:")) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  writeFileSync(prompt.slice(5), JSON.stringify([process.pid, child.pid]));
  setInterval(() => {}, 1000);
} else if (prompt === "hang") {
  setInterval(() => {}, 1000);
} else if (prompt === "bad-json") {
  console.log("not json");
} else if (prompt === "empty") {
  emit("step_start");
} else if (prompt === "fail" || prompt === "stderr") {
  console.error("synthetic failure");
  emit("text", { text: "partial answer" });
  process.exitCode = prompt === "fail" ? 7 : 0;
} else if (prompt === "tool") {
  const config = JSON.parse(readFileSync("opencode.json", "utf8"));
  if (config.agent?.["izu-ro"]?.permission?.bash !== "deny") throw new Error("Stub tool attempt was not denied");
  emit("tool_denied", { error: "All tools denied" });
  emit("text", { text: "refused" });
} else {
  emit("step_start");
  emit("text", { text: JSON.stringify({ args, cwd: process.cwd(), disableClaudeCode: process.env.OPENCODE_DISABLE_CLAUDE_CODE }) });
  emit("step_finish", { tokens: { input: 12, output: 7, reasoning: 3, cache: { read: 0, write: 0 } }, cost: 0 });
}
