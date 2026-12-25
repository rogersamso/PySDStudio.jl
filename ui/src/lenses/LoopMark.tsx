// The polarity mark in the middle of a loop drawn as a circle (loop lens): R (reinforcing),
// B (balancing) or ? (unknown) inside an arrow that turns the way the loop runs (clockwise), as
// system dynamics textbooks draw it. Flow coordinates (drawn in the lens's viewport).
import { ViewportPortal } from "@xyflow/react";
import { polarityLabel, type Sign } from "./graph";

/** The mark itself (an SVG, centred on 0,0); `size` in flow pixels. */
export function LoopMarkSvg({ pol, size = 56 }: { pol: Sign; size?: number }) {
  const { letter, name } = polarityLabel(pol);
  const r = size * 0.36, c = size / 2;
  // an arc of about 300°, clockwise, from the top-left round to just short of it, with a head
  const a0 = -Math.PI / 2 - 0.5, a1 = a0 + 2 * Math.PI - 1.1;
  const p = (a: number) => `${(c + r * Math.cos(a)).toFixed(1)},${(c + r * Math.sin(a)).toFixed(1)}`;
  const tip = { x: c + r * Math.cos(a1), y: c + r * Math.sin(a1) };
  // the head points along the circle (clockwise: the tangent is the radius turned +90°)
  const t = { x: -Math.sin(a1), y: Math.cos(a1) }, n = { x: Math.cos(a1), y: Math.sin(a1) };
  const hl = size * 0.13, hw = size * 0.09;
  const head = `M${(tip.x + t.x * hl).toFixed(1)},${(tip.y + t.y * hl).toFixed(1)} L${(tip.x + n.x * hw).toFixed(1)},${(tip.y + n.y * hw).toFixed(1)} L${(tip.x - n.x * hw).toFixed(1)},${(tip.y - n.y * hw).toFixed(1)} Z`;
  const cls = pol === "+" ? "pos" : pol === "-" ? "neg" : "unk";
  return (
    <svg className={`sf-loop-mark sf-loop-mark-${cls}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${letter}: ${name} loop`}>
      <title>{`${name} loop`}</title>
      <path className="sf-loop-mark-arc" d={`M${p(a0)} A${r},${r} 0 1 1 ${p(a1)}`} />
      <path className="sf-loop-mark-head" d={head} />
      <text x={c} y={c} textAnchor="middle" dominantBaseline="central">{letter}</text>
    </svg>
  );
}

/** The mark at the centre of the loop's circle, in the React Flow viewport of a lens. */
export function LoopMark({ at, pol, size = 56 }: { at: { x: number; y: number }; pol: Sign; size?: number }) {
  return (
    <ViewportPortal>
      <div className="sf-loop-mark-at" style={{ transform: `translate(${at.x - size / 2}px, ${at.y - size / 2}px)` }}>
        <LoopMarkSvg pol={pol} size={size} />
      </div>
    </ViewportPortal>
  );
}
