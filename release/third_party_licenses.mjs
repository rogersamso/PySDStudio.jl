// Writes the licences of the packages a bundle includes (docs/src/dev/release.md):
//
//   node ../release/third_party_licenses.mjs PACKAGE_DIR OUT_FILE
//
// PACKAGE_DIR  ui/ or mcp/: a folder with package.json and installed node_modules
// OUT_FILE     where to write the text, e.g. dist/THIRD_PARTY_LICENSES.txt
//
// The built UI and the single-file MCP server carry the code of their npm dependencies, but
// not their licence files, which the MIT, BSD, ISC, Apache and EPL licences ask to go with
// every copy. This lists every production dependency (`npm ls --omit=dev`: everything a bundle
// can include; dev tools such as the bundler and the tests are left out) with its version,
// licence, source and licence text. It fails if a package states no licence at all. Run by
// `npm run build` in ui/ and `npm run bundle` in mcp/, so each bundle comes with its file.
// Only Node.js itself: no dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;

/** The folders of the production dependencies of the package in `dir` (not `dir` itself). */
export function dependencyDirs(dir, run = npmLs) {
  const root = resolve(dir);
  return [...new Set(run(root).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => resolve(l)))]
    .filter((d) => d !== root);
}

function npmLs(dir) {
  const args = ["ls", "--omit=dev", "--all", "--parseable"];
  // Under `npm run`, npm_execpath is npm's own script: run it with this Node (also on Windows).
  // Otherwise (or under npx, whose script it is then), the npm on the PATH.
  const cli = process.env.npm_execpath ?? "";
  const viaNode = /npm-cli\.[cm]?js$/.test(cli);
  const [cmd, cmdArgs] = viaNode ? [process.execPath, [cli, ...args]] : ["npm", args];
  try {
    return execFileSync(cmd, cmdArgs, { cwd: dir, encoding: "utf8", shell: !viaNode && process.platform === "win32" });
  } catch (e) {
    // npm ls exits with an error for problems such as an extraneous package, and still lists the tree
    if (e.stdout) return e.stdout;
    throw e;
  }
}

/** The licence of a package.json: its SPDX expression, or "" when it states none. */
export function licenceOf(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === "string") return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === "string" ? x : x.type)).filter(Boolean).join(" OR ");
  if (l && typeof l === "object") return l.type ?? "";
  return "";
}

/** Where a package's source is: its repository as a URL, else its homepage, else "". */
export function sourceOf(pkg) {
  let r = pkg.repository;
  if (r && typeof r === "object") r = r.url;
  if (typeof r === "string" && r) {
    r = r.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://")
      .replace(/^ssh:\/\/git@github\.com\//, "https://github.com/").replace(/^git@github\.com:/, "https://github.com/");
    if (/^github:/.test(r)) r = "https://github.com/" + r.slice(7);
    else if (/^[\w.-]+\/[\w.-]+$/.test(r)) r = "https://github.com/" + r;
    return r;
  }
  return typeof pkg.homepage === "string" ? pkg.homepage : "";
}

/** One entry per package (name and version), sorted by name. Throws if one states no licence. */
export function collect(dirs) {
  const seen = new Map();
  for (const dir of dirs) {
    const file = join(dir, "package.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (!pkg.name) continue;      // a nested package.json without a name ({"type": "module"}) isn't a package
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    const texts = readdirSync(dir).filter((f) => LICENCE_FILE.test(f)).sort()
      .map((f) => readFileSync(join(dir, f), "utf8").trim());
    seen.set(key, { name: pkg.name, version: pkg.version ?? "", licence: licenceOf(pkg), source: sourceOf(pkg), texts });
  }
  const entries = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const none = entries.filter((e) => !e.licence && e.texts.length === 0).map((e) => `${e.name}@${e.version}`);
  if (none.length) throw new Error(`no licence stated by: ${none.join(", ")}`);
  return entries;
}

/** The text of the file: a heading, then each package with its licence text. */
export function render(entries, what) {
  const rule = "=".repeat(78);
  const parts = [
    `Third-party software in ${what}`,
    "",
    `${what} includes the following open-source packages, each under its own licence.`,
    "Their copyright notices and licence texts follow.",
  ];
  for (const e of entries) {
    parts.push("", rule, `${e.name} ${e.version}`, `Licence: ${e.licence || "see the text below"}`);
    if (e.source) parts.push(`Source: ${e.source}`);
    parts.push("");
    parts.push(e.texts.length ? e.texts.join("\n\n" + "-".repeat(78) + "\n\n") : `(no licence file in the package; its licence is ${e.licence})`);
  }
  return parts.join("\n") + "\n";
}

export function main(args = process.argv.slice(2), run = npmLs) {
  if (args.length !== 2) {
    console.error("usage: node release/third_party_licenses.mjs PACKAGE_DIR OUT_FILE");
    return 2;
  }
  const [dir, out] = args;
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const entries = collect(dependencyDirs(dir, run));
  const what = pkg.name === "pysdstudio-mcp" ? "the PySDStudio MCP server" : "the PySDStudio web interface";
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, render(entries, what));
  console.log(`${out}: ${entries.length} packages`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
