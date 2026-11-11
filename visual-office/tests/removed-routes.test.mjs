import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer as createHttpServer, request } from "node:http";
import { fileURLToPath } from "node:url";

let vite;
try { vite = await import("vite"); } catch { /* the source tree has no node_modules; the staged lab copy does */ }

// Real Vite middleware stack with the project's own vite.config.mjs, exposed on an ephemeral loopback port.
test("retired CLI and DeepSeek routes answer 404 while the runner route stays registered", { skip: !vite && "vite is not installed here; run from the staged lab copy" }, async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const dev = await vite.createServer({ root, configFile: fileURLToPath(new URL("../vite.config.mjs", import.meta.url)),
    appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  const http = createHttpServer(dev.middlewares);
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address();
  const call = (method, path) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { origin: "http://127.0.0.1:4173", "x-izu-cli": "1" } },
      (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", reject);
    req.end(method === "POST" ? "{}" : undefined);
  });
  try {
    for (const path of ["/__izu/cli/open?project=hoc&client=claude", "/__izu/cli/status?project=hoc&client=codex",
      "/__izu/ds/run", "/__izu/ds/cancel"]) {
      assert.equal(await call("POST", path), 404, "POST " + path);
      assert.equal(await call("GET", path), 404, "GET " + path);
    }
    // Same listener, wrong Host header for the runner guard: the route exists and refuses (403), it is not a 404.
    assert.equal(await call("POST", "/__izu/runner/smoke"), 403);
  } finally {
    http.close();
    await dev.close();
  }
});
