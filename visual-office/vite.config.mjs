import { defineConfig } from "vite";
import { cliBridge, verifiedRoot, verifyGitRoot } from "./cli-bridge.mjs";
import { backgroundRunner } from "./background-runner.mjs";

export default defineConfig({
  server: { cors: false },
  plugins: [cliBridge(), backgroundRunner(verifiedRoot, verifyGitRoot)],
});
