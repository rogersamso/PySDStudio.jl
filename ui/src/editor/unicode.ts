// Unicode input as Julia users know it: `\Delta<Tab>` → Δ, `\_0` → ₀, plus shortcuts for the DSL's names.

export const LATEX: Record<string, string> = {
  "\\partial": "∂", "\\Delta": "Δ", "\\delta": "δ", "\\tau": "τ", "\\alpha": "α", "\\beta": "β", "\\gamma": "γ",
  "\\Gamma": "Γ", "\\epsilon": "ϵ", "\\varepsilon": "ε", "\\lambda": "λ", "\\mu": "μ", "\\sigma": "σ", "\\Sigma": "Σ",
  "\\theta": "θ", "\\rho": "ρ", "\\phi": "ϕ", "\\omega": "ω", "\\Omega": "Ω", "\\pi": "π", "\\eta": "η", "\\kappa": "κ",
  "\\nu": "ν", "\\xi": "ξ", "\\chi": "χ", "\\psi": "ψ", "\\zeta": "ζ",
  "\\le": "≤", "\\leq": "≤", "\\ge": "≥", "\\geq": "≥", "\\ne": "≠", "\\neq": "≠", "\\approx": "≈",
  "\\in": "∈", "\\notin": "∉", "\\cdot": "⋅", "\\times": "×", "\\div": "÷", "\\infty": "∞", "\\sqrt": "√",
  "\\degree": "°", "\\circ": "∘", "\\to": "→", "\\euler": "ℯ",
  "\\_0": "₀", "\\_1": "₁", "\\_2": "₂", "\\_3": "₃", "\\_4": "₄", "\\_5": "₅", "\\_6": "₆", "\\_7": "₇",
  "\\_8": "₈", "\\_9": "₉", "\\_i": "ᵢ", "\\_n": "ₙ", "\\_t": "ₜ",
  "\\^0": "⁰", "\\^1": "¹", "\\^2": "²", "\\^3": "³", "\\^n": "ⁿ",
};

/** DSL names typed in ASCII, offered as their Unicode form (word → replacement, label). */
export const DSL_ALIASES: { word: string; apply: string; detail: string }[] = [
  { word: "t0", apply: "t₀", detail: "initial time" },
  { word: "dt", apply: "Δt", detail: "time step" },
  { word: "Dt", apply: "Δt", detail: "time step" },
  { word: "partial", apply: "∂t", detail: "time derivative" },
  { word: "tau", apply: "τ", detail: "Greek tau" },
];

/** The LaTeX-like escape ending at pos (e.g. "\\Del"), or null. */
export function latexTokenAt(text: string, pos = text.length): { from: number; word: string } | null {
  const m = /\\[\^_]?[A-Za-z0-9]*$/.exec(text.slice(0, pos));
  return m ? { from: pos - m[0].length, word: m[0] } : null;
}

/** Completions for a LaTeX escape prefix. */
export function completeLatex(word: string): { name: string; char: string }[] {
  return Object.entries(LATEX).filter(([k]) => k.startsWith(word)).map(([name, char]) => ({ name, char }))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
}
