# PySDStudio UI

The web UI of PySDStudio (TypeScript, React, Vite). Developer notes: stack,
the mock engine, running against the Julia engine, tests and the folder
layout are in [docs/src/dev/ui.md](../docs/src/dev/ui.md).

```sh
npm install
node mock/engine.mjs & npm run dev   # UI on http://localhost:5173 with the mock engine (port 8765)
npm test                             # unit tests (Vitest); `npx tsc -b` for types
```

`npm run build` writes `ui/dist`, which `studio()` serves.
