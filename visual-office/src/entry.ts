const query = new URLSearchParams(location.search);
const scene = query.get("scene");
const runner = query.has("phase4a-runner") || query.has("phase4a-smoke");

// Runner flags keep precedence. ?scene=v1 and ?scene=v2 open the chibi scenes. Everything else, including / and ?scene=2d, opens the 2D office.
if (!runner && scene !== "v1" && scene !== "v2") {
  void import("./office-2d");
} else {
  void import("./main");
}
