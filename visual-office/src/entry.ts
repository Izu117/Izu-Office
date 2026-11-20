const query = new URLSearchParams(location.search);

if (query.has("phase4a-runner") || query.has("phase4a-smoke")) {
  void import("./runner-page");
} else if (query.get("scene") === "studio") {
  void import("./office-studio");
} else if (["2d", "v1", "v2"].includes(query.get("scene") ?? "")) {
  // The previous daily view. The retired ?scene=v1 and ?scene=v2 bookmarks keep opening it.
  void import("./office-2d");
} else {
  // `/`, `?scene=board` and any unknown scene: the work board.
  void import("./office-board");
}
