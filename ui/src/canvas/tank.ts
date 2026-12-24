// Where a tank shows its value so that it is always readable, whatever the level.

/** Tank body: border (2px each side), room for the name at the top (the fill never covers it). */
const BORDER = 4, NAME_ROOM = 34;
/** The value label: its height, its gap to the bottom, and the name's lower edge. */
export const VALUE_H = 23, VALUE_BOTTOM = 12, NAME_BOTTOM = 30;

export interface TankValuePlace {
  /** "in": white on the fill; "above": tank colour on the empty part, just over the fill line;
   *  "pill": the fill line would cross the text, so it sits on a light pill */
  mode: "in" | "above" | "pill";
  /** distance of the label's bottom edge from the tank's inner bottom, px */
  bottom: number;
  /** height of the fill, px (the same formula as the CSS of .sf-tank-fill) */
  fill: number;
}

export function tankValuePlace(height: number, level: number): TankValuePlace {
  const inner = height - BORDER;
  const fill = Math.max(0, inner - NAME_ROOM) * Math.min(1, Math.max(0, level));
  if (fill >= VALUE_BOTTOM + VALUE_H + 3) return { mode: "in", bottom: VALUE_BOTTOM, fill };
  const above = Math.max(VALUE_BOTTOM, fill + 3);
  if (above + VALUE_H <= inner - NAME_BOTTOM) return { mode: "above", bottom: above, fill };
  return { mode: "pill", bottom: VALUE_BOTTOM, fill };
}
