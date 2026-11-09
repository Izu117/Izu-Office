import { defineConfig } from "vite";
import { cliBridge, verifiedRoot, verifyGitRoot } from "./cli-bridge.mjs";
import { deepseekBridge } from "./deepseek-bridge.mjs";
import { backgroundRunner } from "./background-runner.mjs";

export default defineConfig({
  server: { cors: false },
  plugins: [cliBridge(), deepseekBridge(), backgroundRunner(verifiedRoot, verifyGitRoot)],
});
