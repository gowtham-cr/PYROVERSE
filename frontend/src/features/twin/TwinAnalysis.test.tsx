/**
 * The twin's what-if, sensitivity, flows and G1 panels (MSD digital-twin.md D-DT-9 … D-DT-11). The backend is mocked:
 * every number below is an arbitrary test value, not a model result or data.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowsheetIn, G1StateOut, SensitivityOut, TwinOut, TwinWhatIfOut } from "../../api/client";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";

vi.mock("./PlantScene", () => ({
  PlantScene: (p: { units: { id: string; temperature_c: number | null }[] }) => <div data-testid="plant-scene">{p.units.map((u) => `${u.id}@${u.temperature_c}`).join(",")}</div>,
}));
vi.mock("./ReactorScene", async (orig) => ({ ...(await orig<typeof import("./ReactorScene")>()), ReactorScene: () => <div data-testid="reactor-scene" /> }));
vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const RUN = "22222222-2222-2222-2222-222222222222";
const FEED = "33333333-3333-3333-3333-333333333333";
const OTHER = "44444444-4444-4444-4444-444444444444";
const RUNS = [
  { id: RUN, kind: "gasification", name: "M4 run", status: "completed", created_at: "2026-12-04T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" },
  { id: OTHER, kind: "flowsheet", name: "Hot run", status: "completed", created_at: "2026-12-04T11:00:00Z", model_id: "m", model_version: "1", code_version: "c" },
];
const REQUEST: FlowsheetIn = {
  name: "M4 run",
  feed_run_id: FEED,
  route: "A",
  feed_rate_kg_h: 100,
  feed_rate_basis: "ar",
  split_to_gasifier: null,
  programme: null,
  pyrolysis_pressure_kpa: 101.325,
  particle_size_mm: null,
  products: {},
  gasifier: { agent: "air", temperature_mode: "specified", temperature_c: 800, equivalence_ratio: 0.3, steam_to_biomass: null, pressure_kpa: 101.325, agent_temperature_c: 25, steam_temperature_c: 150, ash_cp_kj_kg_k: null },
  char: null,
};
const gasifier = (t: number, cge: number) => ({
  id: "R-301",
  name: "Gasifier (M4 equilibrium)",
  kind: "gasifier",
  temperature_c: t,
  temperature_note: "outlet temperature (0-D, well mixed)",
  heat_kw: 20,
  inlets: ["S1"],
  outlets: ["S2"],
  metrics: [{ label: "Cold gas efficiency (LHV)", value: cge, text: null, unit: "%" }],
  mass_residual: 0,
  element_residual: 1e-12,
  energy_residual: 1e-12,
  passed: true,
  representation: "conceptual representation (0-D, drawn uniformly)",
});
const STREAMS = [
  { id: "S1", name: "Feed", source: "Feedstock", target: "R-301", kind: "solid", mass_kg_h: 100, temperature_c: 25, energy_kw: 500, components_kg_h: {} },
  { id: "S2", name: "Syngas", source: "R-301", target: "Gas product", kind: "gas", mass_kg_h: 230, temperature_c: 800, energy_kw: 420, components_kg_h: {} },
];
const COMMON = {
  model_id: "twin.virtual",
  model_version: "1.0.0",
  route: "A",
  description: "Direct gasification",
  feed_name: "Bagasse",
  code_version: "c",
  checks_passed: true,
  streams: STREAMS,
  timeline: null,
  timeline_note: "No computed time series: the equilibrium gasifier (M4) is time-independent.",
  temperature_scale_c: [25, 1200] as [number, number],
  representation: [],
  warnings: [],
  totals: { mass_in_kg_h: 230, mass_out_kg_h: 230, mass_residual: 0, energy_in_kw: 520, energy_out_kw: 520, heat_total_kw: 20, energy_residual: 1e-12, energy_missing: [] },
  sankey_mass: { nodes: ["Feedstock", "Gasifier"], links: [{ source: "Feedstock", target: "Gasifier", value: 100, stream: "S1" }] },
  sankey_energy: null,
};
const TWIN: TwinOut = { ...COMMON, units: [gasifier(800, 80)], run_id: RUN, run_kind: "gasification", run_name: "M4 run", run_code_version: "c", basis_note: null, reproduced: true, assumptions: ["Re-solved."], request: REQUEST };
const whatIfOf = (r: FlowsheetIn): TwinWhatIfOut => ({ ...COMMON, units: [gasifier(r.gasifier!.temperature_c!, 84)], source: "what-if", saved: false, feed_run_id: FEED, assumptions: ["Unsaved what-if state."], request: r });
const SWEEP: SensitivityOut = {
  variable: "gasifier.temperature_c",
  label: "Gasifier temperature",
  unit: "°C",
  base_value: 800,
  model: "flowsheet 1.0.0",
  outputs: [{ id: "R-301.gas_lhv_mj_nm3", label: "Dry gas LHV", unit: "MJ/Nm³", unit_id: "R-301" }],
  points: [
    { value: 700, outcome: "ok", detail: null, checks_passed: true, outputs: { "R-301.gas_lhv_mj_nm3": 5 } },
    { value: 900, outcome: "refused", detail: "gasifier.temperature_c: outside the model range", checks_passed: null, outputs: {} },
  ],
  notes: ["Each point is a separate steady-state solve by M3."],
};
const G1: G1StateOut = {
  study: "G1",
  agent: "air",
  temperature_c: 800,
  equivalence_ratio: 0.3,
  outcome: "ok",
  detail: null,
  within_default_bounds: true,
  default_bounds: { temperature_c: [600, 1200], equivalence_ratio: [0.01, 0.99] },
  objectives: [
    { id: "O-G1", label: "Cold gas efficiency (LHV basis)", sense: "max", value: 0.8, unit: "1", provenance: "engineering_calculation" },
    { id: "O-G4", label: "External heat demand Q⁺ = max(Q, 0)", sense: "min", value: 0.7, unit: "MJ/kg dry fuel", provenance: "engineering_calculation" },
  ],
  constraints: [],
  cv: 0,
  route_checks_passed: true,
  audit_passed: true,
  worst_agreement: ["cge", 1e-12],
  labels: ["optimum of the equilibrium model", "not experimentally validated"],
  notes: [],
};

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  );
}

function mock(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/v1/health": HEALTHY,
    "GET /api/v1/runs": RUNS,
    [`GET /api/v1/twin/${RUN}`]: TWIN,
    [`GET /api/v1/twin/${OTHER}`]: { ...TWIN, run_id: OTHER, run_name: "Hot run", units: [gasifier(850, 82)] },
    "POST /api/v1/twin/what-if": (b: unknown) => ({ json: whatIfOf(b as FlowsheetIn) }),
    "POST /api/v1/twin/sensitivity": SWEEP,
    "POST /api/v1/twin/objectives": G1,
    ...extra,
  });
}
const bodies = (f: ReturnType<typeof mockApi>, path: string) => f.mock.calls.filter(([u, i]) => String(u).endsWith(path) && i?.method === "POST").map(([, i]) => JSON.parse(String(i!.body)));

describe("Digital Twin analyses", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("solves an unsaved what-if state, labels it, compares it with the saved run and returns", async () => {
    const f = mock();
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Interactive reactor parameters (what-if)", {}, { timeout: 5000 })).closest("section")!;
    fireEvent.change(within(panel).getByRole("spinbutton", { name: /^Gasifier temperature/ }), { target: { value: "900" } });
    fireEvent.click(within(panel).getByRole("button", { name: /Solve what-if/ }));
    expect(await screen.findByText(/Unsaved what-if state: solved by the models, not stored/)).toBeInTheDocument();
    const [sent] = bodies(f, "/api/v1/twin/what-if");
    expect(sent.gasifier).toEqual({ ...REQUEST.gasifier, temperature_c: 900 }); // only the edited input changes
    expect(sent.feed_run_id).toBe(FEED);
    expect(screen.getByTestId("plant-scene")).toHaveTextContent("R-301@900");
    expect(screen.getByText("Unsaved what-if · not stored")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "State comparison" });
    expect(within(table).getByText("What-if (Δ)")).toBeInTheDocument();
    expect(within(table).getByText("(+100.00)")).toBeInTheDocument(); // outlet temperature 800 → 900
    expect(within(panel).getByText(/Inputs changed from the saved run: gasifier.temperature_c/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Back to the saved run" }));
    await waitFor(() => expect(screen.getByTestId("plant-scene")).toHaveTextContent("R-301@800"));
    expect(screen.getByText("Twin state from the backend")).toBeInTheDocument();
  });

  it("refuses an inadmissible what-if in the browser and shows model refusals at the field", async () => {
    const f = mock({ "POST /api/v1/twin/what-if": () => ({ status: 422, json: { detail: "temperature_c: outside", errors: [{ field: "temperature_c", loc: ["body", "gasifier", "temperature_c"], message: "outside the validated range" }] } }) });
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Interactive reactor parameters (what-if)", {}, { timeout: 5000 })).closest("section")!;
    fireEvent.change(within(panel).getByRole("spinbutton", { name: /^Feed rate/ }), { target: { value: "0" } });
    fireEvent.click(within(panel).getByRole("button", { name: /Solve what-if/ }));
    await waitFor(() => expect(within(panel).getByRole("spinbutton", { name: /^Feed rate/ })).toHaveAttribute("aria-invalid", "true"));
    expect(bodies(f, "/api/v1/twin/what-if")).toHaveLength(0);
    fireEvent.change(within(panel).getByRole("spinbutton", { name: /^Feed rate/ }), { target: { value: "100" } });
    fireEvent.change(within(panel).getByRole("spinbutton", { name: /^Gasifier temperature/ }), { target: { value: "5000" } });
    fireEvent.click(within(panel).getByRole("button", { name: /Solve what-if/ }));
    expect(await within(panel).findByText("outside the validated range")).toBeInTheDocument();
  });

  it("runs a sensitivity sweep around the shown state and lists refused points", async () => {
    const f = mock();
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Sensitivity analysis (one variable at a time)", {}, { timeout: 5000 })).closest("section")!;
    fireEvent.click(within(panel).getByRole("button", { name: /Run sweep/ }));
    expect(await within(panel).findByText("Sensitivity chart")).toBeInTheDocument();
    const [sent] = bodies(f, "/api/v1/twin/sensitivity");
    expect(sent.variable).toBe("gasifier.temperature_c");
    expect(sent.values).toHaveLength(9);
    expect(sent.values[0]).toBe(700);
    expect(sent.values[8]).toBe(900);
    expect(sent.request).toEqual(REQUEST);
    expect(within(panel).getByText(/900: refused — gasifier.temperature_c: outside the model range/)).toBeInTheDocument();
    expect(within(panel).getByText(/1 of 2 points solved/)).toBeInTheDocument();
  });

  it("shows the G1 objectives of the state with no default constraints, and checks entered thresholds", async () => {
    const f = mock();
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Optimization objectives and constraints (G1, this state)", {}, { timeout: 5000 })).closest("section")!;
    expect(await within(panel).findByText("Evaluated · feasible")).toBeInTheDocument();
    expect(within(panel).getByText(/No search is run/)).toBeInTheDocument();
    expect(within(panel).getByText("not experimentally validated")).toBeInTheDocument();
    expect(bodies(f, "/api/v1/twin/objectives")[0]).toEqual({ request: REQUEST, constraints: {} });
    fireEvent.change(within(panel).getByLabelText(/C-G3/), { target: { value: "5.5" } });
    fireEvent.click(within(panel).getByRole("button", { name: /Check constraints/ }));
    await waitFor(() => expect(bodies(f, "/api/v1/twin/objectives").at(-1)).toEqual({ request: REQUEST, constraints: { min_gas_lhv_mj_nm3: 5.5 } }));
  });

  it("compares the state with other saved runs, each recomputed by the twin", async () => {
    const f = mock();
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Process performance comparison (computed)", {}, { timeout: 5000 })).closest("section")!;
    const picker = within(panel).getByLabelText(/Add a saved run/);
    await waitFor(() => expect(within(picker).getByRole("option", { name: /Hot run/ })).toBeInTheDocument());
    expect(within(picker).queryByRole("option", { name: /M4 run/ })).toBeNull(); // the shown run is already the first column
    fireEvent.change(picker, { target: { value: OTHER } });
    expect(await within(panel).findByText(/Hot run · 44444444/)).toBeInTheDocument();
    expect(within(panel).getByText("(+50.00)")).toBeInTheDocument(); // outlet temperature 800 → 850
    expect(f.mock.calls.some(([u]) => String(u).endsWith(`/api/v1/twin/${OTHER}`))).toBe(true);
  });

  it("shows the material and energy flows of the state", async () => {
    mock();
    renderAt(`/twin?run=${RUN}`);
    const panel = (await screen.findByText("Material and energy flows (M3 solution)", {}, { timeout: 5000 })).closest("section")!;
    expect(within(panel).getByText("Mass flow Sankey")).toBeInTheDocument();
    expect(within(within(panel).getByRole("table", { name: "Streams" }).querySelector("tbody")!).getAllByRole("row")).toHaveLength(2);
    fireEvent.click(within(panel).getByRole("radio", { name: "Energy" }));
    expect(within(panel).getByText("No energy Sankey")).toBeInTheDocument();
  });
});
