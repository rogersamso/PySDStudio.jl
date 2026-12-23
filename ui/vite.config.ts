import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: the engine runs on 8765 (`julia --project -e 'using PySDStudio; studio(open=false)'`).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": { target: `http://127.0.0.1:${process.env.ENGINE_PORT ?? 8765}`, changeOrigin: false } } },
  test: { environment: "jsdom" },
} as never);
