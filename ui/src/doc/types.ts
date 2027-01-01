// The document and the operations: the contract with the engine (docs/src/dev/design.md §3–§5).
// Change only together with docs/src/dev/design.md and the Julia engine.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface Project {
  format: "pysdstudio/1";
  name: string;
  path: string | null;
  doc: ModelDoc;
  layout: Layout;
  version: number;
  dirty: boolean;
  /** "python": a model translated by Python PySD (a .py file); "mtk": by its ModelingToolkit
   *  backend (a .jl that builds a System). Both are opened read-only (design.md §8).
   *  Absent = "julia", a PySD.jl project. */
  backend?: "julia" | "python" | "mtk";
  /** a Python model's files: the .py, the .mdl/XMILE it was translated from (next to it, null when
   *  not there: then Convert converts the Python code), PySD's version, what the reader noticed */
  python?: { file: string; source: string | null; pysdVersion: string | null; notes: string[] };
  /** a ModelingToolkit model's files: the main .jl, all its files (the main one first, relative to
   *  the folder), the .mdl/XMILE it was translated from (null when not next to it), the packages
   *  it loads (needed to run it) */
  mtk?: { file: string; files: string[]; source: string | null; packages: string[] };
  /** only in the answer to Convert to PySD.jl (POST /api/project/convert): how it was converted */
  conversion?: Conversion;
}

/** How a Python PySD model was converted (design.md §8): from the .mdl/XMILE it was translated from
 *  ("source"), or from its Python code ("python"), with the variables left for the user to write in
 *  Julia (`attention`, each holding a python"…" placeholder with an error). */
export interface Conversion {
  from: "source" | "python";
  file: string;
  variables: number;
  attention: string[];
  notes?: string[];
}

/** Whether the project is read-only (a Python PySD model): only how it is drawn can change. */
export const isReadOnly = (p: Project | null | undefined): boolean => p?.backend === "python";

/** Whether the project is a ModelingToolkit model: edited in its own code (design.md §8). */
export const isMtk = (p: Project | null | undefined): boolean => p?.backend === "mtk";

/** Whether the project is in the code of another of PySD's backends (Python, ModelingToolkit):
 *  it converts to PySD.jl, and doesn't copy, paste or export to XMILE. */
export const isTranslated = (p: Project | null | undefined): boolean => isReadOnly(p) || isMtk(p);

/** Operations a read-only project accepts: they change how it is drawn, not the model. */
export const VIEW_OPS: ReadonlySet<string> = new Set(["layout", "setLenses", "setStories"]);

/** Operations a ModelingToolkit model takes besides those (the engine checks the rest of what they change). */
export const MTK_OPS: ReadonlySet<string> = new Set(["updateVariable", "addVariable", "deleteVariable", "renameVariable",
  "connectFlow", "disconnectFlow", "setTime"]);

/** The tools that draw what a ModelingToolkit model can take. */
export const MTK_TOOLS: ReadonlySet<string> = new Set(["select", "stock", "flow", "auxiliary", "parameter", "link"]);

export interface ModelDoc {
  time: TimeSettings;
  numerics: "julia" | "python";
  dimensions: Dimension[];
  units: CustomUnit[];
  inputs: Input[];
  components: Component[];
  variables: Variable[];
  code: CodeBlock[];
  /** each file's header comment, by file (the main file's: mainHeader), and the comment above the
   *  Model call: written back on save */
  headers?: Record<string, string>;
  mainHeader?: string;
  modelComment?: string;
  /** the order the main file includes its files in */
  includeOrder?: string[];
  /** engine-owned: the Model call as written, written back while unchanged */
  modelSource?: { text: string; written: string };
}

export interface TimeSettings {
  start: number | string;
  stop: number | string;
  dt: number | string;
  saveat: number | string;
  unit: string;
}

export interface Dimension {
  name: string;
  elements: string[];
  subrangeOf?: string;
  description?: string;
  /** the comment lines above it in dims.jl, written back on save */
  comment?: string;
}

export interface CustomUnit { symbol: string; name: string; definition: string }

export interface Input { name: string; file: string; sheet: string }

export interface Component {
  id: string;
  name: string | null;
  title?: string;
  /** Module path for the map's hierarchy, "/"-separated display names: "Climate", "Energy/Availability".
   *  DSL: `@equations title = "Carbon cycle" group = "Climate" begin`. Not a namespace. */
  group?: string;
  metadata: Record<string, Json>;
  file?: string;
  /** the comment lines above `x = @equations`, written back on save */
  comment?: string;
  /** the names its equations are for (connections: variable ids), in the order they were written */
  equationOrder?: string[];
}

export type VarKind = "stock" | "flow" | "auxiliary" | "initial" | "parameter" | "lookup" | "data";

export type Limits = [number | null, number | null] | [number | null, number | null, number];

export interface Part { selector: string; equation: string }

