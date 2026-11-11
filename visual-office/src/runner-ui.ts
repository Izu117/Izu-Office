type Draft = { id: string; project: string; prompt: string; seconds?: number };
type Snapshot = {
  id?: string; state: string; activity?: string; command?: string; result?: string; stderr?: string;
  startedAt?: string; finishedAt?: string; usage?: { input: number; output: number };
  sessionId?: string; synthetic?: boolean;
};
type Approval = { token: string; root: string; model: string; mode: string; blocked: boolean;
  synthetic: boolean; realSmoke?: boolean; seconds: number; state: string };

export function setupRunner(onExecution?: (project: string, state: string) => void) {
  const node = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById("runner-" + id) as T;
  const card = node("card");
  const panel = node("approval");
  const approve = node<HTMLButtonElement>("approve");
  const stop = node("stop");
  const timeout = node<HTMLInputElement>("timeout");
  let draft: Draft | undefined;
  let approval: Approval | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let generation = 0;
  const activity = document.createElement("p");
  activity.className = "feed-entry muted";
  activity.hidden = true;
  activity.setAttribute("role", "status");
  document.getElementById("feed-panel")!.prepend(activity);

  async function request<T>(action: string, data: object): Promise<T> {
    const response = await fetch("/__izu/runner/" + action, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Izu-Cli": "1" },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  function render(snapshot: Snapshot) {
    if (draft && snapshot.synthetic === false) onExecution?.(draft.project, snapshot.state);
    const text = [snapshot.state, snapshot.activity, snapshot.command, snapshot.stderr, snapshot.result,
      snapshot.startedAt && "Bắt đầu " + new Date(snapshot.startedAt).toLocaleTimeString(),
      snapshot.finishedAt && "Kết thúc " + new Date(snapshot.finishedAt).toLocaleTimeString(),
      snapshot.sessionId && "Session " + snapshot.sessionId,
      snapshot.usage && (snapshot.synthetic ? "Token fixture: " : "Token Codex: ") + snapshot.usage.input + " vào / " + snapshot.usage.output + " ra",
    ].filter(Boolean).join(" · ");
    node("state").textContent = text;
    stop.hidden = snapshot.state !== "RUNNING";
    node<HTMLButtonElement>("review").disabled = snapshot.state === "RUNNING";
    timeout.disabled = snapshot.state === "RUNNING" || draft?.project === "smoke";
    if (snapshot.id && snapshot.state !== "DRAFT") {
      activity.hidden = false;
      activity.textContent = "Codex Sol · " + snapshot.id.slice(0, 8) + " · " + text;
    }
  }

  async function poll(current: Draft, epoch: number) {
    if (epoch !== generation) return;
    try {
      const snapshot = await request<Snapshot>("status", { id: current.id });
      if (epoch !== generation) return;
      render(snapshot);
      if (["RUNNING", "AWAITING_APPROVAL"].includes(snapshot.state)) {
        timer = setTimeout(() => void poll(current, epoch), 250);
      }
    } catch {
      if (epoch === generation) render({ state: "UNKNOWN", activity: "Backend không phản hồi." });
    }
  }

  async function review() {
    if (!draft) return;
    const current = draft;
    const epoch = ++generation;
    clearTimeout(timer);
    panel.hidden = true;
    approval = undefined;
    try {
      const reviewed = await request<Approval>("review", { ...current, seconds: timeout.valueAsNumber });
      if (epoch !== generation) return;
      approval = reviewed;
      approve.disabled = reviewed.blocked;
      node("target").textContent = [
        "Project " + current.project, reviewed.root, "Codex Sol", reviewed.mode, reviewed.model,
        reviewed.seconds + " giây", reviewed.realSmoke ? "SMOKE THẬT · Sẽ dùng quota Codex ChatGPT" : reviewed.synthetic ? "FIXTURE · 0 quota" :
          "Chạy thật sẽ dùng quota Codex · BLOCKED: chưa xác minh cách ly tool/hook khi chạy nền.",
      ].join(" · ");
      node<HTMLTextAreaElement>("contract").value = current.prompt;
      panel.hidden = false;
      render({ state: reviewed.state });
    } catch (error) {
      if (epoch === generation) render({ state: "DRAFT", activity: (error as Error).message });
    }
  }

  node("review").addEventListener("click", () => void review());
  timeout.addEventListener("change", () => { if (approval) void review(); });
  approve.addEventListener("click", async () => {
    if (!draft || !approval || approval.blocked) return;
    const current = draft;
    const epoch = generation;
    const token = approval.token;
    approval = undefined;
    approve.disabled = true;
    panel.hidden = true;
    try {
      const snapshot = await request<Snapshot>("approve", { ...current, token, seconds: timeout.valueAsNumber });
      if (epoch !== generation) return;
      render(snapshot);
      void poll(current, epoch);
    } catch (error) {
      if (epoch === generation) render({ state: "DRAFT", activity: (error as Error).message });
    }
  });
  node("reject").addEventListener("click", async () => {
    if (!draft) return;
    const epoch = ++generation;
    panel.hidden = true;
    approval = undefined;
    try {
      await request("reject", { id: draft.id });
      if (epoch === generation) render({ state: "DRAFT" });
    } catch {
      if (epoch === generation) render({ state: "UNKNOWN" });
    }
  });
  stop.addEventListener("click", async () => {
    if (!draft) return;
    const epoch = generation;
    try { await request("stop", { id: draft.id }); }
    catch { if (epoch === generation) render({ state: "UNKNOWN", activity: "Chưa xác nhận dừng." }); }
  });

  function show(current?: Draft) {
    const epoch = ++generation;
    clearTimeout(timer);
    draft = current;
    approval = undefined;
    card.hidden = !current;
    panel.hidden = true;
    render({ state: "DRAFT" });
    if (current) void poll(current, epoch);
  }

  return {
    review,
    async prepareSmoke() {
      try {
        const prepared = await request<Draft>("smoke", {});
        if (!prepared.id) return;
        document.getElementById("detail-panel")!.prepend(card);
        draft = prepared;
        card.hidden = false;
        timeout.value = String(prepared.seconds);
        const snapshot = await request<Snapshot>("status", { id: prepared.id });
        if (snapshot.state === "DRAFT") await review();
        else {
          render(snapshot);
          if (snapshot.state === "RUNNING" || snapshot.state === "AWAITING_APPROVAL") {
            void poll(prepared, ++generation);
          }
        }
      } catch {
        card.hidden = false;
        render({ state: "UNKNOWN", activity: "Không đọc được smoke draft." });
      }
    },
    show,
    // Entry point that does not depend on any task UI: a fixed synthetic draft for the fixture runner
    // (or the BLOCKED approval screen when the backend is not in fixture mode).
    prepareFixture() {
      show({ id: crypto.randomUUID(), project: "lora", prompt: "Synthetic fixture task. No model call.", seconds: 60 });
    },
  };
}
