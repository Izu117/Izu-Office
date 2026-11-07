import { defineConfig } from "vite";
import { cliBridge } from "./cli-bridge.mjs";

export default defineConfig({
  server: { cors: false },
  plugins: [cliBridge()],
});
