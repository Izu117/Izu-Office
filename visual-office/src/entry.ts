const query = new URLSearchParams(location.search);

if (query.has("phase4a-runner") || query.has("phase4a-smoke")) {
  void import("./runner-page");
} else if (query.get("scene") === "studio") {
  void import("./office-studio");
} else {
  void import("./office-2d");
}
