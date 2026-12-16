import { defineConfig } from "vitest/config";

// Only the projects that build here. packages/vscode is parked and does not compile (see PORTING.md).
export default defineConfig({
  test: {
    projects: [
      { test: { name: "fieldworks", environment: "node", include: ["packages/fieldworks/**/*.test.ts"], testTimeout: 60_000 } },
      { test: { name: "engine-run-line", environment: "node", include: ["packages/engine/test/run-line.test.ts"] } },
      { test: { name: "fwmd", environment: "node", include: ["packages/fwmd/**/*.test.ts"] } },
      { test: { name: "fwmd-live", environment: "happy-dom", include: ["packages/fwmd-live/**/*.test.ts"] } },
      { test: { name: "ui", environment: "happy-dom", include: ["packages/ui/**/*.test.{ts,tsx}"] } },
    ],
  },
});
