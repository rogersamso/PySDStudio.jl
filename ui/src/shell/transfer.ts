// Upload from this device / download to it: for a browser on another machine than the engine
// (a tablet reaching a laptop's engine), where the file dialogs only browse the engine's disk.
// Files go to the engine's upload workspace (docs/src/dev/design.md §5 "Uploads and downloads")
// and open or import from there; the project downloads as a .zip, run results as CSV/Excel.
import { create } from "zustand";
import { api, ApiError, type FilesInfo } from "../api/client";
import { useCanvas } from "../canvas/state";
import { useProject } from "../store/project";
import { useUi } from "./ui";

/** A file picked or dropped, with its path inside a picked/dropped folder (else its name). */
export interface Picked { file: File; path: string }

export type TransferMode = "upload" | "download" | null;

interface TransferState {
  mode: TransferMode;
  /** files dropped on the window before the upload dialog opened */
  dropped: Picked[];
  open: (mode: TransferMode, dropped?: Picked[]) => void;
}

export const useTransfer = create<TransferState>((set) => ({
  mode: null,
  dropped: [],
  open: (mode, dropped = []) => set({ mode, dropped }),
}));

/** The engine's list, for when /api/files/info can't be asked (the checks are the engine's anyway). */
export const DEFAULT_INFO: FilesInfo = {
  workspace: "", limit: 100 * 2 ** 20,
  extensions: [".mdl", ".xmile", ".stmx", ".itmx", ".xml", ".xlsx", ".xlsm", ".xls", ".csv", ".tab", ".tsv", ".txt",
    ".dat", ".nc", ".jl", ".toml", ".zip", ".py", ".studio.json", ".json"],
};

const MODEL = /\.(mdl|xmile|stmx|itmx|xml)$/i;
const DATA = /\.(xlsx|xlsm|xls|csv|tab|tsv|txt|dat|nc)$/i;
/** Files that make (part of) a model: a model to import, DSL files, a .zip of a project. */
const OPENS = /\.(mdl|xmile|stmx|itmx|xml|jl|zip|py)$/i;

export const isModelFile = (p: string) => MODEL.test(p);
export const isDataFile = (p: string) => DATA.test(p);

