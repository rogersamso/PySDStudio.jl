/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import type { Op, Project } from "../doc/types";
import { useProject } from "../store/project";
import { deleteOps } from "../canvas/keys";
import { useCanvas } from "../canvas/state";
import { Inspector } from "./Inspector";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));

describe("Inspector delete", () => {
  afterEach(cleanup);

  it("Delete all sends the same operations as deleting on the map (pipes, clouds, links)", () => {
    const p = fixture("teacup.project.json");
    p.layout.links = { "room_temperature->heat_loss_to_room": { bend: 0.2 } } as Project["layout"]["links"];
    useProject.getState().load(p);
    const ids = ["heat_loss_to_room", "room_temperature"];
    useProject.getState().select(ids);
    const send = vi.fn((_ops: Op[]) => Promise.resolve(null));
    useProject.setState({ send });
    render(<Inspector />);
    fireEvent.click(screen.getByText(/Delete all/));
    expect(send).toHaveBeenCalledTimes(1);
    const ops = send.mock.calls[0][0];
    expect(ops).toEqual(deleteOps(ids));
    expect(ops).toContainEqual({
      op: "layout",
      set: {
        flows: { heat_loss_to_room: null }, clouds: { "heat_loss_to_room:sink": null },
        links: { "room_temperature->heat_loss_to_room": null }, regions: {},
      },
    });
  });

  it("the bin of a single flow also removes its pipe and clouds", () => {
    useProject.getState().load(fixture("teacup.project.json"));
    useProject.getState().select(["heat_loss_to_room"]);
    const send = vi.fn((_ops: Op[]) => Promise.resolve(null));
    useProject.setState({ send });
    render(<Inspector />);
    fireEvent.click(screen.getByTitle("Delete variable"));
    expect(send.mock.calls[0][0]).toEqual(deleteOps(["heat_loss_to_room"]));
    expect(send.mock.calls[0][0].some((o) => o.op === "layout")).toBe(true);
  });
});

describe("Inspector comments", () => {
  afterEach(cleanup);

  it("shows the comments in the code as plain text and sends them back as comment lines", () => {
    const p = fixture("teacup.project.json");
    const v = p.doc.variables.find((x) => x.id === "teacup_temperature")!;
    v.comment = "\n# the tea, cooling";
    v.equationComments = { "teacup_temperature(t₀)": "# hot from the pot" };
    useProject.getState().load(p);
    useProject.getState().select(["teacup_temperature"]);
    const send = vi.fn((_ops: Op[]) => Promise.resolve(null));
    useProject.setState({ send });
    render(<Inspector />);
    const decl = screen.getByLabelText("comment above its declaration") as HTMLTextAreaElement;
    expect(decl.value).toBe("the tea, cooling");
    expect((screen.getByLabelText("comment above its initial value") as HTMLTextAreaElement).value).toBe("hot from the pot");
    // edited: "# " lines, the blank line above kept
    fireEvent.focus(decl);
    fireEvent.change(decl, { target: { value: "the tea\nin its cup" } });
    fireEvent.blur(decl);
    expect(send.mock.calls[0][0]).toEqual([{ op: "updateVariable", id: "teacup_temperature",
      set: { comment: "\n# the tea\n# in its cup" } }]);
    // an equation's comment emptied: removed, and the others with it when none is left
    const init = screen.getByLabelText("comment above its initial value") as HTMLTextAreaElement;
    fireEvent.focus(init);
    fireEvent.change(init, { target: { value: "" } });
    fireEvent.blur(init);
    expect(send.mock.calls[1][0]).toEqual([{ op: "updateVariable", id: "teacup_temperature",
      set: { equationComments: null } }]);
    // a new comment above its rate
    const rate = screen.getByLabelText("comment above its rate") as HTMLTextAreaElement;
    fireEvent.focus(rate);
    fireEvent.change(rate, { target: { value: "Newton's law of cooling" } });
    fireEvent.blur(rate);
    expect(send.mock.calls[2][0]).toEqual([{ op: "updateVariable", id: "teacup_temperature",
      set: { equationComments: { "teacup_temperature(t₀)": "# hot from the pot", teacup_temperature: "# Newton's law of cooling" } } }]);
  });
});

describe("Inspector: the parameters a variable uses", () => {
  afterEach(() => { cleanup(); useCanvas.setState({ params: "shown" }); });

  it("listed with their values when parameters are faded or hidden on the map; a click selects one", () => {
    useProject.getState().load(fixture("teacup.project.json"));
    useProject.getState().select(["heat_loss_to_room"]);
    useCanvas.setState({ params: "shown" });
    const { rerender } = render(<Inspector />);
    expect(screen.queryByText(/on the map\)/)).toBeNull();
    act(() => useCanvas.setState({ params: "hidden" }));
    rerender(<Inspector />);
    const list = screen.getByText("Parameters (hidden on the map)").nextElementSibling as HTMLElement;
    expect([...list.querySelectorAll("button")].map((b) => b.textContent).sort())
      .toEqual(["characteristic_time = 10", "room_temperature = 70"]);
    fireEvent.click(within(list).getByText("room_temperature = 70"));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
  });
});
