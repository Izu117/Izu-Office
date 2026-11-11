import { defineConfig } from "vite";
import { verifiedRoot, verifyGitRoot } from "./cli-bridge.mjs";
import { backgroundRunner } from "./background-runner.mjs";

export default defineConfig({
  server: { cors: false },
  plugins: [backgroundRunner(verifiedRoot, verifyGitRoot)],
});
