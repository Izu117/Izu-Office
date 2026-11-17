const query = new URLSearchParams(location.search);

if (query.has("phase4a-runner") || query.has("phase4a-smoke")) {
  void import("./runner-page");
} else {
  void import("./office-2d");
}
