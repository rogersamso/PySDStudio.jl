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
}

export interface ModelDoc {
  time: TimeSettings;
  numerics: "julia" | "python";
  dimensions: Dimension[];
  units: CustomUnit[];
  inputs: Input[];
  components: Component[];
  variables: Variable[];
  code: CodeBlock[];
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
export interface LinkLayout { bend: number }
export interface Region extends Point {
  w: number; h: number; title: string; collapsed?: boolean; color?: string;
  /** key of the enclosing region: a module region "group:<path>" (nested modules nest too) */
  parent?: string;
}

export type LensQuery =
  | { kind: "neighbourhood"; of: string; up: number; down: number }
  | { kind: "loop"; ids: string[] }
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
  | { op: "groupByTitlePrefix"; seps?: string[] };

// ---- API answers ---------------------------------------------------------------

export interface FunctionInfo { name: string; signature: string; doc: string; aka?: string; category: string }

export type RunStatus = "queued" | "running" | "done" | "error" | "deleted";   // "deleted": only in run events
export interface RunRecord {
  id: string; name: string; status: RunStatus; createdAt: string;
  params: Record<string, number | number[]>; error?: string; seconds?: number;
  times?: number;       // done: how many saved times
  elements?: number;    // done: values per saved time (every element of every name with values)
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
