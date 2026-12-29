// The comments written above a variable's declaration and equations, as the inspector edits them.
//
// The document keeps what is written above each item (a "leading text", docs/src/dev/design.md
// §3.2): comment lines ("# …"), a blank line as an empty line, blank lines alone as that many
// newlines. The inspector shows the comment as plain text, without the "#", and keeps the blank
// lines around it as they were.

import type { Variable } from "../../doc/types";

interface Leading { before: string[]; body: string[]; after: string[] }

/** A leading text in three parts: the blank lines above the comment, its lines, those below it. */
function split(text: string | undefined): Leading {
  if (!text) return { before: [], body: [], after: [] };
  if (!text.includes("#")) return { before: Array(text.split("\n").length - 1).fill(""), body: [], after: [] };
  const lines = text.split("\n");
  const first = lines.findIndex((l) => l.startsWith("#"));
  let last = lines.length - 1;
  while (!lines[last].startsWith("#")) last--;
  return { before: lines.slice(0, first), body: lines.slice(first, last + 1), after: lines.slice(last + 1) };
}

/** The comment of a leading text as plain text: "# a\n#\n# b" → "a\n\nb" (blank lines inside: empty). */
export function commentText(text: string | undefined): string {
  return split(text).body.map((l) => l.replace(/^# ?/, "")).join("\n");
}

/**
 * A leading text with its comment replaced by `plain` (each line written "# line", an empty one
 * "#"), the blank lines around it kept. Undefined when nothing is left: the editor's spacing.
 */
export function withComment(text: string | undefined, plain: string): string | undefined {
  const { before, after } = split(text);
  const body = plain.replace(/\s+$/, "") === "" ? [] : plain.replace(/\s+$/, "").split("\n").map((l) => (l.trim() ? "# " + l.trimEnd() : "#"));
  if (body.length === 0) {
    const blanks = before.length + after.length;
    return blanks ? "\n".repeat(blanks) : undefined;
  }
  return [...before, ...body, ...after].join("\n");
}

/** A variable's equations as the engine keys them: what it writes for it, and what each one is. */
export function equationKeys(v: Variable, namedComponent: boolean): { key: string; label: string }[] {
  const n = v.name;
  const out: { key: string; label: string }[] = [];
  const parts = v.parts ?? [];
  if (v.kind === "stock") {
    if (parts.length) parts.forEach((p) => out.push({ key: `${n}[${p.selector}]`, label: `its rate for [${p.selector}]` }));
    else out.push({ key: n, label: "its rate" });
    if (v.initialValue?.trim()) out.push({ key: `${n}(t₀)`, label: "its initial value" });
  } else if (!["parameter", "lookup", "data"].includes(v.kind)) {
    if (namedComponent && v.input) {
      if (v.equation?.trim()) out.push({ key: v.id, label: "its connection" });
    } else if (v.equation?.trim()) out.push({ key: n, label: "its equation" });
    parts.forEach((p) => out.push({ key: `${n}[${p.selector}]`, label: `its equation for [${p.selector}]` }));
  }
  // (comments kept for equations it no longer writes: shown, so they can be removed)
  for (const k of Object.keys(v.equationComments ?? {})) {
    if (!out.some((e) => e.key === k)) out.push({ key: k, label: k });
  }
  return out;
}
