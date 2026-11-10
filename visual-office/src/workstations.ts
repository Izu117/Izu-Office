// Existing composite sprites; kept separate from the standalone furniture props.
export const workstationAssets = [
  { kind: "ws_sol", file: "ws_sol.png", anchor: [0.5, 0.9] },
  { kind: "ws_sol_hoc", file: "ws_sol_hoc.png", anchor: [0.5, 0.9] },
  { kind: "ws_sol_auto", file: "ws_sol_auto.png", anchor: [0.5, 0.9] },
  { kind: "ws_claude", file: "ws_claude.png", anchor: [0.5, 0.9] },
  { kind: "ws_gemini", file: "ws_gemini.png", anchor: [0.5, 0.9] },
  { kind: "ws_deepseek_01", file: "ws_deepseek_01.png", anchor: [0.5, 0.9] },
  { kind: "ws_deepseek_02", file: "ws_deepseek_02.png", anchor: [0.5, 0.9] },
] as const;

// 200px sources render 120px wide, close to the existing 114px desk footprint.
export const workstationScale = 0.6;

/** Pixi multiplies sprite channels: blend 30% accent into white to retain detail. */
export function tintForAccent(accent: number | null): number {
  if (accent === null) return 0xffffff;
  const channel = (shift: number) => Math.round(255 * 0.4 + ((accent >>> shift) & 255) * 0.6);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

export function workstationForAgent(id: string, room?: string): (typeof workstationAssets)[number]["kind"] | null {
  if (id === "claude") return "ws_claude";
  if (id.startsWith("sol-")) return room === "hoc" ? "ws_sol_hoc" : room === "auto" ? "ws_sol_auto" : "ws_sol";
  if (id === "gemini") return "ws_gemini";
  if (id === "deepseek-02") return "ws_deepseek_02";
  if (/^deepseek-\d{2}$/.test(id)) return "ws_deepseek_01";
  return null;
}
