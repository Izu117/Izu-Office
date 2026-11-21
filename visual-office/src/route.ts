/** Scenes whose dedicated views were retired. They still open the work board, and only they get the one-time notice. */
export const legacyScenes: readonly string[] = ["2d", "v1", "v2", "studio"];

export type Route = { page: "runner" | "board"; legacy: string | null };

/**
 * The page for a URL search string. The runner flags win over any scene; everything else is the work board, including
 * `/`, `?scene=board` and unknown values. The first scene value decides, as before. The URL is never rewritten.
 */
export function routeFor(search: string): Route {
  const query = new URLSearchParams(search);
  if (query.has("phase4a-runner") || query.has("phase4a-smoke")) return { page: "runner", legacy: null };
  const scene = query.get("scene") ?? "";
  return { page: "board", legacy: legacyScenes.includes(scene) ? scene : null };
}
