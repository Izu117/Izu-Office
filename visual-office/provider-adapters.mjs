// Read-only providers share lane identities while keeping their existing evidence readers.
const descriptor = (provider, kind, role, identity = {}) => Object.freeze({ provider, kind, role, ...identity });

export const PROVIDER_ADAPTERS = Object.freeze({
  antigravity: Object.freeze({
    core: descriptor("antigravity", "core", "Điều phối", {
      id: "neon", name: "Antigravity · Neon", short: "Neon",
    }),
    model: descriptor("antigravity", "model", "Model động"),
  }),
  claude: Object.freeze({ core: descriptor("claude", "core", "Lead Coder", { id: "claude" }) }),
  codex: Object.freeze({
    core: descriptor("codex", "core", "Backend & Audit", { id: "codex", name: "Codex · gpt-6.2-sol", short: "Codex" }),
    parallel: descriptor("codex", "parallel", "Luồng song song"),
    model: descriptor("codex", "model", "Model động"),
  }),
  external: Object.freeze({ lane: descriptor("external", "external", "Tác nhân ngoài") }),
  cursor: Object.freeze({ lane: descriptor("cursor", "ide", "IDE Agent", { id: "cursor", name: "Cursor · Agent", short: "Cursor" }) }),
});

export const IDE_NAMES = Object.freeze({ antigravity: "Antigravity", cursor: "Cursor", vscode: "VS Code" });
export const IDE_OPEN_LABEL = "Đang mở IDE";
