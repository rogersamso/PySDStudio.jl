// End-to-end tests (`npm run test:e2e`): Playwright drives the app in Chromium against the mock
// engine; e2e/global-setup.ts starts both servers. Needs a Playwright Chromium
// (`npx playwright install chromium`).
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["e2e/**/*.e2e.ts"],
    environment: "node",
    globalSetup: ["e2e/global-setup.ts"],
    setupFiles: ["e2e/setup.ts"],
    sequence: { hooks: "list" },  // e2e/setup.ts's afterEach first, while the test's pages are open
    fileParallelism: false,        // one engine: journeys run one at a time
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
