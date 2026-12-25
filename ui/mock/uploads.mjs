// The mock engine's uploads and project .zip (the engine's src/files.jl, roughly): files land in
// $HOME/.pysdstudio/uploads/<batch>/ with the engine's checks on names, types and size; opening
// an upload reads a `.project.json` twin of its model when there is one, else the mock's fixture
// under the model's name (the mock can't translate or unpack). The .zip it serves is a real one
// (stored, not compressed) of the generated files and the layout.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const MODEL = /\.(mdl|xmile|stmx|itmx|xml)$/i;
const EXTENSIONS = [".mdl", ".xmile", ".stmx", ".itmx", ".xml", ".xlsx", ".xlsm", ".xls", ".csv", ".tab", ".tsv", ".txt",
  ".dat", ".nc", ".jl", ".toml", ".zip", ".py", ".studio.json", ".json"];

const ext = (n) => { n = n.toLowerCase(); if (n.endsWith(".studio.json")) return ".studio.json"; const i = n.lastIndexOf("."); return i < 0 ? "" : n.slice(i); };

/** The parts of a relative path, or null when it could leave its folder. */
function parts(name) {
  const n = name.replace(/\\/g, "/");
  if (!n || n.startsWith("/") || /^[A-Za-z]:/.test(n)) return null;
  const ps = n.split("/").filter(Boolean);
  // eslint-disable-next-line no-control-regex -- control characters are what it refuses
  if (!ps.length || ps.some((p) => p === "." || p === ".." || /[\x00-\x1f:*?"<>|]/.test(p))) return null;
  return ps;
}

function walk(dir, rel = "") {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.name.startsWith(".") ? [] : e.isDirectory() ? walk(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]);
}

function zipStored(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text), nm = Buffer.from(name), crc = zlib.crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    local.push(h, nm, data); central.push(c, nm);
    offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

export function makeUploads({ fixture, send }) {
  const workspace = () => path.join(process.env.HOME ?? "/tmp", ".pysdstudio", "uploads");
  const limit = Number(process.env.MOCK_UPLOAD_LIMIT ?? 2 ** 20);
  return {
    info: () => ({ workspace: workspace(), limit, extensions: EXTENSIONS }),
    upload(req, res, url, raw) {
      const name = url.searchParams.get("name") ?? "";
      const ps = parts(name);
      if (!ps) return send(res, 400, { error: `unsafe file name: ${JSON.stringify(name)}` });
      if (!EXTENSIONS.includes(ext(ps.at(-1)))) return send(res, 415, { error: `${ps.at(-1)}: not a file type the editor uploads` });
      if (raw.length > limit) return send(res, 413, { error: `${ps.at(-1)} is too large` });
      let batch = url.searchParams.get("batch");
      if (batch && !/^[0-9a-f]{16}$/.test(batch)) return send(res, 400, { error: "not an upload batch" });
      batch ||= crypto.randomBytes(8).toString("hex");
      const dir = path.join(workspace(), batch);
      fs.mkdirSync(path.join(dir, ...ps.slice(0, -1)), { recursive: true });
      fs.writeFileSync(path.join(dir, ...ps), raw);
      send(res, 200, { batch, folder: dir, files: [ps.join("/")], skipped: [] });
    },
    open({ batch, file }) {
      const dir = path.join(workspace(), String(batch ?? ""));
      if (!/^[0-9a-f]{16}$/.test(batch ?? "") || !fs.existsSync(dir)) return { status: 404, error: `no upload ${batch}` };
      const files = walk(dir);
      let target = file;
      if (!target) {
        const models = files.filter((f) => MODEL.test(f) || f.endsWith(".zip") || f.endsWith(".jl"));
        if (models.length > 1 && models.every((f) => MODEL.test(f)))
          return { status: 400, error: "the upload holds several models: choose one", details: models };
        target = models[0];
      }
      if (!target) return { status: 400, error: "no model in the upload" };
      const twin = path.join(dir, target.replace(/\.(jl|mdl|xmile|stmx|itmx|xml|zip)$/i, ".project.json"));
      const next = JSON.parse(fs.readFileSync(fs.existsSync(twin) ? twin : fixture, "utf8"));
      const stem = path.basename(target).replace(/\.[^.]+$/, "");
      if (/^[A-Za-z_]\w*$/.test(stem)) next.name = stem;
      next.path = path.join(dir, ".import", stem);
      next.dirty = MODEL.test(target);
      return { project: next };
    },
    zip: (project, files) => zipStored([
      ...Object.entries(files).map(([rel, text]) => [`${project.name}/${rel}`, text]),
      [`${project.name}/${project.name}.studio.json`, JSON.stringify(project.layout, null, 2)],
    ]),
  };
}
