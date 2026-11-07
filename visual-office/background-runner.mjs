import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lab = fileURLToPath(new URL("../", import.meta.url));
const fixture = join(lab, "runner-fixture");
const directory = join(lab, "runner-logs");
const host = fileURLToPath(new URL("./runner-host.py", import.meta.url));
const origin = "http://127.0.0.1:4173";

export function backgroundRunner(verifyRoot, verifyGitRoot) {
  return {
    name: "izu-background-runner",
    configureServer(server) {
      const synthetic = process.env.IZU_PHASE4A_FIXTURE === "1";
      const approvals = new Map();
      let active;
      const log = (id) => join(directory, id + ".json");
      const now = () => new Date().toISOString();
      const save = (state) => {
        mkdirSync(directory, { recursive: true });
        writeFileSync(log(state.id) + ".tmp", JSON.stringify(state));
        renameSync(log(state.id) + ".tmp", log(state.id));
      };
      function status(id) {
        if (active?.state.id === id) return active.state;
        try {
          const state = JSON.parse(readFileSync(log(id), "utf8"));
          return state.state === "RUNNING" || state.state === "AWAITING_APPROVAL"
            ? { ...state, state: "UNKNOWN", activity: "Backend mất dấu tiến trình. Không chạy lại." } : state;
        } catch { return { id, state: "DRAFT" }; }
      }
      function target(project) {
        if (!verifyRoot(project)) return;
        return synthetic ? verifyGitRoot(fixture) : verifyRoot(project);
      }
      function stop(reason) {
        if (!active || active.reason) return;
        active.reason = reason;
        active.child.stdin.end("\n");
        const child = active.child;
        active.watchdog = setTimeout(() => child.kill(), 5000);
      }
      server.httpServer?.once("close", () => stop("Backend stopped"));

      function start(id, approved) {
        const state = { id, state: "AWAITING_APPROVAL", synthetic: true, activity: "Đang tạo tiến trình nền." };
        save(state);
        const child = spawn("python.exe", ["-I", "-B", host], {
          cwd: approved.root, windowsHide: true, shell: false,
          env: Object.fromEntries(Object.entries(process.env).filter(([key]) =>
            ["systemroot", "path", "windir", "temp", "tmp"].includes(key.toLowerCase()))),
        });
        const run = { child, state, completed: false, exited: false };
        active = run;
        child.stdin.on("error", () => {});
        child.once("error", () => { state.activity = "Không tạo được tiến trình nền."; });
        const record = () => {
          state.updatedAt = now();
          try { save(state); } catch { stop("Không lưu được trạng thái"); }
        };
        // The only executable behind this endpoint emits fixed synthetic output.
        createInterface({ input: child.stdout }).on("line", (line) => {
          try {
            const event = JSON.parse(line);
            if (event.type === "izu.spawned") {
              state.state = "RUNNING";
              state.startedAt = now();
              state.activity = "Tiến trình fixture đã bắt đầu.";
            } else if (event.type === "item.started") {
              state.command = "git status --short (sự kiện fixture)";
              state.activity = "Đã nhận sự kiện command.";
            } else if (event.type === "item.completed" && event.item?.type === "agent_message") {
              state.result = "Fixture hoàn tất. Chưa có nghiệm thu task.";
              state.activity = "Đã nhận kết quả fixture.";
            } else if (event.type === "turn.completed") {
              run.completed = true;
              state.usage = { input: 0, output: 0 };
            } else if (event.type === "izu.exited") {
              run.exited = true;
              run.exitCode = event.code;
            }
            record();
          } catch { /* Never publish raw lines. */ }
        });
        child.stderr.on("data", () => { state.stderr = "Đã nhận stderr. Nội dung thô không được lưu."; record(); });
        run.timeout = setTimeout(() => stop("Timeout"), approved.seconds * 1000);
        child.once("close", (code) => {
          clearTimeout(run.timeout);
          clearTimeout(run.watchdog);
          state.state = run.exited && run.reason === "Stop" ? "CANCELLED"
            : run.exited && !run.reason && code === 0 && run.exitCode === 0 && run.completed ? "COMPLETED"
            : !run.exited && state.startedAt ? "UNKNOWN" : "FAILED";
          state.activity = run.reason || (state.state === "COMPLETED" ? "Tiến trình và sự kiện kết thúc hợp lệ." : "Tiến trình kết thúc bất thường.");
          state.finishedAt = now();
          active = undefined;
          record();
        });
        child.stdin.write(JSON.stringify({ prompt: approved.prompt }) + "\n");
        return state;
      }

      server.middlewares.use("/__izu/runner", async (req, res) => {
        function reply(code, payload) {
          res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(payload));
        }
        if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== "127.0.0.1:4173" ||
          req.headers.origin !== origin || req.method !== "POST" || req.headers["x-izu-cli"] !== "1") {
          return reply(403, { error: "Chỉ cho phép ứng dụng localhost." });
        }
        try {
          const action = req.url;
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 24000) return reply(413, { error: "Task quá dài." });
            chunks.push(chunk);
          }
          const { id, project, prompt, token, seconds } = JSON.parse(Buffer.concat(chunks).toString());
          if (typeof id !== "string" || !uuid.test(id)) return reply(400, { error: "Task ID không hợp lệ." });
          if (action === "/status") return reply(200, status(id));
          if (action === "/stop") {
            if (active?.state.id !== id) return reply(409, { error: "Không có tiến trình cho task này." });
            stop("Stop");
            return reply(200, active.state);
          }
          if (action === "/reject") {
            approvals.delete(id);
            return reply(200, { state: "DRAFT" });
          }
          if (!["/review", "/approve"].includes(action) || typeof prompt !== "string" ||
              !prompt.trim() || prompt.length > 8000 || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
            return reply(400, { error: "Nội dung hoặc timeout không hợp lệ." });
          }
          const root = target(project);
          if (!root) return reply(409, { error: "Git root không xác minh được." });
          if (action === "/review") {
            const record = { token: randomUUID(), project, root: realpathSync(root), prompt, seconds,
              mode: "READ-ONLY", model: synthetic ? "Synthetic fixture" : "Codex CLI · mặc định tài khoản",
              synthetic, blocked: !synthetic, expires: Date.now() + 300000 };
            if (approvals.size >= 32) approvals.delete(approvals.keys().next().value);
            approvals.set(id, record);
            return reply(200, { ...record, state: "AWAITING_APPROVAL" });
          }
          if (!synthetic) return reply(409, { error: "BLOCKED · Windows sandbox/tool isolation chưa được xác minh." });
          const approval = approvals.get(id);
          approvals.delete(id);
          if (!approval || approval.token !== token || approval.expires < Date.now() || approval.root !== root ||
              approval.project !== project || approval.prompt !== prompt || approval.seconds !== seconds) {
            return reply(409, { error: "Approval hết hạn hoặc nội dung thay đổi. Hãy duyệt lại." });
          }
          if (active) return reply(409, { error: "Đang có một tiến trình. Hãy duyệt lại khi slot trống." });
          return reply(200, start(id, approval));
        } catch {
          return reply(400, { error: "Không xử lý được yêu cầu runner." });
        }
      });
    },
  };
}
