import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { buildRequest, EMPTY_FORM } from "./model";

vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const FEED_ID = "11111111-1111-1111-1111-111111111111";
const q = (value: number, unit: string, provenance = "engineering_calculation") => ({
  value,
  unit,
  provenance,
  basis: null,
  source: "pyrolysis.kinetics.thurner_mann_1980",
  assumptions: [],
  warnings: [],
});

const OUT = {
  model_id: "pyrolysis.unit.isothermal_particle",
  model_version: "1.0.0",
  feed_run_id: FEED_ID,
  feed_name: "Feed A",
  series: { t_min: [0, 1, 2], temperature_c: [25, 200, 375], wood: [1, 0.5, 0], gas: [0, 0.1, 0.19], tar: [0, 0.25, 0.51], char: [0, 0.15, 0.3] },
  yields_daf: { wood: q(0, "kg/kg daf"), gas: q(0.1891, "kg/kg daf"), tar: q(0.5096, "kg/kg daf"), char: q(0.3013, "kg/kg daf") },
  flows_kg_h: { water_vapour: q(1, "kg/h"), gas: q(1.6, "kg/h"), tar: q(4.4, "kg/h"), char: q(2.6, "kg/h"), unconverted: q(0, "kg/h"), ash: q(0.45, "kg/h") },
  mass_balance_residual_kg_h: 0,
  energy: {
    drying_kw: q(0.87, "kW"),
    reaction_25c_kw: null,
    reaction_25c_mj_per_kg_converted: null,
    sensible_kw: null,
    total_kw: null,
    gas_hhv_mj_kg: null,
    missing: ["gas composition", "char HHV", "tar HHV", "solid residue heat capacity", "tar enthalpy rise to vapour"],
  },
  conversion_outside_fitted: 0.174,
  kinetics: {
    id: "pyrolysis.kinetics.thurner_mann_1980",
    version: "1.0.0",
    label: "Thurner, Mann & Beck (1980), oak sawdust",
    citation: "F. Thurner, U. Mann and S. R. Beck, Kinetic investigation of wood pyrolysis",
    location: "Table 2",
    material: "Missouri oak sawdust",
    fitted_range_c: [325, 385],
    investigated_range_c: [300, 400],
    kinetic_control_below_c: 450,
    reactions: [{ product: "gas", a_printed: 860700, a_unit_printed: "1/min", a_per_s: 14345, e_kj_mol: 88.6, e_ci90_kj_mol: 23.1 }],
  },
  feed_heating_value_method: "measured",
  warnings: ["17.4 % of the conversion happened outside the fitted temperature range 325–385 °C."],
  assumptions: ["Primary reactions only"],
  references: { thurner_mann_1980: "Thurner et al. 1980" },
};

function renderAt(path = "/pyrolysis") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const RUNS = [{ id: FEED_ID, kind: "biomass_characterization", name: "Feed A", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" }];

describe("pyrolysis request", () => {
  it("needs a feedstock and leaves unavailable product data empty, never estimated", () => {
    const missing = buildRequest(EMPTY_FORM);
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.errors.feed_run_id).toBeTruthy();
    const built = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID });
    expect(built.ok && built.request).toMatchObject({
      programme: { t0_c: 25, tf_c: 375, heating_rate_k_min: 10, hold_min: 30 },
      products: { gas_composition_mol_pct: null, char_hhv_mj_kg: null, tar_hhv_mj_kg: null },
    });
  });
});

describe("pyrolysis workspace", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs the backend simulation and shows yields, balances, validity and the source", async () => {
    const fetchMock = mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "POST /api/v1/pyrolysis/simulate": OUT,
    });
    renderAt();
    const select = await screen.findByRole("combobox", { name: /Feedstock/ });
    await screen.findByRole("option", { name: /Feed A/ });
    fireEvent.change(select, { target: { value: FEED_ID } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Gas CO(?!2)/ }), { target: { value: "40" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Gas CO2/ }), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: /Run simulation/ }));
    const results = await screen.findByTestId("pyrolysis-results");
    const body = JSON.parse(String(fetchMock.mock.calls.find(([u]) => String(u).includes("simulate"))![1]!.body));
    expect(body).toMatchObject({ feed_run_id: FEED_ID, products: { gas_composition_mol_pct: { CO: 40, CO2: 60 } } });
    expect(results).toHaveTextContent("0.301");
    expect(results).toHaveTextContent(/Energy balance incomplete — needs: gas composition, char HHV/);
    expect(results).toHaveTextContent("Nothing is estimated to fill the gaps.");
    expect(results).toHaveTextContent("17.4 % of the conversion happened outside the fitted temperature range");
    expect(results).toHaveTextContent("8.607e+5 1/min");
    expect(screen.getByText("Calculated by backend")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save run/ })).toBeEnabled();
  });

  it("shows a backend refusal at the field and does not show results", async () => {
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "POST /api/v1/pyrolysis/simulate": () => ({
        status: 422,
        json: {
          title: "Validation failed",
          status: 422,
          detail: "tf_c: 445 °C ...",
          request_id: "r1",
          errors: [{ field: "tf_c", loc: ["body", "programme", "tf_c"], message: "no verified kinetics above 450 °C", type: "pyrolysis_error" }],
        },
      }),
    });
    renderAt();
    const select = await screen.findByRole("combobox", { name: /Feedstock/ });
    await screen.findByRole("option", { name: /Feed A/ });
    fireEvent.change(select, { target: { value: FEED_ID } });
    fireEvent.click(screen.getByRole("button", { name: /Run simulation/ }));
    expect(await screen.findByText("no verified kinetics above 450 °C")).toBeInTheDocument();
    expect(screen.queryByTestId("pyrolysis-results")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save run/ })).toBeDisabled();
  });
});
