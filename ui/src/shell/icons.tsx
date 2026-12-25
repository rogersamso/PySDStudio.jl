// Inline SVG icons (16×16, stroke = currentColor). No icon font.
import type { ReactNode, SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
  );
}

export const Icon = {
  New: (p: P) => <Svg {...p}><path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5z" /><path d="M9 1.5v4h4M8 8v4M6 10h4" /></Svg>,
  Open: (p: P) => <Svg {...p}><path d="M1.5 4.5v8a1 1 0 0 0 1 1h10l2-6h-11l-2 6" /><path d="M1.5 4.5v-1a1 1 0 0 1 1-1h3l1.5 1.5h5a1 1 0 0 1 1 1v2" /></Svg>,
  Import: (p: P) => <Svg {...p}><path d="M8 1.5v8M5 6.5l3 3 3-3" /><path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" /></Svg>,
  Upload: (p: P) => <Svg {...p}><path d="M8 10.5v-8M5 5.5l3-3 3 3" /><path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" /></Svg>,
  Download: (p: P) => <Svg {...p}><path d="M8 2.5v8M5 7.5l3 3 3-3" /><path d="M2.5 12.5h11" /></Svg>,
  Export: (p: P) => <Svg {...p}><path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5" /><path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" /></Svg>,
  Save: (p: P) => <Svg {...p}><path d="M2.5 2.5a1 1 0 0 1 1-1h7.5l2.5 2.5v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" /><path d="M5 1.5v3.5h5V1.5M4.5 14.5V9.5h7v5" /></Svg>,
  Undo: (p: P) => <Svg {...p}><path d="M5 3.5 2 6.5l3 3" /><path d="M2 6.5h7.5a4 4 0 0 1 0 8H7" /></Svg>,
  Redo: (p: P) => <Svg {...p}><path d="m11 3.5 3 3-3 3" /><path d="M14 6.5H6.5a4 4 0 0 0 0 8H9" /></Svg>,
  Cut: (p: P) => <Svg {...p}><circle cx="4.5" cy="12" r="2" /><circle cx="11.5" cy="12" r="2" /><path d="M6 10.5 12 2M10 10.5 4 2" /></Svg>,
  Copy: (p: P) => <Svg {...p}><rect x="5.5" y="5.5" width="8" height="8.5" rx="1" /><path d="M10.5 5.5V3a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h2" /></Svg>,
  Paste: (p: P) => <Svg {...p}><path d="M5.5 2.5h-2a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-10a1 1 0 0 0-1-1h-2" /><rect x="5.5" y="1.5" width="5" height="2.5" rx=".8" /><path d="M5.5 8h5M5.5 11h3.5" /></Svg>,
  Duplicate: (p: P) => <Svg {...p}><rect x="1.5" y="1.5" width="9" height="9" rx="1" /><path d="M13.5 5.5v8h-8M6 4v5M3.5 6.5h5" /></Svg>,
  Code: (p: P) => <Svg {...p}><path d="M5.5 4 1.5 8l4 4M10.5 4l4 4-4 4M9.5 2.5l-3 11" /></Svg>,
  Select: (p: P) => <Svg {...p}><path d="M3 2l9.5 5-4.2 1.2L6.5 12.5z" /></Svg>,
  Stock: (p: P) => <Svg {...p}><rect x="2" y="4" width="12" height="8" rx="1" /></Svg>,
  Flow: (p: P) => <Svg {...p}><path d="M1 6.5h4.5M1 9.5h4.5M10.5 6.5H15M10.5 9.5H15" /><path d="M5.5 5l5 6M5.5 11l5-6M5.5 5h5M5.5 11h5" /></Svg>,
  Auxiliary: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="4.5" /></Svg>,
  Parameter: (p: P) => <Svg {...p}><path d="M8 2.5 13.5 8 8 13.5 2.5 8z" /></Svg>,
  Lookup: (p: P) => <Svg {...p}><path d="M2 13.5h12M2 2.5v11" /><path d="M3.5 11.5 6 8l2.5 1.5 4-6" /></Svg>,
  Data: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></Svg>,
  Initial: (p: P) => <Svg {...p}><path d="M5.5 2.5v8.5a2 2 0 0 0 3 1.7M3 6h5" /><ellipse cx="12" cy="11.5" rx="1.8" ry="2.5" /></Svg>,
  Link: (p: P) => <Svg {...p}><path d="M2.5 12.5C4 6 9 3.5 13 4" /><path d="m10.5 2 2.5 2-2 2.5" /></Svg>,
  Region: (p: P) => <Svg {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" strokeDasharray="2 1.6" /><path d="M1.5 5.5h13" /></Svg>,
  Check: (p: P) => <Svg {...p}><path d="m3 8.5 3 3 7-7" /></Svg>,
  Plus: (p: P) => <Svg {...p}><path d="M8 3v10M3 8h10" /></Svg>,
  Trash: (p: P) => <Svg {...p}><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4" /></Svg>,
  X: (p: P) => <Svg {...p}><path d="m4 4 8 8M12 4l-8 8" /></Svg>,
  Chevron: (p: P) => <Svg {...p}><path d="m4.5 6 3.5 3.5L11.5 6" /></Svg>,
  ChevronRight: (p: P) => <Svg {...p}><path d="m6 4.5 3.5 3.5L6 11.5" /></Svg>,
  Up: (p: P) => <Svg {...p}><path d="M8 13V3M4 7l4-4 4 4" /></Svg>,
  Left: (p: P) => <Svg {...p}><path d="m10 3.5-4.5 4.5 4.5 4.5" /></Svg>,
  Folder: (p: P) => <Svg {...p}><path d="M1.5 4a1 1 0 0 1 1-1h3.5l1.5 1.5h6a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" /></Svg>,
  File: (p: P) => <Svg {...p}><path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5z" /><path d="M9 1.5v4h4" /></Svg>,
  Error: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6" /><path d="M8 4.5v4M8 11h0" /></Svg>,
  Warning: (p: P) => <Svg {...p}><path d="M8 2 14.5 13.5h-13z" /><path d="M8 6.5v3M8 11.5h0" /></Svg>,
  Info: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6" /><path d="M8 7.5v4M8 5h0" /></Svg>,
  Play: (p: P) => <Svg {...p}><path d="M4.5 3v10l8-5z" /></Svg>,
  Grid: (p: P) => <Svg {...p}><rect x="2" y="2" width="12" height="12" rx="1" /><path d="M2 6h12M2 10h12M6 2v12M10 2v12" /></Svg>,
  Focus: (p: P) => <Svg {...p}><path d="M2 5.5V2h3.5M14 5.5V2h-3.5M2 10.5V14h3.5M14 10.5V14h-3.5" /><rect x="5" y="5" width="6" height="6" rx="1" /></Svg>,
  Fullscreen: (p: P) => <Svg {...p}><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></Svg>,
  FullscreenExit: (p: P) => <Svg {...p}><path d="M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4" /></Svg>,
  Sheet: (p: P) => <Svg {...p}><rect x="2" y="2" width="12" height="12" rx="1" /><path d="M2 6h12M6 6v8" /></Svg>,
};

export const KIND_ICON = {
  stock: Icon.Stock, flow: Icon.Flow, auxiliary: Icon.Auxiliary, initial: Icon.Initial,
  parameter: Icon.Parameter, lookup: Icon.Lookup, data: Icon.Data,
} as const;