export interface Diagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  source: "parse" | "build" | "units" | "run";
}

export interface Variable {
  id: string;
  name: string;
  component: string;
  kind: VarKind;
  dims: string[];
  unit: string;
  title?: string;
  description?: string;
  limits?: Limits;
  nonnegative?: boolean;
  input?: boolean;
  output?: boolean;
  inputDefault?: string;
  extra?: Record<string, Json>;
  /** what is written above its declaration, and above each of its equations (by key: "x", "x(t₀)",
   *  "x[selector]"; a connection: the variable's id): comment lines, a blank line as an empty line
   *  (blank lines alone: that many newlines) */
  comment?: string;
  equationComments?: Record<string, string>;
  /** engine-owned: its declaration and equations as written, written back while unchanged */
  source?: { text: Record<string, Json>; written: Record<string, Json> };

  equation?: string;
  value?: string;
  rate?: string;
  inflows?: string[];
  outflows?: string[];
  initialValue?: string;
  parts?: Part[];

  // engine-owned
  deps?: string[];
  diagnostics?: Diagnostic[];
}

export interface CodeBlock { id: string; file: string; source: string }

// ---- layout ----------------------------------------------------------------

export interface Point { x: number; y: number }
export interface NodeLayout extends Point {
  w?: number; h?: number; region?: string;
  labelPos?: "top" | "bottom" | "left" | "right" | "center";
}
export interface FlowLayout { points: Point[] }
/** A point a link passes through, relative to its two ends: `t` along the line from the source's
 *  centre to the target's (0 = source, 1 = target), `n` to its left, both as fractions of that
 *  line's length. The link keeps its shape when either end moves. */
export interface Via { t: number; n: number }
/** `via`: points the link passes through, in order (then `bend` is not used). */
export interface LinkLayout { bend: number; via?: Via[] }
export interface Region extends Point {
  w: number; h: number; title: string; collapsed?: boolean; color?: string;
  /** key of the enclosing region: a module region "group:<path>" (nested modules nest too) */
  parent?: string;
}

export type LensQuery =
  | { kind: "neighbourhood"; of: string; up: number; down: number }
  /** `others`: also the other loops through ids[0] (the shortest few), drawn round the loop */
  | { kind: "loop"; ids: string[]; others?: boolean }
  | { kind: "path"; from: string; to: string }
  | { kind: "filter"; components?: string[]; kinds?: VarKind[]; unit?: string; text?: string; dims?: string[] };

export interface Lens { id: string; name: string; query: LensQuery }
export interface StoryStep { lens?: string; camera?: { x: number; y: number; zoom: number }; note?: string }
export interface Story { id: string; name: string; steps: StoryStep[] }

export interface Layout {
  format: "pysdstudio-layout/1";
  nodes: Record<string, NodeLayout>;
  flows: Record<string, FlowLayout>;
  clouds: Record<string, Point>;
  regions: Record<string, Region>;
  links: Record<string, LinkLayout>;
  lenses: Lens[];
  stories: Story[];
}

// ---- operations --------------------------------------------------------------

// ---- copy and paste: a model fragment (design §3.5) ------------------------------

/** What Copy puts on the clipboard (as JSON text) and the `paste` operation adds to a model.
 *  Ids and components are the source model's; the paste renames what clashes. */
export interface Fragment {
  format: "pysdstudio-fragment/1";
  /** the model it was copied from (information only) */
  model?: string;
  /** without deps/diagnostics; a stock lists only the flows copied with it */
  variables: Variable[];
  /** components copied whole (a selected region): pasted as new components */
  components: Component[];
  /** every dimension the variables use, subrange parents first */
  dimensions: Dimension[];
  /** custom units the variables' units name */
  units: CustomUnit[];
  /** keyed by source ids; a flow whose stock stayed behind has a cloud where the stock was */
  layout: {
    nodes: Record<string, NodeLayout>;
    flows: Record<string, FlowLayout>;
    clouds: Record<string, Point>;
    links: Record<string, LinkLayout>;
    regions: Record<string, Region>;
  };
}

/** The `paste` operation's answer (in `results` of POST /api/ops). */
export interface PasteResult {
  /** the new variables' ids, in the fragment's order */
  ids: string[];
  /** the new components' ids */
  components: string[];
  /** source id → new id, for the variables that got another id */
  renamed: Record<string, string>;
  /** what the user should know: names not in this model, dimensions/units kept, flows left out */
  notes: { severity: "warning" | "info"; message: string }[];
}

