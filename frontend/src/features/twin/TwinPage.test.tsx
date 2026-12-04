import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TwinOut, TwinTimeline } from "../../api/client";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { layout, particleCounts, sampleTimeline, temperatureColor } from "./twinModel";

// WebGL is not available in jsdom: the scenes are replaced by markers that expose what they were given.
vi.mock("./PlantScene", () => ({
  PlantScene: (p: { units: { id: string }[]; playbackTemperature: Record<string, number> }) => (
    <div data-testid="plant-scene">
      {p.units.map((u) => u.id).join(",")} · playback {JSON.stringify(p.playbackTemperature)}
    </div>
  ),
}));
vi.mock("./ReactorScene", async (orig) => ({ ...(await orig<typeof import("./ReactorScene")>()), ReactorScene: () => <div data-testid="reactor-scene" /> }));
vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const RUN = "11111111-1111-1111-1111-111111111111";
const RUNS = [{ id: RUN, kind: "flowsheet", name: "Route B run", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" }];

const TIMELINE: TwinTimeline = {
  unit_id: "R-201",
  source: "pyrolysis.unit 1.0.0: Thurner, Mann & Beck (1980), oak sawdust",
  t_min: [0, 10, 20],
  temperature_c: [25, 125, 225],
  fractions: { wood: [1, 0.5, 0], gas: [0, 0.1, 0.2], tar: [0, 0.3, 0.6], char: [0, 0.1, 0.2] },
  consistent: true,
  note: "Residence time since the feed entered the pyrolyzer.",
};

const metricsUnit = (id: string, name: string, kind: string, t: number, inlets: string[], outlets: string[]) => ({
  id,
  name,
  kind,
  temperature_c: t,
  temperature_note: "outlet temperature (0-D, well mixed)",
  heat_kw: 12.5,
  inlets,
  outlets,
  metrics: [{ label: "Final temperature", value: 375, text: null, unit: "°C" }],
  mass_residual: 0,
  element_residual: null,
  energy_residual: 1e-13,
  passed: true,
  representation: "conceptual representation (0-D, drawn uniformly)",
});
const stream = (id: string, source: string, target: string, kind: string, mass: number) => ({ id, name: id, source, target, kind, mass_kg_h: mass, temperature_c: 225, energy_kw: 100, components_kg_h: { char: mass } });

const TWIN: TwinOut = {
  model_id: "twin.virtual",
  model_version: "1.0.0",
  run_id: RUN,
  run_kind: "flowsheet",
  run_name: "Route B run",
  route: "B",
  description: "Pyrolysis",
  feed_name: "Bagasse",
  run_code_version: "c",
  code_version: "c",
  basis_note: null,
  reproduced: true,
  checks_passed: true,
  units: [metricsUnit("R-201", "Pyrolyzer (M2 kinetics)", "pyrolyzer", 225, ["S1"], ["S3"]), metricsUnit("S-202", "Separator", "separator", 225, ["S3"], ["S4", "S5"])],
  streams: [stream("S1", "Feedstock", "R-201", "solid", 100), stream("S3", "R-201", "S-202", "vapour", 100), stream("S4", "S-202", "Char collection", "solid", 25), stream("S5", "S-202", "Vapour and gas collection", "vapour", 75)],
  timeline: TIMELINE,
  timeline_note: null,
  temperature_scale_c: [25, 1200],
  representation: [
    { element: "Geometry", badge: "Conceptual geometry · not to scale", text: "x" },
    { element: "Particles", badge: "Particle density ∝ computed mass flow", text: "x" },
  ],
  warnings: [],
  assumptions: ["The run is re-solved from its stored inputs."],
};

function renderAt(path = "/twin") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("twin display mappings", () => {
  it("maps temperature to the fixed inferno scale and leaves unknown temperatures grey", () => {
    expect(temperatureColor(25, [25, 1200])).toBe("#420a68");
    expect(temperatureColor(1200, [25, 1200])).toBe("#fcffa4");
    expect(temperatureColor(5000, [25, 1200])).toBe("#fcffa4");
    expect(temperatureColor(null, [25, 1200])).toBe("#64748b");
  });

  it("gives particle counts proportional to mass flow, at least one per flowing stream", () => {
    const c = particleCounts(TWIN.streams);
    expect(c.S1).toBe(28);
    expect(c.S5).toBe(21);
    expect(c.S4).toBe(7);
  });

  it("lays units out in flow order", () => {
    const n = Object.fromEntries(layout(TWIN.units, TWIN.streams).map((x) => [x.id, x]));
    expect(n.Feedstock!.x).toBeLessThan(n["R-201"]!.x);
    expect(n["R-201"]!.x).toBeLessThan(n["S-202"]!.x);
    expect(n["S-202"]!.x).toBeLessThan(n["Char collection"]!.x);
    expect(n.Feedstock!.kind).toBe("source");
  });

  it("interpolates the stored time series linearly between computed points", () => {
    const s = sampleTimeline(TIMELINE, 5);
    expect(s.temperature_c).toBeCloseTo(75);
    expect(s.fractions.wood).toBeCloseTo(0.75);
    expect(sampleTimeline(TIMELINE, 99).t).toBe(20);
  });
});

// The first test pays for the lazy import of the twin page; allow for a loaded machine.
describe("digital twin page", { timeout: 30000 }, () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the run named in the link (?run=)", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, [`GET /api/v1/twin/${RUN}`]: TWIN });
    renderAt(`/twin?run=${RUN}`);
    await screen.findByTestId("plant-scene", {}, { timeout: 15000 });
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(`/api/v1/twin/${RUN}`))).toBe(true);
  });

  it("shows the conceptual gasifier until a run is selected", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS });
    renderAt();
    expect(await screen.findByTestId("reactor-scene", {}, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByText(/No simulation data/)).toBeInTheDocument();
  });

  it("drives the plant twin from a saved run: badges, inspector, playback", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, [`GET /api/v1/twin/${RUN}`]: TWIN });
    renderAt();
    const select = await screen.findByRole("combobox", { name: /Saved run shown in the twin/ }, { timeout: 15000 });
    await screen.findByRole("option", { name: /Route B run/ });
    fireEvent.change(select, { target: { value: RUN } });
    const scene = await screen.findByTestId("plant-scene");
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(`/api/v1/twin/${RUN}`))).toBe(true);
    expect(scene).toHaveTextContent("R-201,S-202");
    expect(screen.getByText("Conceptual geometry · not to scale")).toBeInTheDocument();
    expect(screen.getByLabelText("Temperature colour scale")).toBeInTheDocument();

    // At the end of the programme the pyrolyzer is drawn at its final computed temperature.
    expect(scene).toHaveTextContent('"R-201":225');
    fireEvent.change(screen.getByLabelText("Playback time"), { target: { value: "5" } });
    expect(scene).toHaveTextContent('"R-201":75');
    expect(screen.getByText(/converted 25.0 %/)).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("list", { name: "Equipment and lines" })).getByRole("button", { name: /^R-201/ }));
    const insp = screen.getByTestId("twin-inspector");
    expect(insp).toHaveTextContent("Final temperature");
    expect(insp).toHaveTextContent("Balances close");
    fireEvent.click(within(insp).getByRole("button", { name: /S3/ }));
    expect(screen.getByTestId("twin-inspector")).toHaveTextContent("R-201 → S-202");
  });

  it("disables playback when the run has no computed time series", async () => {
    const noTimeline = { ...TWIN, timeline: null, timeline_note: "No computed time series: the equilibrium gasifier (M4) is time-independent." };
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, [`GET /api/v1/twin/${RUN}`]: noTimeline });
    renderAt();
    const select = await screen.findByRole("combobox", { name: /Saved run shown in the twin/ }, { timeout: 15000 });
    await screen.findByRole("option", { name: /Route B run/ });
    fireEvent.change(select, { target: { value: RUN } });
    await screen.findByTestId("plant-scene");
    expect(screen.getByRole("button", { name: /Play/ })).toBeDisabled();
    expect(screen.getAllByText(/time-independent/).length).toBeGreaterThan(0);
  });
});
