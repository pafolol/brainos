import { defineConfig } from "vitest/config";

// Unit tests cover the framework-free core; they need neither a DOM nor the
// Vite plugins the app is built with.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
