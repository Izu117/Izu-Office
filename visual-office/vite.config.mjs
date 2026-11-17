import { defineConfig } from "vite";
import { verifiedRoot, verifyGitRoot } from "./cli-bridge.mjs";
import { backgroundRunner } from "./background-runner.mjs";
import { sessionWatch } from "./session-watch.mjs";

export default defineConfig({
  publicDir: false,
  server: { cors: false },
  plugins: [backgroundRunner(verifiedRoot, verifyGitRoot), sessionWatch()],
});
