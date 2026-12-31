// A one-expression Julia editor: highlighting, completion, Unicode helpers, live check of names.
// Enter or leaving the editor commits (onCommit), Esc reverts, Shift+Enter adds a line,
// Ctrl/Cmd+Enter commits and runs the model (as the Run button; CodeMirror's own Mod-Enter,
// "insert blank line", would swallow the key otherwise).
import { useEffect, useRef } from "react";
import { EditorState, Prec, Compartment } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder, lineNumbers, tooltips } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands";
import { autocompletion, acceptCompletion, completionStatus, startCompletion } from "@codemirror/autocomplete";
import { linter, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { bracketMatching } from "@codemirror/language";
import { api } from "../api/client";
import { useProject, useReadOnly, whenSent } from "../store/project";
import { isMtk } from "../doc/types";
import { startRun } from "../results/actions";
import { juliaLanguage, juliaHighlight, editorTheme } from "./julia";
import { equationCompletions, refName, type EditorScope } from "./completions";
import { LATEX } from "./unicode";
import { useFunctions } from "./functions";
import { setActiveEditor, insertText } from "./active";
import { usePendingRef } from "./insertRef";

export interface EquationEditorProps {
  value: string;
  onCommit?: (text: string) => void;
  /** Component.id of the variable being edited: decides how other variables are written. */
  component?: string;
  /** The variable being edited (excluded from completion; target of link insertion). */
  varId?: string;
  placeholder?: string;
  /** Check names with the engine (api.exprDeps). Default true. */
  lint?: boolean;
  /** Insert references drawn as links on the canvas into this editor. */
  acceptRefs?: boolean;
  /** Ctrl/Cmd+Enter: what runs after the commit. Default: a run of the model (startRun). */
  onRun?: () => void;
  /** A code editor: many lines, Enter = newline, Ctrl+Enter (commit and run) or blur commits, line numbers. */
  code?: boolean;
  readOnly?: boolean;
  ariaLabel?: string;
  minHeight?: string;
}

/** Replace a complete LaTeX escape before the cursor (`\Delta` + Tab → Δ). */
function latexTab(view: EditorView): boolean {
  const { from, empty } = view.state.selection.main;
  if (!empty) return false;
  const line = view.state.doc.lineAt(from);
  const m = /\\[\^_]?[A-Za-z0-9]+$/.exec(line.text.slice(0, from - line.from));
  if (!m || !LATEX[m[0]]) return false;
  view.dispatch({ changes: { from: from - m[0].length, to: from, insert: LATEX[m[0]] } });
  return true;
}

export function EquationEditor(given: EquationEditorProps) {
  // a read-only model (Python PySD): every editor shows its text, none edits; its expressions are
  // Python, so the engine's (Julia) name check is off too. A ModelingToolkit model's are its code's:
  // the engine checks them with the model (Problems), not as DSL
  const readOnlyModel = useReadOnly();
  const mtk = useProject((s) => isMtk(s.project));
  const props = readOnlyModel ? { ...given, readOnly: true, lint: false } : mtk ? { ...given, lint: false } : given;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const committed = useRef(props.value);
  const latest = useRef(props);
  latest.current = props;
  const ro = useRef(new Compartment());

  useEffect(() => { useFunctions.getState().load(); }, []);

  useEffect(() => {
    let alive = true;
    const commit = (v: EditorView) => {
      const text = v.state.doc.toString();
      if (text !== committed.current) {
        committed.current = text;
        latest.current.onCommit?.(text);
      }
    };
    const revert = (v: EditorView) => {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: committed.current } });
      v.contentDOM.blur();
      return true;
    };
    // Ctrl+Enter: commit, wait until the engine has the edit, then run
    const commitAndRun = (v: EditorView) => {
      if (latest.current.readOnly) return false;
      commit(v);
      void whenSent().then(() => { if (latest.current.onRun) latest.current.onRun(); else void startRun(); });
      return true;
    };
    const scope = (): EditorScope => ({ component: latest.current.component, varId: latest.current.varId });
    const code = !!props.code;
    const keys = keymap.of([
      { key: "Mod-Enter", run: commitAndRun },
      ...(code
        ? []
        : [
            { key: "Enter", run: (v: EditorView) => { commit(v); return true; } },
            { key: "Shift-Enter", run: insertNewlineAndIndent },
          ]),
      { key: "Escape", run: revert },
      { key: "Tab", run: (v: EditorView) => latexTab(v) || (completionStatus(v.state) === "active" && acceptCompletion(v)) },
      { key: "Ctrl-Space", run: startCompletion },
    ]);
    const lintExt = props.lint === false ? [] : [linter(async (v): Promise<CmDiagnostic[]> => {
      const text = v.state.doc.toString();
      if (!text.trim()) return [];
      try {
        const r = await api.exprDeps(text, latest.current.component);
        if (v.state.doc.toString() !== text) return [];
        const out: CmDiagnostic[] = [];
        if (r.error) out.push({ from: 0, to: text.length, severity: "error", message: r.error });
        for (const name of r.unknown) {
          const re = new RegExp(`(?<![\\w.À-￿])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\wÀ-￿])`, "g");
          for (const m of text.matchAll(re)) {
            out.push({ from: m.index!, to: m.index! + name.length, severity: "error", message: `Unknown name: ${name}` });
          }
        }
        return out;
      } catch {
        return [];
      }
    }, { delay: 400 })];
    const state = EditorState.create({
      doc: props.value,
      extensions: [
        Prec.high(keys),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        juliaLanguage, juliaHighlight, editorTheme, bracketMatching(),
        // tooltips in <body>: the side panel scrolls and would clip them
        tooltips({ parent: document.body, position: "fixed" }),
        autocompletion({ override: [equationCompletions(scope)], icons: false, activateOnTypingDelay: 50 }),
        ...lintExt,
        EditorView.lineWrapping,
        ...(code ? [lineNumbers()] : []),
        ro.current.of([EditorState.readOnly.of(!!props.readOnly), EditorView.editable.of(!props.readOnly)]),
        cmPlaceholder(props.placeholder ?? ""),
        EditorView.contentAttributes.of({ "aria-label": props.ariaLabel ?? "equation", spellcheck: "false" }),
        EditorView.domEventHandlers({
          focus: (_e, v) => { setActiveEditor(v, latest.current.varId ?? null); },
          blur: (_e, v) => {
            // clicking an item of the completion list blurs for a moment: commit only if focus really left
            // (a view already destroyed committed what it held when it went, see below)
            setTimeout(() => { if (alive && !v.hasFocus && !latest.current.readOnly) commit(v); }, 120);
          },
        }),
        EditorView.theme({ "&": { minHeight: props.minHeight ?? (code ? "8em" : "auto") } }),
      ],
    });
    const v = new EditorView({ state, parent: host.current! });
    view.current = v;
    // going away (another variable selected, the panel closed) commits what was typed, at once:
    // a commit from a destroyed view later could send text older than what came after it
    return () => {
      alive = false;
      if (!latest.current.readOnly) commit(v);
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.code]);

  // follow the value from outside (engine patches, undo) unless the user is typing
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const cur = v.state.doc.toString();
    if (props.value !== committed.current && (!v.hasFocus || cur === committed.current)) {
      v.dispatch({ changes: { from: 0, to: cur.length, insert: props.value } });
    }
    committed.current = props.value;
  }, [props.value]);

  useEffect(() => {
    view.current?.dispatch({ effects: ro.current.reconfigure([EditorState.readOnly.of(!!props.readOnly), EditorView.editable.of(!props.readOnly)]) });
  }, [props.readOnly]);

  // a link drawn on the canvas into this variable
  const pending = usePendingRef((s) => s.pending);
  useEffect(() => {
    if (!props.acceptRefs || !pending || pending.target !== props.varId || !view.current) return;
    // one link, one insertion: an effect run again for the same link (a remount) leaves it
    if (usePendingRef.getState().pending?.seq !== pending.seq) return;
    const ref = useProject.getState().vars.get(pending.ref);
    usePendingRef.getState().clear();
    if (!ref) return;
    const v = view.current;
    v.focus();
    if (!v.state.doc.toString().includes(refName(ref, props.component))) {
      v.dispatch({ selection: { anchor: v.state.doc.length } });
      insertText(v, refName(ref, props.component));
      // a drawn link is an edit of its own: send it now (the map shows the link, the next link
      // doesn't wait for this one); the cursor stays, to go on typing
      const text = v.state.doc.toString();
      if (text !== committed.current) {
        committed.current = text;
        latest.current.onCommit?.(text);
      }
    }
  }, [pending, props.acceptRefs, props.varId, props.component]);

  return <div ref={host} className={"eq-editor" + (props.code ? " eq-code" : "")} />;
}