export type Op =
  | { op: "addVariable"; variable: Variable; layout?: NodeLayout }
  | { op: "updateVariable"; id: string; set: Partial<Omit<Variable, "id" | "deps" | "diagnostics">> }
  | { op: "deleteVariable"; id: string }
  | { op: "renameVariable"; id: string; newName: string }
  | { op: "connectFlow"; stock: string; flow: string; direction: "in" | "out" }
  | { op: "disconnectFlow"; stock: string; flow: string }
  | { op: "addComponent"; component: Component; region?: Region }
  | { op: "updateComponent"; id: string; set: Partial<Omit<Component, "id">> }
  | { op: "deleteComponent"; id: string; moveVariablesTo?: string }
  | { op: "moveToComponent"; ids: string[]; component: string }
  | { op: "setDimension"; dimension: Dimension }
  | { op: "deleteDimension"; name: string }
  | { op: "setInput"; input: Input }
  | { op: "deleteInput"; name: string }
  | { op: "setUnit"; unit: CustomUnit }
  | { op: "deleteUnit"; symbol: string }
  | { op: "setTime"; time: Partial<TimeSettings> }
  | { op: "setNumerics"; numerics: "julia" | "python" }
  | { op: "setCode"; block: CodeBlock }
  | { op: "deleteCode"; id: string }
  | {
      op: "layout";
      /** positions computed for nodes that had none: not an edit (keeps `dirty`, no undo) */
      auto?: boolean;
      set: {
        nodes?: Record<string, NodeLayout | null>;
        flows?: Record<string, FlowLayout | null>;
        clouds?: Record<string, Point | null>;
        regions?: Record<string, Region | null>;
        links?: Record<string, LinkLayout | null>;
      };
    }
  | { op: "setLenses"; lenses: Lens[] }
  | { op: "setStories"; stories: Story[] }
  /** components without a group whose titles start with a module ("CLIMATE-Carbon cycle"): group + title from it (§3.4) */
  | { op: "groupByTitlePrefix"; seps?: string[] }
  /** add a fragment: variables go to `component` (default the first; a copied component's to a new one),
   *  their nodes to layout `region` (a view region) when given; the fragment's centre lands on `at`
   *  (default: 40 px right and down of where it was). Answers a PasteResult. */
  | { op: "paste"; fragment: Fragment; component?: string; region?: string; at?: Point };

/** The answer of POST /api/ops. `results`: one entry per operation (null for most), present when an
 *  operation answers something (`paste`: a PasteResult). */
export interface OpsAnswer { version: number; applied: Op[]; patch: Patch; results?: (PasteResult | null)[] }

// ---- API answers ---------------------------------------------------------------

export interface FunctionInfo { name: string; signature: string; doc: string; aka?: string; category: string }

export type RunStatus = "queued" | "running" | "done" | "error" | "cancelled" | "deleted";   // "deleted": only in run events
export interface RunRecord {
  id: string; name: string; status: RunStatus; createdAt: string;
  params: Record<string, number | number[]>; error?: string; seconds?: number;
  times?: number;       // done: how many saved times
  elements?: number;    // done: values per saved time (every element of every name with values)
  backend?: "julia" | "python" | "mtk";   // who ran it: PySD.jl, Python PySD (a Python model), or a ModelingToolkit model's run_model
  // running: how far it has got
  startedAt?: string;   // when it started (UTC, ISO)
  phase?: "building" | "starting" | "stepping";   // PySD.jl models: building the model, its first step (mostly compiling), the steps
  progress?: number;    // stepping: the fraction of the time span done, 0–1
  at?: number;          // stepping: the time reached
  cancelling?: boolean; // asked to stop, not stopped yet
}
export interface RunVariables { variables: { id: string; dims: string[]; elements: string[] }[] }
export interface Series { time: number[]; series: Record<string, Record<string, number[]>> }

/** What an operation changed: the new state of everything it touched (null = deleted).
 *  Clients merge it into their copy; they never re-implement the operations. */
export interface Patch {
  variables?: Record<string, Variable | null>;
  components?: Record<string, Component | null>;
  dimensions?: Record<string, Dimension | null>;
  inputs?: Record<string, Input | null>;
  units?: Record<string, CustomUnit | null>;
  code?: Record<string, CodeBlock | null>;
  time?: TimeSettings;
  numerics?: "julia" | "python";
  layout?: {
    nodes?: Record<string, NodeLayout | null>;
    flows?: Record<string, FlowLayout | null>;
    clouds?: Record<string, Point | null>;
    regions?: Record<string, Region | null>;
    links?: Record<string, LinkLayout | null>;
  };
  lenses?: Lens[];
  stories?: Story[];
  dirty?: boolean;
  /** after a save: the folder and (Save as a new name) the model name */
  path?: string;
  name?: string;
}

export type ServerEvent =
  | { type: "ops"; ops: Op[]; version: number; by: string; patch: Patch }
  /** the open project was replaced (open/import/new): fetch it with GET /api/project */
  | { type: "project"; version: number; name: string; path: string | null; by: string }
  | { type: "diagnostics"; diagnostics: Record<string, Diagnostic[]>; global: Diagnostic[] }
  | { type: "run"; run: RunRecord }
  /** every 15 s: the stream is alive; `version` = the project's, to spot missed events */
  | { type: "ping"; version: number };
