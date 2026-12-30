// release/third_party_licenses.mjs: the licences that go with the bundled UI and MCP server
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script, without type declarations
import * as L from "../../release/third_party_licenses.mjs";

function pkg(root: string, dir: string, json: object, files: Record<string, string> = {}) {
  const d = join(root, dir);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "package.json"), JSON.stringify(json));
  for (const [f, t] of Object.entries(files)) writeFileSync(join(d, f), t);
  return d;
}

describe("third-party licences", () => {
  it("reads the licence and the source of a package.json", () => {
    expect(L.licenceOf({ license: "MIT" })).toBe("MIT");
    expect(L.licenceOf({ license: { type: "ISC" } })).toBe("ISC");
    expect(L.licenceOf({ licenses: [{ type: "MIT" }, "Apache-2.0"] })).toBe("MIT OR Apache-2.0");
    expect(L.licenceOf({})).toBe("");
    expect(L.sourceOf({ repository: { url: "git+https://github.com/a/b.git" } })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ repository: "git@github.com:a/b.git" })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ repository: "ssh://git@github.com/a/b.git" })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ repository: "git://github.com/a/b.git" })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ repository: "github:a/b" })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ repository: "a/b" })).toBe("https://github.com/a/b");
    expect(L.sourceOf({ homepage: "https://x.org" })).toBe("https://x.org");
    expect(L.sourceOf({})).toBe("");
  });

  it("lists each package once, sorted, with its licence texts", () => {
    const root = mkdtempSync(join(tmpdir(), "tpl-"));
    const b = pkg(root, "node_modules/b", { name: "b", version: "1.0.0", license: "MIT", repository: "x/b" },
      { LICENSE: "MIT License\nCopyright b\n", NOTICE: "notice b" });
    const a = pkg(root, "node_modules/a", { name: "a", version: "2.0.0", license: "ISC" });
    const nested = pkg(root, "node_modules/b/esm", { type: "module" });
    const entries = L.collect([b, a, nested, b, join(root, "missing")]);
    expect(entries.map((e: { name: string }) => e.name)).toEqual(["a", "b"]);
    expect(entries[1].texts).toEqual(["MIT License\nCopyright b", "notice b"]);
    const text = L.render(entries, "the test bundle");
    expect(text).toContain("Third-party software in the test bundle");
    expect(text).toContain("b 1.0.0\nLicence: MIT\nSource: https://github.com/x/b\n\nMIT License\nCopyright b");
    expect(text).toContain("(no licence file in the package; its licence is ISC)");
  });

  it("fails when a package states no licence", () => {
    const root = mkdtempSync(join(tmpdir(), "tpl-"));
    const c = pkg(root, "node_modules/c", { name: "c", version: "0.1.0" });
    expect(() => L.collect([c])).toThrow("no licence stated by: c@0.1.0");
    const d = pkg(root, "node_modules/d", { name: "d", version: "0.1.0" }, { "LICENSE.md": "custom terms" });
    expect(L.collect([d])[0].texts).toEqual(["custom terms"]);
  });

  it("writes the file for the dependencies npm lists", () => {
    const root = mkdtempSync(join(tmpdir(), "tpl-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "pysdstudio-mcp" }));
    const a = pkg(root, "node_modules/a", { name: "a", version: "1.0.0", license: "MIT" }, { LICENSE: "text a" });
    const out = join(root, "dist", "THIRD_PARTY_LICENSES.txt");
    expect(L.main([root, out], () => `${root}\n${a}\n`)).toBe(0);
    const text = readFileSync(out, "utf8");
    expect(text).toContain("Third-party software in the PySDStudio MCP server");
    expect(text).toContain("a 1.0.0\nLicence: MIT\n\ntext a");
    expect(L.main([root])).toBe(2);
  });

  it("lists the real dependencies of the MCP server", () => {
    const dirs = L.dependencyDirs(join(__dirname, ".."));
    expect(dirs.some((d: string) => d.includes("@modelcontextprotocol"))).toBe(true);
    expect(dirs.some((d: string) => /[\\/]vitest$/.test(d))).toBe(false);   // dev tools aren't bundled
  });
});
