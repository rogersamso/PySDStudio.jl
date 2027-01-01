// App shell: the places each part plugs into (docs/src/dev/design.md §6).
//   shell/   Toolbar (open/import/save/new, undo/redo, run), StatusBar   — editing agent
//   canvas/  MapCanvas: the one map                                     — canvas agent
//   lenses/  LensPanel: lenses over the map                             — canvas agent
//   panels/  SidePanel: inspector, dimensions, inputs, units, time…     — editing agent
//   results/ ResultsPanel: runs, plots, sliders                         — results agent
import { useEffect } from "react";
import { connect, useProject } from "./store/project";
import { Toolbar } from "./shell/Toolbar";
import { MapCanvas } from "./canvas/MapCanvas";
import { LensPanel } from "./lenses/LensPanel";
import { SidePanel } from "./panels/SidePanel";
import { ResultsPanel } from "./results/ResultsPanel";
import { StatusBar } from "./shell/StatusBar";
import { ConversionNotice, ReadOnlyBanner } from "./shell/ReadOnlyBanner";
import { installLayout, useLayout } from "./shell/layout";
import { installModelSwitch } from "./shell/modelSwitch";
import { loadCustomTheme } from "./shell/theme";
import "./index.css";

export default function App() {
  const error = useProject((s) => s.error);
  const setError = useProject((s) => s.setError);
  const focus = useLayout((s) => s.focus);
  const sideCollapsed = useLayout((s) => s.sideCollapsed);
  const fullscreen = useLayout((s) => s.fullscreen);
  const setSideCollapsed = useLayout((s) => s.setSideCollapsed);
  const sideHidden = focus || sideCollapsed;
  useEffect(() => installLayout(), []);
  useEffect(() => installModelSwitch(), []);
  useEffect(() => { void loadCustomTheme(); }, []);
  // the map measures its box with a ResizeObserver; a resize event also tells anything that
  // only listens to the window (plots) that the space changed
  useEffect(() => {
    const h = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(h);
  }, [focus, sideCollapsed]);
  useEffect(() => {
    // the cleanup may run before connect() resolves (React StrictMode mounts twice):
    // close the stream as soon as it exists, or a second one stays open
    let off: (() => void) | undefined;
    let gone = false;
    connect().then((u) => { if (gone) u(); else off = u; });
    return () => { gone = true; off?.(); };
  }, []);
  return (
    <div className={"app" + (focus ? " focus" : "") + (sideHidden ? " side-hidden" : "") + (fullscreen ? " fullscreen" : "")}>
      <header className="app-toolbar"><Toolbar /><ReadOnlyBanner /><ConversionNotice /></header>
      <main className="app-main">
        <section className="app-canvas">
          <MapCanvas />
          <LensPanel />
          {sideHidden ? (
            <button className="side-edge open" onClick={() => setSideCollapsed(false)}
              title={focus ? "Show the side panel (leaves focus mode)" : "Show the side panel"} aria-label="Show the side panel">
              ‹<span>Panel</span>
            </button>
          ) : (
            <button className="side-edge close" onClick={() => setSideCollapsed(true)} title="Hide the side panel" aria-label="Hide the side panel">›</button>
          )}
        </section>
        <aside className="app-side" aria-hidden={sideHidden || undefined}>
          <SidePanel />
        </aside>
      </main>
      <footer className="app-results"><ResultsPanel /></footer>
      <div className="app-status"><StatusBar /></div>
      {error && (
        <div className="app-error" role="alert" onClick={() => setError(null)}>{error}</div>
      )}
    </div>
  );
}
