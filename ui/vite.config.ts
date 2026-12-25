import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: the engine runs on 8765 (`julia --project -e 'using PySDStudio; studio(open=false)'`).
export default defineConfig({
  plugins: [react()],
  // WebCoLa (overlap removal and stress layout, run in workers) and ELK are CommonJS: pre-bundle them
  optimizeDeps: { include: ["webcola/dist/src/rectangle", "webcola/dist/src/vpsc", "webcola/dist/src/layout", "elkjs/lib/elk.bundled.js"] },
  worker: { format: "es" },
  server: { proxy: { "/api": { target: `http://127.0.0.1:${process.env.ENGINE_PORT ?? 8765}`, changeOrigin: false } } },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
    coverage: {
      provider: "v8",
      // every source file counts, tested or not
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}", "src/**/__tests__/**",
        "src/test/**",            // test helpers
        "src/main.tsx",           // entry point: mounts <App/> into #root; run by the e2e tests (e2e/)
        "src/doc/types.ts",       // type declarations only, no code
      ],
      reporter: ["text-summary", "text", "html"],
      reportsDirectory: "coverage",
      // `npx vitest run --coverage` fails below these (CI runs it)
      thresholds: { lines: 85, statements: 90, functions: 90, branches: 80 },
    },
  },
} as never);
