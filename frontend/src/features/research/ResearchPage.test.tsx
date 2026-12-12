import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { useUserMode } from "../../stores/userMode";
import { HEALTHY, mockApi } from "../../test/fetchMock";

function renderResearch() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: ["/research"] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const VALIDATION_FIXTURE = {
  dataset_id: "gil2022_gasification",
  title: "Gil et al. (2022) — Experimental air–steam biomass gasification benchmark",
  citation: "Gil et al. (2022), Experimental biomass gasification dataset, Zenodo 7358117.",
  doi: "10.5281/zenodo.7358117",
  license: "CC-BY-4.0",
  file_sha256: "a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef",
  model_id: "gasification.equilibrium.gibbs_0d",
  model_version: "1.0.0",
  n_runs: 2,
  n_feedstocks: 2,
  metrics: [
    { species: "H₂ (dry, N₂-free)", unit: "mol%", n: 2, mae: 4.2, rmse: 4.8, mean_bias: 3.1 },
    { species: "CO (dry, N₂-free)", unit: "mol%", n: 2, mae: 3.5, rmse: 4.0, mean_bias: -1.2 },
  ],
  rows: [
    {
      row_index: 1,
      biomass: "Pine sawdust",
      temperature_c: 800,
      equivalence_ratio: 0.25,
      steam_to_biomass: 0.5,
      hhv_mj_kg: 19.6,
      exp_h2_pct: 32.1,
      sim_h2_pct: 36.4,
      exp_co_pct: 28.0,
      sim_co_pct: 26.5,
      exp_co2_pct: 29.0,
      sim_co2_pct: 34.1,
      exp_ch4_pct: 8.5,
      sim_ch4_pct: 0.3,
      exp_gas_yield: 1.45,
      sim_gas_yield: 1.72,
      sim_cge_lhv_pct: 74.2,
      mass_residual: 1.2e-15,
    },
    {
      row_index: 2,
      biomass: "Olive pomace",
      temperature_c: 850,
      equivalence_ratio: 0.3,
      steam_to_biomass: 0.4,
      hhv_mj_kg: 20.4,
      exp_h2_pct: 29.5,
      sim_h2_pct: 33.6,
      exp_co_pct: 25.1,
      sim_co_pct: 24.2,
      exp_co2_pct: 31.2,
      sim_co2_pct: 38.0,
      exp_ch4_pct: 7.4,
      sim_ch4_pct: 0.1,
      exp_gas_yield: 1.55,
      sim_gas_yield: 1.81,
      sim_cge_lhv_pct: 72.1,
      mass_residual: 8.9e-16,
    },
  ],
  limitations: [
    "M4 is a 0-D thermodynamic Gibbs equilibrium model (infinite residence time, complete tar cracking).",
  ],
};

describe("Research validation page (/research)", () => {
  beforeEach(() => {
    useUserMode.setState({ mode: "researcher" });
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/validation/gasification": VALIDATION_FIXTURE,
      "GET /api/v1/ml/datasets": { datasets: [], curations: {} },
      "GET /api/v1/references": [
        {
          key: "thurner1980",
          citation: "Thurner, Mann & Beck (1980), Kinetic investigation of wood pyrolysis, Ind. Eng. Chem. Process Des. Dev.",
          doi: "10.1021/i200014a015",
          url: "https://doi.org/10.1021/i200014a015",
          notes: "Primary wood pyrolysis kinetics",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("renders parity plot, MAE/RMSE table, feedstock filter, SHA-256 provenance, and DOI references", async () => {
    renderResearch();
    expect(await screen.findByTestId("gasification-validation")).toBeInTheDocument();
    expect(screen.getByText("10.5281/zenodo.7358117")).toBeInTheDocument();
    expect(screen.getAllByText(/a1b2c3d4e5f607/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("H₂ (dry, N₂-free)")).toBeInTheDocument();
    expect(screen.getByText("4.200")).toBeInTheDocument();
    expect(screen.getAllByText("Pine sawdust").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Olive pomace").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("doi:10.1021/i200014a015")).toBeInTheDocument();

    // Filter table by feedstock
    fireEvent.change(screen.getByLabelText("Filter by feedstock"), { target: { value: "Pine sawdust" } });
    expect(screen.getByText("Experimental vs. simulated runs (1 of 2)")).toBeInTheDocument();
  });
});
