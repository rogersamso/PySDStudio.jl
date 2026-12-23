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
import "./index.css";

export default function App() {
  const error = useProject((s) => s.error);
  const setError = useProject((s) => s.setError);
  useEffect(() => {
    let off: (() => void) | undefined;
    connect().then((u) => (off = u));
    return () => off?.();
  }, []);
  return (
    <div className="app">
      <header className="app-toolbar"><Toolbar /></header>
      <main className="app-main">
        <section className="app-canvas">
          <MapCanvas />
          <LensPanel />
        </section>
        <aside className="app-side"><SidePanel /></aside>
      </main>
      <footer className="app-results"><ResultsPanel /></footer>
      <div className="app-status"><StatusBar /></div>
      {error && (
        <div className="app-error" role="alert" onClick={() => setError(null)}>{error}</div>
      )}
    </div>
  );
}
