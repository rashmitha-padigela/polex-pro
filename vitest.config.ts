import { defineConfig } from "vitest/config";
import path from "node:path";

// Node-environment unit tests for the NESC compliance engine.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
