// Run progress: the texts (phases, clock, share done), the runs list's bar and the cancel buttons.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../api/client", () => import("../../test/api"));

import { api } from "../../api/client";
import type { RunRecord } from "../../doc/types";
import { useProject } from "../../store/project";
import { seed } from "../../test/fixtures";
import { RunButton } from "../RunButton";
import { RunsList } from "../RunsList";
import { buttonText, clock, progressText } from "../progressText";
import { pendingReplace, settleReplacements } from "../actions";
import { initialResults, useResults } from "../state";

const T0 = Date.parse("2027-01-01T10:00:00Z");
const run = (id: string, status: RunRecord["status"], extra: Partial<RunRecord> = {}): RunRecord =>
  ({ id, name: `Run ${id}`, status, createdAt: "2027-01-01T10:00:00Z", params: {}, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  useResults.setState({ ...initialResults });
});

describe("progress texts", () => {
  it("formats the clock", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(72_400)).toBe("1:12");
    expect(clock(3_725_000)).toBe("1:02:05");
    expect(clock(-5)).toBe("0:00");
  });

  it("says the phase, the time since the start and the share done", () => {
    const at = { startedAt: "2027-01-01T10:00:00Z" };
    const now = T0 + 72_000;
    expect(progressText(run("1", "queued"), now)).toBe("queued");
    expect(progressText(run("1", "running", { ...at, phase: "building" }), now)).toBe("building… 1:12");
    expect(progressText(run("1", "running", { ...at, phase: "starting" }), now)).toBe("preparing… 1:12");
    expect(progressText(run("1", "running", { ...at, phase: "stepping", progress: 0.347 }), now)).toBe("34% 1:12");
    expect(progressText(run("1", "running", at), now)).toBe("running… 1:12");           // Python, MTK
    expect(progressText(run("1", "running", { ...at, cancelling: true }), now)).toBe("cancelling…");
    expect(progressText(run("1", "running", { phase: "starting" }), now)).toBe("preparing…");   // no start time
    expect(progressText(run("1", "done"), now)).toBe("");
  });

  it("labels the Run button after the newest running run", () => {
    expect(buttonText([run("1", "queued")])).toBe("Queued…");
    expect(buttonText([run("1", "running", { phase: "building" })])).toBe("Building…");
    expect(buttonText([run("1", "running", { phase: "stepping", progress: 0.5 }), run("2", "running", { phase: "starting" })])).toBe("Preparing…");
    expect(buttonText([run("1", "running", { phase: "stepping", progress: 0.999 })])).toBe("Running 99%");
    expect(buttonText([run("1", "running", { cancelling: true })])).toBe("Cancelling…");
    expect(buttonText([run("1", "running")])).toBe("Running…");
  });
});

describe("runs list and Run button", () => {
  it("shows a bar while a run steps, and cancels queued and running runs", () => {
    seed("teacup");
    useProject.setState({ runs: [
      run("1", "done", { seconds: 1.5 }),
      run("2", "cancelled", { seconds: 3 }),
      run("3", "running", { phase: "stepping", progress: 0.4, at: 12, startedAt: "2027-01-01T10:00:00Z" }),
      run("4", "queued"),
    ] });
    render(<RunsList active="1" />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("40");
    expect(screen.getByText("cancelled")).toBeTruthy();
    expect(screen.getByText("1.5s")).toBeTruthy();
    expect(screen.getAllByTestId("run-progress")[1].title).toBe("t = 12");   // newest first: 4, then 3
    const stops = screen.getAllByLabelText("cancel run");
    expect(stops).toHaveLength(2);                              // the queued and the running run
    fireEvent.click(stops[0]);                                  // newest first: run 4
    expect(api.cancelRun).toHaveBeenCalledWith("4");
  });

  it("explains the preparing phase and hides the button once cancelling", () => {
    seed("teacup");
    useProject.setState({ runs: [run("1", "running", { phase: "starting" }), run("2", "running", { cancelling: true })] });
    render(<RunsList active={null} />);
    expect(screen.getAllByTestId("run-progress")[1].title).toMatch(/compiling/);
    expect(screen.getAllByLabelText("cancel run")).toHaveLength(1);
    expect(screen.getByText("cancelling…")).toBeTruthy();
  });

  it("the Run button says how far the run is and cancels it", () => {
    seed("teacup");
    useProject.setState({ runs: [run("1", "running", { phase: "stepping", progress: 0.25 })] });
    render(<RunButton />);
    expect(screen.getByTestId("run-button").textContent).toContain("Running 25%");
    fireEvent.click(screen.getByTestId("run-cancel"));
    expect(api.cancelRun).toHaveBeenCalledWith("1");
  });

  it("a cancelled slider run keeps the run it would have replaced", () => {
    seed("teacup");
    pendingReplace.set("new", "old");
    useProject.setState({ runs: [run("old", "done"), run("new", "cancelled")] });
    settleReplacements();
    expect(pendingReplace.has("new")).toBe(false);
    expect(api.deleteRun).not.toHaveBeenCalled();
  });
});
