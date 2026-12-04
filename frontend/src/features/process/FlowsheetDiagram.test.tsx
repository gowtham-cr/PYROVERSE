import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { FlowsheetOut } from "../../api/client";
import { FlowsheetDiagram } from "./FlowsheetDiagram";
import type { PfdTarget } from "./pfd";

// jsdom has no WebGL: pretend it does, and replace the three.js scene by a marker that shows what it was given.
vi.mock("./webgl", () => ({ hasWebGL: () => true, prefersReducedMotion: () => true }));
vi.mock("./FlowsheetScene", () => ({
  FlowsheetScene: (p: { route: string; values: unknown; animate: boolean; streamLabels: boolean; command: { type: string; nonce: number; preset?: string } | null; onSelect: (t: PfdTarget) => void }) => (
    <div data-testid="pfd-3d">
      <span data-testid="scene-props">
        {JSON.stringify({ route: p.route, values: p.values !== null, animate: p.animate, labels: p.streamLabels, command: p.command })}
      </span>
      <button type="button" onClick={() => p.onSelect({ kind: "pipe", id: "syngas" })}>
        pick syngas line
      </button>
    </div>
  ),
}));

const RESULT = {
  route: "A",
  streams: [
    { id: "S2-syngas", name: "Syngas (equilibrium)", kind: "gas", source: "R-301", target: "Product gas", mass_kg_h: 254.4, temperature_c: 800, components_kg_h: { CO: 70.1, H2: 4.2 }, elements_kg_h: null, energy_kw: 430.2, energy_note: null, provenance: "engineering_calculation" },
  ],
  units: [],
} as unknown as FlowsheetOut;

function Harness({ route = "A", result }: { route?: "A" | "B" | "C" | "D"; result?: FlowsheetOut }) {
  const [sel, setSel] = useState<PfdTarget>({ kind: "unit", id: "R-301" });
  return <FlowsheetDiagram route={route} result={result} stale={false} selected={sel} onSelect={setSel} />;
}

const props = () => JSON.parse(screen.getByTestId("scene-props").textContent!);

describe("process flow diagram workspace", () => {
  it("opens in 3D where WebGL exists, without animation under reduced motion", async () => {
    render(<Harness />);
    await screen.findByTestId("pfd-3d");
    expect(props()).toMatchObject({ route: "A", values: false, animate: false, labels: true, command: null });
    expect(screen.getByRole("radio", { name: /3D/ })).toHaveAttribute("aria-checked", "true");
  });

  it("sends camera and zoom requests to the scene, each one distinct", async () => {
    render(<Harness />);
    await screen.findByTestId("pfd-3d");
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    expect(props().command).toEqual({ type: "preset", preset: "plan", nonce: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(props().command).toEqual({ type: "zoomIn", nonce: 3 });
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(props().command).toMatchObject({ type: "reset" });
  });

  it("toggles flow animation and stream labels", async () => {
    render(<Harness />);
    await screen.findByTestId("pfd-3d");
    const flow = screen.getByRole("button", { name: "Flow animation" });
    expect(flow).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(flow);
    expect(flow).toHaveAttribute("aria-pressed", "true");
    expect(props().animate).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stream labels" }));
    expect(props().labels).toBe(false);
  });

  it("passes solved values only for the route they were solved for", async () => {
    const { rerender } = render(<Harness route="A" result={RESULT} />);
    await screen.findByTestId("pfd-3d");
    expect(props().values).toBe(true);
    expect(screen.getByText("Values from the last solve")).toBeInTheDocument();
    rerender(<Harness route="B" result={RESULT} />);
    expect(props().values).toBe(false);
    expect(screen.queryByText("Values from the last solve")).not.toBeInTheDocument();
  });

  it("shows the selected line's computed stream in the inspector", async () => {
    render(<Harness route="A" result={RESULT} />);
    fireEvent.click(await screen.findByRole("button", { name: "pick syngas line" }));
    const inspector = screen.getByRole("complementary", { name: "Equipment inspector" });
    expect(within(inspector).getByText("syngas")).toBeInTheDocument();
    const computed = within(inspector).getByRole("region", { name: "Computed in the last solve" });
    expect(computed).toHaveTextContent("S2-syngas");
    expect(computed).toHaveTextContent("254.400 kg/h");
    expect(computed).toHaveTextContent("430.20 kW");
  });

  it("switches to the 2D schematic with the same accessible unit controls, and hides the inspector on request", async () => {
    render(<Harness />);
    await screen.findByTestId("pfd-3d");
    fireEvent.click(screen.getByRole("radio", { name: /2D/ }));
    expect(screen.queryByTestId("pfd-3d")).not.toBeInTheDocument();
    expect(screen.getByTestId("pfd-2d")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Plan" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^S-202 / }));
    expect(screen.getByRole("complementary", { name: "Equipment inspector" })).toHaveTextContent("Ideal separator");
    fireEvent.click(screen.getByRole("button", { name: "Equipment inspector" }));
    expect(screen.queryByRole("complementary", { name: "Equipment inspector" })).not.toBeInTheDocument();
  });
});
