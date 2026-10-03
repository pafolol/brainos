import { defineConfig } from "vitest/config";

// Tests that talk to a real OpenCode server and a real model.
// Run with `npm run test:live`; see docs/opencode-integration.md.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.live.ts"], testTimeout: 240_000, hookTimeout: 60_000 },
});
