// Small pure helpers shared by the shell and the panels.

/** A Julia identifier (Unicode letters allowed). */
export const isIdentifier = (s: string) => /^[\p{L}_][\p{L}\p{N}_!]*$/u.test(s);

/** Number, null for empty, undefined when not a number. Accepts Inf/-Inf/∞. */
export function parseNum(s: string): number | null | undefined {
  const t = s.trim();
  if (t === "") return null;
  if (/^[-+]?(Inf|∞)$/.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** "a, b c" → ["a", "b", "c"] (colons dropped). */
export function parseElements(s: string): string[] {
  return s.split(/[\s,]+/).map((x) => x.replace(/^:/, "").trim()).filter(Boolean);
}

/** Count error and warning diagnostics of the variables plus global ones. */
export function countDiagnostics(vars: Iterable<{ diagnostics?: { severity: string }[] }>, global: { severity: string }[] = []) {
  let errors = 0, warnings = 0;
  const add = (d: { severity: string }) => {
    if (d.severity === "error") errors++;
    else if (d.severity === "warning") warnings++;
  };
  for (const v of vars) (v.diagnostics ?? []).forEach(add);
  global.forEach(add);
  return { errors, warnings };
}
