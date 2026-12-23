// Templates for the "Insert" menu: operators with memory, switches in time, arrays…
// Text uses CodeMirror snippet fields: ${name} is a placeholder the user tabs through.

export interface Template {
  label: string;
  fn: string;          // function name for help from api.functions (or a pseudo-name)
  category: "memory" | "time" | "random" | "logic" | "arrays" | "lookup";
  snippet: string;
  help: string;        // fallback help when the engine doesn't know fn
}

export const TEMPLATES: Template[] = [
  // memory as a stock
  { label: "smooth", fn: "smooth", category: "memory", snippet: "smooth(${input}, ${τ})", help: "First-order smooth (SMOOTH): closes 1/τ of the gap each time unit." },
  { label: "smooth with init", fn: "smooth", category: "memory", snippet: "smooth(${input}, ${τ}; init = ${x0})", help: "SMOOTHI: smooth starting from init." },
  { label: "smooth order 3", fn: "smooth", category: "memory", snippet: "smooth(${input}, ${τ}; order = 3)", help: "SMOOTH3: a chain of three smooths." },
  { label: "smooth order n, init", fn: "smooth", category: "memory", snippet: "smooth(${input}, ${τ}; order = ${n}, init = ${x0})", help: "SMOOTH N." },
  { label: "delay", fn: "delay", category: "memory", snippet: "delay(${input}, ${τ})", help: "DELAY1: material delay, first order." },
  { label: "delay order 3", fn: "delay", category: "memory", snippet: "delay(${input}, ${τ}; order = 3)", help: "DELAY3." },
  { label: "delay order n, init", fn: "delay", category: "memory", snippet: "delay(${input}, ${τ}; order = ${n}, init = ${x0})", help: "DELAY N with an initial value." },
  { label: "trend", fn: "trend", category: "memory", snippet: "trend(${input}, ${τ}; init = ${r0})", help: "TREND: perceived growth rate (fraction per time unit)." },
  { label: "forecast", fn: "forecast", category: "memory", snippet: "${input} * (1 + zidz(${input} - smooth(${input}, ${τ}), ${τ} * smooth(${input}, ${τ})) * ${horizon})", help: "FORECAST, as the translator writes it: the input's trend extended a horizon ahead." },
  { label: "initial value x(t₀)", fn: "INITIAL", category: "memory", snippet: "${x}(t₀)", help: "INITIAL: the value x had at the start." },
  // counting steps
  { label: "fixed delay x(t - τ)", fn: "DELAY FIXED", category: "memory", snippet: "${x}(t - ${τ}; init = ${x0})", help: "DELAY FIXED: exactly τ later, init before." },
  { label: "sample_if_true", fn: "sample_if_true", category: "memory", snippet: "sample_if_true(${condition}, ${input}; init = ${x0})", help: "SAMPLE IF TRUE: follows input while condition holds, keeps the last value otherwise." },
  // random
  { label: "random_0_1", fn: "random_0_1", category: "random", snippet: "random_0_1()", help: "Uniform on [0, 1], one draw per step." },
  { label: "random_uniform", fn: "random_uniform", category: "random", snippet: "random_uniform(${min}, ${max}; seed = ${seed})", help: "RANDOM UNIFORM on [min, max]." },
  { label: "random_normal", fn: "random_normal", category: "random", snippet: "random_normal(${min}, ${max}, ${mean}, ${sd}; seed = ${seed})", help: "RANDOM NORMAL truncated to [min, max]." },
  { label: "random_exponential", fn: "random_exponential", category: "random", snippet: "random_exponential(${min}, ${max}, ${shift}, ${stretch}; seed = ${seed})", help: "RANDOM EXPONENTIAL: shift + stretch × exponential, truncated." },
  // time
  { label: "pulse", fn: "PULSE", category: "time", snippet: "(${start} ≤ t < ${start} + ${width})", help: "PULSE: 1 between start and start + width." },
  { label: "pulse train", fn: "PULSE TRAIN", category: "time", snippet: "(${start} ≤ t < ${stop}) & (mod(t - ${start} + 1e-6, ${interval}) < ${width})", help: "PULSE TRAIN: a repeating pulse." },
  { label: "step", fn: "STEP", category: "time", snippet: "${height} * (t ≥ ${step_time})", help: "STEP: height from step_time on." },
  { label: "ramp", fn: "RAMP", category: "time", snippet: "${slope} * clamp(t - ${start}, 0, ${finish} - ${start})", help: "RAMP: slope between start and finish." },
  // logic and divisions
  { label: "ifelse", fn: "ifelse", category: "logic", snippet: "ifelse(${condition}, ${a}, ${b})", help: "IF THEN ELSE." },
  { label: "xidz", fn: "xidz", category: "logic", snippet: "xidz(${a}, ${b}, ${x})", help: "a / b, or x when b is 0." },
  { label: "zidz", fn: "zidz", category: "logic", snippet: "zidz(${a}, ${b})", help: "a / b, or 0 when b is 0." },
  { label: "min", fn: "min", category: "logic", snippet: "min(${a}, ${b})", help: "MIN." },
  { label: "max", fn: "max", category: "logic", snippet: "max(${a}, ${b})", help: "MAX." },
  // arrays
  { label: "sum_over", fn: "sum_over", category: "arrays", snippet: "sum_over(${x}, ${dim})", help: "SUM over a dimension." },
  { label: "prod_over", fn: "prod_over", category: "arrays", snippet: "prod_over(${x}, ${dim})", help: "PROD over a dimension." },
  { label: "maximum_over", fn: "maximum_over", category: "arrays", snippet: "maximum_over(${x}, ${dim})", help: "VMAX over a dimension." },
  { label: "minimum_over", fn: "minimum_over", category: "arrays", snippet: "minimum_over(${x}, ${dim})", help: "VMIN over a dimension." },
  { label: "previous", fn: "previous", category: "arrays", snippet: "previous(${x}, ${dim})", help: "Shift one element along a dimension." },
  { label: "length (ELMCOUNT)", fn: "length", category: "arrays", snippet: "length(${dim})", help: "ELMCOUNT: number of elements." },
  { label: "vector_sort_order", fn: "vector_sort_order", category: "arrays", snippet: "vector_sort_order(${x}, ${direction}, ${dim})", help: "VECTOR SORT ORDER (direction 1 ascending, -1 descending)." },
  { label: "vector_rank", fn: "vector_rank", category: "arrays", snippet: "vector_rank(${x}, ${direction}, ${dim})", help: "VECTOR RANK." },
  { label: "vector_reorder", fn: "vector_reorder", category: "arrays", snippet: "vector_reorder(${x}, ${order}, ${dim})", help: "VECTOR REORDER." },
  { label: "vector_select", fn: "vector_select", category: "arrays", snippet: "vector_select(${selection}, ${x}, ${dim}, ${missing}, ${action}, ${error})", help: "VECTOR SELECT over dimensions." },
  { label: "allocate_by_priority", fn: "allocate_by_priority", category: "arrays", snippet: "allocate_by_priority(${request}, ${priority}, ${width}, ${supply}, ${dim})", help: "ALLOCATE BY PRIORITY." },
  { label: "allocate_available", fn: "allocate_available", category: "arrays", snippet: "allocate_available(${request}, ${profiles}, ${supply}, ${dim}, ${pdim})", help: "ALLOCATE AVAILABLE." },
  // lookups
  { label: "piecewise_linear", fn: "piecewise_linear", category: "lookup", snippet: "piecewise_linear(${x1} => ${y1}, ${x2} => ${y2})", help: "A lookup: linear between points, held outside." },
];

export const CATEGORY_LABEL: Record<Template["category"], string> = {
  memory: "Memory", time: "Time", random: "Random", logic: "Logic", arrays: "Arrays", lookup: "Lookup",
};

/** The template text with the placeholders filled with their names (for previews/tests). */
export function templatePlain(t: Template): string {
  return t.snippet.replace(/\$\{([^}]*)\}/g, "$1");
}
