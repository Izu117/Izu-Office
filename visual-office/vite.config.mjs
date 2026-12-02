import { defineConfig } from "vite";
import { posix } from "node:path";
import { verifiedRoot, verifyGitRoot } from "./cli-bridge.mjs";
import { backgroundRunner } from "./background-runner.mjs";
import { sessionWatch } from "./session-watch.mjs";

const protectOfficeAgents = {
  name: "protect-office-agents",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      let path;
      try {
        path = posix.normalize(decodeURIComponent((req.url ?? "").split(/[?#]/, 1)[0]).replace(/\\/g, "/"));
      } catch {
        return next();
      }
      if (!/(?:^|\/)office-agents\.json[. ]*\/?$/i.test(path)) return next();
      res.statusCode = 403;
      res.end("Forbidden");
    });
  },
};

export default defineConfig({
  publicDir: false,
  server: { cors: false },
  plugins: [protectOfficeAgents, backgroundRunner(verifiedRoot, verifyGitRoot), sessionWatch()],
});
