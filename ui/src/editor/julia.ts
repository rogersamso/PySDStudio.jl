// Julia highlighting for CodeMirror (legacy julia mode) with theme colours from index.css.
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { julia as juliaMode } from "@codemirror/legacy-modes/mode/julia";
import { tags as t } from "@lezer/highlight";
import { EditorView } from "@codemirror/view";

export const juliaLanguage = StreamLanguage.define(juliaMode);

export const juliaHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: t.keyword, color: "var(--hl-keyword)", fontWeight: "600" },
  { tag: [t.number, t.bool], color: "var(--hl-number)" },
  { tag: [t.string, t.special(t.string)], color: "var(--hl-string)" },
  { tag: t.comment, color: "var(--hl-comment)", fontStyle: "italic" },
  { tag: [t.operator, t.punctuation], color: "var(--hl-operator)" },
  { tag: [t.atom, t.special(t.variableName)], color: "var(--hl-atom)" },
  { tag: [t.standard(t.variableName), t.function(t.variableName)], color: "var(--hl-builtin)" },
  { tag: t.definition(t.variableName), color: "var(--hl-def)" },
  { tag: t.meta, color: "var(--hl-atom)" },
]));

/** Base editor look: matches the inputs of the panels. */
export const editorTheme = EditorView.theme({
  "&": { fontSize: "12.5px", backgroundColor: "var(--input-bg)", color: "var(--fg)", borderRadius: "5px",
    border: "1px solid var(--line)" },
  "&.cm-focused": { outline: "none", borderColor: "var(--accent)", boxShadow: "0 0 0 2px var(--accent-soft)" },
  ".cm-content": { fontFamily: "var(--mono)", padding: "4px 0", caretColor: "var(--fg)" },
  ".cm-line": { padding: "0 6px" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.5" },
  ".cm-placeholder": { color: "var(--muted)" },
  ".cm-gutters": { backgroundColor: "var(--panel-2)", color: "var(--muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "var(--accent-soft) !important" },
  ".cm-tooltip": { backgroundColor: "var(--panel)", border: "1px solid var(--line)", borderRadius: "6px",
    boxShadow: "var(--shadow)", color: "var(--fg)" },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--mono)", fontSize: "12px", maxHeight: "16em" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "white" },
  ".cm-tooltip-autocomplete > ul > li": { display: "flex", maxWidth: "380px" },
  ".cm-completionLabel": { flex: "none" },
  ".cm-completionDetail": { color: "var(--muted)", fontStyle: "normal", marginLeft: "0.8em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1", minWidth: "0" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail": { color: "#e8eefc" },
  ".cm-completionInfo": { fontFamily: "var(--sans)", fontSize: "12px", maxWidth: "320px", padding: "6px 8px" },
  ".cm-diagnostic": { fontFamily: "var(--sans)", fontSize: "12px" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--error)", textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: "underline wavy var(--warn)", textUnderlineOffset: "3px" },
});
