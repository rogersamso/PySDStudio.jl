import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/index.ts",     // entry point: connects the server to stdio (two lines); the tools run in-memory in the tests
        "src/types.ts",     // type declarations only
      ],
      reporter: ["text-summary", "text", "html"],
      reportsDirectory: "coverage",
      // `npx vitest run --coverage` fails below these (CI runs it)
      thresholds: { lines: 85, statements: 90, functions: 90, branches: 80 },
    },
  },
});