function extOf(path: string) {
  const n = path.toLowerCase();
  if (n.endsWith(".studio.json")) return ".studio.json";
  const base = n.slice(n.lastIndexOf("/") + 1);
  if (n.endsWith(".json")) return (base.startsWith("_subscripts_") || base === "_modules.json") ? ".json" : ".other-json";
  const i = n.lastIndexOf(".");
  return i < 0 ? "" : n.slice(i);
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 2 ** 20) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 2 ** 20).toFixed(1)} MB`;
}

/** Hidden files and folders (.DS_Store, .git/) and a Mac's __MACOSX/ never go. */
const hidden = (path: string) => path.split("/").some((p) => p.startsWith(".") || p === "__MACOSX");

/** What of `files` can go: the rest with the reason (a type the engine refuses, too large, hidden). */
export function sortOut(files: Picked[], info: FilesInfo): { ok: Picked[]; refused: { path: string; why: string }[] } {
  const ok: Picked[] = [], refused: { path: string; why: string }[] = [];
  for (const f of files) {
    if (hidden(f.path)) continue;                                // left out silently, as the engine does in a .zip
    if (!info.extensions.includes(extOf(f.path))) refused.push({ path: f.path, why: "not a model, DSL or data file" });
    else if (f.file.size > info.limit) refused.push({ path: f.path, why: `larger than ${formatSize(info.limit)}` });
    else ok.push(f);
  }
  return { ok, refused };
}

/** Whether these files make a model to open (else they are data files only). */
export const opensModel = (files: Picked[]) => files.some((f) => OPENS.test(f.path));

/** Whether `path` is in the folder `dir`. */
export const inside = (path: string | null | undefined, dir: string) =>
  !!path && !!dir && (path === dir || path.startsWith(dir.endsWith("/") ? dir : dir + "/"));

export type UploadResult =
  | { kind: "opened"; name: string }
  | { kind: "choose"; batch: string; choices: string[]; message: string }
  | { kind: "data"; folder: string; files: string[]; intoProject: boolean };

/**
 * Send `files` one by one (`progress(i, path)` before each). A model or project (an .mdl or
 * XMILE file, DSL files, a .zip) goes into one new upload and then opens; when the upload holds
 * several, the result lists them to `choose` from (then `openUploaded(batch, choice)`). Data
 * files alone go into the open project's folder when it is an uploaded one, else into an upload
 * of their own, whose folder the result names.
 */
export async function uploadFiles(files: Picked[], info: FilesInfo, progress?: (i: number, path: string) => void): Promise<UploadResult> {
  if (!files.length) throw new Error("no file to upload");
  const model = opensModel(files);
  const project = useProject.getState().project;
  const intoProject = !model && inside(project?.path, info.workspace) && files.every((f) => isDataFile(f.path));
  let batch: string | undefined;
  let folder = "";
  const written: string[] = [];
  for (const [i, f] of files.entries()) {
    progress?.(i, f.path);
    const r = await api.upload(f.file, f.path, intoProject ? { into: "project" } : { batch });
    batch = r.batch ?? undefined;
    folder = r.folder;
    written.push(...r.files);
  }
  if (!model) return { kind: "data", folder, files: written, intoProject };
  return openUploaded(batch!, undefined, files.some((f) => isModelFile(f.path)));
}

/** Open what upload `batch` holds (`file`: the one chosen); `imported`: tidy the diagram once. */
export async function openUploaded(batch: string, file?: string, imported = file ? isModelFile(file) : false): Promise<UploadResult> {
  try {
    const p = await api.openUpload(batch, file);
    if (imported) useCanvas.getState().setTidyAfterImport(true);
    useProject.getState().load(p);
    return { kind: "opened", name: p.name };
  } catch (e) {
    if (e instanceof ApiError && e.status === 400 && Array.isArray(e.details) && e.details.length > 1)
      return { kind: "choose", batch, choices: e.details as string[], message: e.message };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// dropped files and folders

interface Entry {
  isFile: boolean; isDirectory: boolean; name: string; fullPath?: string;
  file?: (ok: (f: File) => void, err: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (es: Entry[]) => void, err: (e: unknown) => void) => void };
}

async function walk(entry: Entry, prefix: string, out: Picked[]) {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((ok, err) => entry.file!(ok, err));
    out.push({ file, path });
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries answers in pieces (100 at a time in Chromium) until an empty one
    for (;;) {
      const batch = await new Promise<Entry[]>((ok, err) => reader.readEntries(ok, err));
      if (!batch.length) break;
      for (const e of batch) await walk(e, path, out);
    }
  }
}

/** The files of a drop, the files of dropped folders included (with their paths in the folder). */
export async function droppedFiles(dt: DataTransfer): Promise<Picked[]> {
  const items = Array.from(dt.items ?? []);
  const entries = items.map((i) => (i.kind === "file" && "webkitGetAsEntry" in i ? (i.webkitGetAsEntry() as Entry | null) : null));
  if (entries.length && entries.every((e) => e)) {
    const out: Picked[] = [];
    for (const e of entries) await walk(e!, "", out);
    return out;
  }
  return Array.from(dt.files ?? []).map((file) => ({ file, path: file.name }));
}

/** Files from an <input type="file"> (a folder picker gives each file's path in the folder). */
export const pickedFiles = (list: FileList | null): Picked[] =>
  Array.from(list ?? []).map((file) => ({ file, path: file.webkitRelativePath || file.name }));

const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types ?? []).includes("Files");

/**
 * Files dropped anywhere on the page open the upload dialog with them (when no other dialog is
 * open; the upload dialog takes drops itself). Returns the uninstaller.
 */
export function installDropUpload(): () => void {
  const over = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();                                      // or the browser opens the file itself
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (useTransfer.getState().mode || useUi.getState().dialog) return;
    void droppedFiles(e.dataTransfer!).then((files) => { if (files.length) useTransfer.getState().open("upload", files); });
  };
  window.addEventListener("dragover", over);
  window.addEventListener("drop", drop);
  return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
}
