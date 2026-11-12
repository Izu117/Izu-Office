// Scene v2: the two side rails slide in and out with an edge button (no hover trigger, so nothing flickers).
// State is remembered per rail; storage may be unavailable, so every access is guarded.
const RAILS = [
  { selector: ".rail.team", key: "izu-rail-team", name: "Đội ngũ", icon: "👥" },
  { selector: ".rail.dispatch", key: "izu-rail-dispatch", name: "Hoạt động", icon: "📋" },
] as const;

const read = (key: string): boolean => {
  try { return localStorage.getItem(key) === "open"; } catch { return false; }
};
const write = (key: string, open: boolean): void => {
  try { localStorage.setItem(key, open ? "open" : "closed"); } catch { /* storage blocked: the toggle still works for this visit */ }
};

export function setupRailToggles(): void {
  for (const rail of RAILS) {
    const element = document.querySelector<HTMLElement>(rail.selector);
    if (!element) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rail-toggle";
    const apply = (open: boolean) => {
      element.classList.toggle("open", open);
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", (open ? "Ẩn panel " : "Mở panel ") + rail.name);
      button.title = (open ? "Ẩn " : "Mở ") + rail.name;
      button.textContent = open ? "✕" : rail.icon;
    };
    button.addEventListener("click", () => {
      const open = !element.classList.contains("open");
      apply(open);
      write(rail.key, open);
    });
    element.prepend(button);
    apply(read(rail.key));
  }
}
