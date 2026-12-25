/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import type { Op, Project } from "../doc/types";
import { useProject } from "../store/project";
import { deleteOps } from "../canvas/keys";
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
