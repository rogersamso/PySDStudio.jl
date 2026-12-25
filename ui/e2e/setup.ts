// When a journey fails, keep a picture of each page it opened, and what the map looked like (the
// viewport and the nodes React Flow hides), in test-results/failed/ (CI uploads that folder).
import fs from "node:fs";
import path from "node:path";
import { afterEach } from "vitest";
import { consoleOf, openPages } from "./helpers";

const dir = path.resolve(process.env.E2E_SHOTS ?? "test-results", "failed");

afterEach(async ({ task }) => {
  const pages = [...openPages];
  openPages.clear();
  if (task.result?.state !== "fail") return;
  fs.mkdirSync(dir, { recursive: true });
  const name = task.name.replace(/[^\w]+/g, "-").slice(0, 80);
  for (const [i, p] of pages.entries()) {
    if (p.isClosed()) continue;
    try {
      await p.screenshot({ path: path.join(dir, `${name}-${i}.png`) });
      const info = await p.evaluate(() => ({
        size: [innerWidth, innerHeight],
        transform: document.querySelector(".react-flow__viewport")?.getAttribute("style"),
        hidden: [...document.querySelectorAll(".react-flow__node")]
          .filter((n) => getComputedStyle(n).visibility === "hidden" || (n as HTMLElement).offsetWidth === 0)
          .map((n) => `${n.getAttribute("data-id")} ${(n as HTMLElement).offsetWidth}x${(n as HTMLElement).offsetHeight} ${(n as HTMLElement).getAttribute("style")} :: ${n.innerHTML.slice(0, 300)}`).slice(0, 20),
        fonts: getComputedStyle(document.body).fontFamily,
      }));
      fs.writeFileSync(path.join(dir, `${name}-${i}.json`), JSON.stringify({ ...info, console: consoleOf.get(p) ?? [] }, null, 2));
    } catch { /* a page that went away meanwhile */ }
  }
});
