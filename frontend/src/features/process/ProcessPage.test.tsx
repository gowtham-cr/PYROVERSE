import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { buildRequest, EMPTY_FORM } from "./flowsheetModel";

vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const FEED_ID = "33333333-3333-3333-3333-333333333333";
const RUNS = [{ id: FEED_ID, kind: "biomass_characterization", name: "Bagasse", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" }];

const stream = (id: string, name: string, source: string, target: string, mass: number, energy: number | null) => ({
  id,
  name,
  kind: "gas",
  source,
  target,
  mass_kg_h: mass,
  temperature_c: 800,
  components_kg_h: { H2: 1.5, CO: 20 },
  elements_kg_h: null,
  energy_kw: energy,
  energy_note: energy === null ? "needs gas composition" : null,
  provenance: "engineering_calculation",
});
const unit = (id: string, name: string, energyResidual: number | null) => ({
  id,
  name,
  model: "m",
  inlets: [],
  outlets: [],
  heat_kw: 12.3,
  mass_residual: 5.8e-14,
  element_residual: null,
  element_note: "not checkable",
  energy_residual: energyResidual,
  energy_note: "x",
  summary: { h2_dry: 0.24, co_dry: 0.27, gas_lhv_mj_nm3: 6.02, carbon_conversion: 1 },
});

const OUT = {
  model_id: "flowsheet.sequential_modular",
  model_version: "1.0.0",
  feed_run_id: FEED_ID,
  feed_name: "Bagasse",
  route: "A",
  description: "Direct gasification: feed → gasifier → product gas and solid residue",
  streams: [stream("S1", "Biomass feed", "Feedstock", "R-301", 100, 520.1), stream("S2-syngas", "Syngas (equilibrium)", "R-301", "Product gas", 254.4, 430.2)],
  units: [unit("R-301", "Gasifier (0-D equilibrium)", 2.3e-11)],
  mass_in_kg_h: 351.2,
  mass_out_kg_h: 351.2,
  mass_residual: 5.8e-14,
  energy_in_kw: 520.1,
  energy_out_kw: 532.4,
  heat_total_kw: 12.3,
  energy_residual: 2.3e-11,
  energy_missing: [],
  sankey_mass: { nodes: ["Feedstock", "Gasifier (0-D equilibrium)", "Product gas"], links: [{ source: "Feedstock", target: "Gasifier (0-D equilibrium)", value: 100, stream: "S1" }] },
  sankey_energy: { nodes: ["Feedstock", "Gasifier (0-D equilibrium)"], links: [{ source: "Feedstock", target: "Gasifier (0-D equilibrium)", value: 520.1, stream: "S1" }] },
  checks_passed: true,
  tolerances: { mass_relative: 1e-8, energy_relative_to_feed: 1e-6 },
  warnings: [],
  assumptions: ["Sequential solution of an acyclic template route (D-FS-3, D-FS-4); every unit uses its verified model unchanged."],
};

function renderAt(path = "/process") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("flowsheet request", () => {
  it("includes only the units a route uses and needs char data for route C", () => {
    const a = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID, route: "A" });
    expect(a.ok && a.request).toMatchObject({ route: "A", programme: null, char: null, gasifier: { agent: "air", temperature_c: 800 } });
    const b = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID, route: "B" });
    expect(b.ok && b.request).toMatchObject({ route: "B", gasifier: null, programme: { tf_c: 375 } });
    const c = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID, route: "C" });
    expect(c.ok).toBe(false);
    expect(!c.ok && c.errors.char_c && c.errors.char_hhv_mj_kg).toBeTruthy();
  });
});

// The page renders the PFD and both Sankey charts: 1.4–2.2 s per test on an idle machine, over the 5 s default when the
// CPU is about three times slower (seen 2026-12-04 under load). 20 s keeps that margin.
describe("process configuration", { timeout: 20_000 }, () => {
  afterEach(() => vi.unstubAllGlobals());

  async function selectFeed() {
    const select = await screen.findByRole("combobox", { name: /Feedstock/ });
    await screen.findByRole("option", { name: /Bagasse/ });
    fireEvent.change(select, { target: { value: FEED_ID } });
  }

  it("solves route A and shows closure checks, stream table and both Sankey diagrams", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/flowsheets/solve": OUT });
    renderAt();
    await selectFeed();
    fireEvent.click(screen.getByRole("button", { name: /Solve flowsheet/ }));
    const results = await screen.findByTestId("flowsheet-results");
    const body = JSON.parse(String(fetchMock.mock.calls.find(([u]) => String(u).includes("flowsheets/solve"))![1]!.body));
    expect(body).toMatchObject({ route: "A", feed_run_id: FEED_ID, gasifier: { agent: "air" } });
    expect(results).toHaveTextContent("Pass");
    expect(results).toHaveTextContent("S2-syngas");
    expect(screen.getByText("Mass Sankey diagram")).toBeInTheDocument();
    expect(screen.getByText("Energy Sankey diagram")).toBeInTheDocument();
  });

  it("shows the route's units and marks unmodelled units", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS });
    renderAt();
    await selectFeed();
    expect(screen.getByRole("button", { name: /R-301 Downdraft gasifier, in the selected route/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /E-203 Condenser, not modelled/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: /Route/ }), { target: { value: "C" } });
    expect(await screen.findByText(/Measured char composition/)).toBeInTheDocument();
  });

  it("inspects the selected unit with its computed balance and streams from the last solve", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/flowsheets/solve": OUT });
    renderAt();
    await selectFeed();
    const inspector = screen.getByRole("complementary", { name: "Equipment inspector" });
    expect(inspector).toHaveTextContent("R-301");
    expect(inspector).toHaveTextContent("Solve the flowsheet to see this unit's computed streams and balances.");
    fireEvent.click(screen.getByRole("button", { name: /Solve flowsheet/ }));
    await screen.findByTestId("flowsheet-results");
    const computed = within(inspector).getByRole("region", { name: "Computed in the last solve" });
    expect(computed).toHaveTextContent("12.300 kW");
    expect(computed).toHaveTextContent("S1");
    expect(computed).toHaveTextContent("S2-syngas");
    expect(screen.getByText("Values from the last solve")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^R-201 Pyrolyzer/ }));
    expect(inspector).toHaveTextContent("Not part of route A: nothing is computed for this unit.");
  });

  it("falls back to the 2D schematic without WebGL, with zoom and reset", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS });
    renderAt();
    const view = (await screen.findByTestId("pfd-2d")).querySelector("g[transform]")!;
    expect(screen.getByRole("radio", { name: /3D/ })).toBeDisabled();
    expect(view.getAttribute("transform")).toContain("scale(1)");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(view.getAttribute("transform")).toContain("scale(1.35)");
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(view.getAttribute("transform")).toBe("translate(0 0) scale(1)");
  });

  it("reports an incomplete energy balance instead of estimating it", async () => {
    const incomplete = { ...OUT, energy_residual: null, sankey_energy: null, energy_missing: ["Vapours and gas: needs gas composition"] };
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/flowsheets/solve": incomplete });
    renderAt();
    await selectFeed();
    fireEvent.click(screen.getByRole("button", { name: /Solve flowsheet/ }));
    const results = await screen.findByTestId("flowsheet-results");
    expect(results).toHaveTextContent("Energy balance incomplete");
    expect(results).toHaveTextContent("Nothing is estimated to fill the gaps.");
  });
});
