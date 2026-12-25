// Unit completion: common Unitful units plus the model's custom units.
// A unit string is a Unitful expression without u"…": "°F/minute", "kg*m/s^2", "1/yr".

export interface UnitInfo { symbol: string; label: string }

/** Units Unitful (and PySD.jl) know, the ones system dynamics models use most. */
export const COMMON_UNITS: UnitInfo[] = [
  // time
  ["s", "second"], ["minute", "minute"], ["hr", "hour"], ["d", "day"], ["wk", "week"], ["yr", "year (Julian)"],
  ["ms", "millisecond"], ["month", "month (a twelfth of a year)"],
  // things system dynamics counts (PySD.jl's own units)
  ["people", "people"], ["dollar", "dollar"],
  // length, area, volume
  ["m", "metre"], ["km", "kilometre"], ["cm", "centimetre"], ["mm", "millimetre"], ["m^2", "square metre"],
  ["ha", "hectare"], ["km^2", "square kilometre"], ["m^3", "cubic metre"], ["L", "litre"], ["ml", "millilitre"],
  // mass
  ["kg", "kilogram"], ["g", "gram"], ["t", "tonne"], ["Mt", "megatonne"], ["Gt", "gigatonne"],
  // energy, power
  ["J", "joule"], ["kJ", "kilojoule"], ["MJ", "megajoule"], ["GJ", "gigajoule"], ["EJ", "exajoule"],
  ["W", "watt"], ["kW", "kilowatt"], ["MW", "megawatt"], ["GW", "gigawatt"], ["TW", "terawatt"],
  ["W*hr", "watt hour"], ["kW*hr", "kilowatt hour"], ["MW*hr", "megawatt hour"], ["TW*hr", "terawatt hour"],
  // temperature
  ["K", "kelvin"], ["°C", "degree Celsius"], ["°F", "degree Fahrenheit"],
  // other
  ["N", "newton"], ["Pa", "pascal"], ["bar", "bar"], ["mol", "mole"], ["percent", "percent (%)"],
  ["ppm", "parts per million"], ["ppb", "parts per billion"], ["rad", "radian"], ["°", "degree (angle)"],
  ["1/yr", "per year"], ["1/s", "per second"], ["1/d", "per day"], ["1/wk", "per week"], ["1/minute", "per minute"],
].map(([symbol, label]) => ({ symbol, label }));

/** The unit token being typed at the end of `text` (after the last operator), and where it starts. */
export function unitTokenAt(text: string, pos = text.length): { from: number; word: string } {
  let i = pos;
  while (i > 0 && !/[\s*/^()·⋅]/.test(text[i - 1])) i--;
  return { from: i, word: text.slice(i, pos) };
}

/** Candidate units for a typed prefix: custom units first, then common ones; prefix matches before substring ones. */
export function completeUnit(word: string, custom: UnitInfo[] = []): UnitInfo[] {
  const all = [...custom, ...COMMON_UNITS.filter((u) => !custom.some((c) => c.symbol === u.symbol))];
  if (!word) return all;
  const w = word.toLowerCase();
  const pre = all.filter((u) => u.symbol.toLowerCase().startsWith(w));
  const sub = all.filter((u) => !pre.includes(u) && (u.symbol.toLowerCase().includes(w) || u.label.toLowerCase().includes(w)));
  return [...pre, ...sub];
}
