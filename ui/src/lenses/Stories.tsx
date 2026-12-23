// Stories: a sequence of steps (camera on the map, a saved lens, a note) and a simple presenter.
import { useState } from "react";
import { create } from "zustand";
import type { Project, Story, StoryStep } from "../doc/types";
import { useProject } from "../store/project";
import { useCanvas } from "../canvas/state";
import { useLens } from "./useLens";

/** Which story is being presented, and at which step. */
export const usePresenter = create<{ story: string | null; step: number; set: (story: string | null, step?: number) => void }>((set) => ({
  story: null, step: 0, set: (story, step = 0) => set({ story, step }),
}));

/** Show one step: move the map's camera, open (or close) its lens. */
export function playStep(project: Project, step: StoryStep | undefined) {
  if (!step) return;
  if (step.camera) useCanvas.getState().requestCamera(step.camera);
  const lens = step.lens ? project.layout.lenses.find((l) => l.id === step.lens) : undefined;
  if (lens) useLens.getState().show(lens.query, lens.id);
  else useLens.getState().setOpen(false);
}

function sendStories(stories: Story[]) {
  return useProject.getState().send([{ op: "setStories", stories }]);
}

/** Sidebar section: list, create, record steps, present. */
export function StoriesSection({ project }: { project: Project }) {
  const stories = project.layout.stories;
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const savedId = useLens((s) => s.savedId);
  const add = () => {
    let i = stories.length + 1;
    while (stories.some((s) => s.id === `story_${i}`)) i++;
    sendStories([...stories, { id: `story_${i}`, name: `Story ${i}`, steps: [] }]).then(() => setOpen(`story_${i}`));
  };
  const addStep = (s: Story) => {
    const step: StoryStep = { camera: { ...useCanvas.getState().viewport } };
    if (savedId) step.lens = savedId;
    if (note.trim()) step.note = note.trim();
    sendStories(stories.map((x) => (x.id === s.id ? { ...x, steps: [...x.steps, step] } : x)));
    setNote("");
  };
  return (
    <section>
      <h4>Stories</h4>
      <ul className="sf-lens-list">
        {stories.map((s) => (
          <li key={s.id} className={open === s.id ? "active" : ""}>
            <span className="sf-lens-name" onClick={() => setOpen(open === s.id ? null : s.id)}>{s.name} <span className="sf-muted">· {s.steps.length} steps</span></span>
            <button className="sf-icon-btn" title="Present" disabled={!s.steps.length}
              onClick={() => { usePresenter.getState().set(s.id, 0); playStep(project, s.steps[0]); }}>▶</button>
            <button className="sf-icon-btn" title="Delete story" onClick={() => sendStories(stories.filter((x) => x.id !== s.id))}>×</button>
          </li>
        ))}
      </ul>
      {open && stories.find((s) => s.id === open) && (() => {
        const s = stories.find((x) => x.id === open)!;
        return (
          <div className="sf-story-edit">
            <input key={s.id} defaultValue={s.name} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== s.name) sendStories(stories.map((x) => (x.id === s.id ? { ...x, name } : x))); }} />
            <ol>
              {s.steps.map((st, i) => (
                <li key={i}>
                  <span className="sf-ellipsis" onClick={() => playStep(project, st)}>{st.note ?? (st.lens ? `lens ${st.lens}` : "camera")}</span>
                  <button className="sf-icon-btn" onClick={() => sendStories(stories.map((x) => (x.id === s.id ? { ...x, steps: x.steps.filter((_, j) => j !== i) } : x)))}>×</button>
                </li>
              ))}
            </ol>
            <textarea placeholder="Note for the next step" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            <button className="sf-btn" onClick={() => addStep(s)} title="Records the map's current view, the saved lens shown (if any) and the note">Add step (current view{savedId ? " + lens" : ""})</button>
          </div>
        );
      })()}
      <button className="sf-btn" onClick={add}>New story</button>
    </section>
  );
}

/** The presenter bar at the bottom of the map. */
export function Presenter({ project }: { project: Project }) {
  const { story, step, set } = usePresenter();
  const s = project.layout.stories.find((x) => x.id === story);
  if (!s) return null;
  const go = (i: number) => { set(s.id, i); playStep(project, s.steps[i]); };
  const st = s.steps[step];
  return (
    <div className="sf-presenter" role="region" aria-label="Story">
      <button className="sf-btn" disabled={step === 0} onClick={() => go(step - 1)}>‹</button>
      <div className="sf-presenter-note">
        <div className="sf-muted">{s.name} · {step + 1}/{s.steps.length}</div>
        <div>{st?.note ?? ""}</div>
      </div>
      <button className="sf-btn" disabled={step >= s.steps.length - 1} onClick={() => go(step + 1)}>›</button>
      <button className="sf-icon-btn" title="Stop" onClick={() => set(null)}>×</button>
    </div>
  );
}
