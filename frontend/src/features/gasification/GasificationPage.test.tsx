import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { buildRequest, EMPTY_FORM } from "./model";

vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const FEED_ID = "22222222-2222-2222-2222-222222222222";
const q = (value: number, unit: string, provenance = "engineering_calculation") => ({
  value,
  unit,
  provenance,
  basis: null,
  source: "gasification.equilibrium.gibbs_0d",
  assumptions: [],
  warnings: [],
});
const frac = (v: number) => q(v, "mol/mol");

const OUT = {
  model_id: "gasification.equilibrium.gibbs_0d",
  model_version: "1.0.0",
  feed_run_id: FEED_ID,
  feed_name: "Bagasse",
  temperature_c: q(800, "°C", "user_input"),
  composition_wet: { H2: frac(0.2), CO: frac(0.2), CO2: frac(0.07), CH4: frac(0.0003), H2O: frac(0.2), N2: frac(0.33), O2: frac(0) },
  composition_dry: { H2: frac(0.2521), CO: frac(0.2516), CO2: frac(0.0874), CH4: frac(0.0003), N2: frac(0.4087), O2: frac(0) },
  composition_dry_n2_free: { H2: frac(0.43), CO: frac(0.42), CO2: frac(0.15), CH4: frac(0.0005), O2: frac(0) },
  gas_yield_dry_nm3_per_kg: q(2.602, "Nm3/kg dry fuel"),
  gas_lhv_mj_nm3: q(5.905, "MJ/Nm3"),
  gas_hhv_mj_nm3: q(6.4, "MJ/Nm3"),
  carbon_conversion: q(1, "1"),
  char_kg_per_kg: q(0, "kg/kg dry fuel"),
  cold_gas_efficiency_lhv: q(0.856, "1", "estimated_correlation"),
  cold_gas_efficiency_hhv: q(0.83, "1", "estimated_correlation"),
  heat_duty_mj_per_kg: q(0.586, "MJ/kg dry fuel", "estimated_correlation"),
  heat_duty_kw: null,
  flows: {},
  balance: { mass_in_kg_per_kg: 5.1, mass_out_kg_per_kg: 5.1, mass_residual_kg_per_kg: -5e-10, element_residual: 3e-10, post_check_kj: 1.6e-11 },
  stoichiometric_o2_mol_per_kg: 39.6,
  sweep: { temperature_c: [600, 800, 1200], H2: [0.3, 0.25, 0.24], CO: [0.2, 0.25, 0.26], CO2: [0.1, 0.09, 0.08], CH4: [0.02, 0, 0], carbon_conversion: [0.9, 1, 1] },
  feed_heating_value_method: "channiwala_parikh_2002",
  temperature_limits_c: [600, 1200],
  warnings: ["The feed HHV is a correlation estimate: the energy balance and cold gas efficiency are estimates."],
  assumptions: ["Thermodynamic equilibrium at the stated temperature and pressure (perfect mixing, infinite residence time)."],
  missing: [],
  references: { cantera_nasa: "Cantera NASA data", janaf: "JANAF" },
};

const RUNS = [{ id: FEED_ID, kind: "biomass_characterization", name: "Bagasse", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" }];

function renderAt(path = "/gasification") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("gasification request", () => {
  it("sends only the agent quantities that apply", () => {
    const air = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID });
    expect(air.ok && air.request).toMatchObject({ agent: "air", equivalence_ratio: 0.3, steam_to_biomass: null, temperature_c: 800 });
    const steam = buildRequest({ ...EMPTY_FORM, feed_run_id: FEED_ID, agent: "steam", temperature_mode: "adiabatic" });
    expect(steam.ok && steam.request).toMatchObject({ agent: "steam", equivalence_ratio: null, steam_to_biomass: 0.5, temperature_c: null });
  });
});

describe("gasification workspace", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function selectFeed() {
    const select = await screen.findByRole("combobox", { name: /Feedstock/ });
    await screen.findByRole("option", { name: /Bagasse/ });
    fireEvent.change(select, { target: { value: FEED_ID } });
  }

  it("runs the equilibrium and shows composition, performance, balances and estimate labels", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/gasification/simulate": OUT });
    renderAt();
    await selectFeed();
    fireEvent.click(screen.getByRole("button", { name: /Run equilibrium/ }));
    const results = await screen.findByTestId("gasification-results");
    const body = JSON.parse(String(fetchMock.mock.calls.find(([u]) => String(u).includes("gasification/simulate"))![1]!.body));
    expect(body).toMatchObject({ feed_run_id: FEED_ID, agent: "air", equivalence_ratio: 0.3, temperature_c: 800 });
    expect(results).toHaveTextContent("25.2"); // H2 dry mol%
    expect(results).toHaveTextContent("5.91"); // gas LHV MJ/Nm3
    expect(results).toHaveTextContent("85.6"); // cold gas efficiency %
    expect(results).toHaveTextContent("The feed HHV is a correlation estimate");
    expect(results).toHaveTextContent("No experimental validation is claimed");
    expect(results.querySelectorAll('[title="Estimated with a published correlation"]').length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Save run/ })).toBeEnabled();
  });

  it("shows a temperature refusal at the field", async () => {
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "POST /api/v1/gasification/simulate": () => ({
        status: 422,
        json: {
          title: "Validation failed",
          status: 422,
          detail: "temperature_c: …",
          request_id: "r1",
          errors: [{ field: "temperature_c", loc: ["body", "temperature_c"], message: "must be between 600 and 1200 °C", type: "characterization_error" }],
        },
      }),
    });
    renderAt();
    await selectFeed();
    fireEvent.change(screen.getByRole("spinbutton", { name: /Reactor temperature/ }), { target: { value: "1300" } });
    fireEvent.click(screen.getByRole("button", { name: /Run equilibrium/ }));
    expect(await screen.findByText("must be between 600 and 1200 °C")).toBeInTheDocument();
    expect(screen.queryByTestId("gasification-results")).not.toBeInTheDocument();
  });

  it("switches inputs with the agent: steam shows the steam ratio and hides ER", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS });
    renderAt();
    await selectFeed();
    expect(screen.getByRole("spinbutton", { name: /Equivalence ratio/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Steam" }));
    expect(screen.queryByRole("spinbutton", { name: /Equivalence ratio/ })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: /Steam-to-biomass/ })).toBeInTheDocument();
  });
});
