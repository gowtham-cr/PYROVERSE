import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunOut } from "../../api/client";
import { mockApi } from "../../test/fetchMock";
import { OptimizationSection } from "./OptimizationSection";

vi.mock("../../charts/Chart", () => ({
  Chart: ({ label }: { label: string }) => <div data-testid="chart" aria-label={label} />,
}));

const EST_FEED = {
  id: "11111111-1111-1111-1111-111111111111",
  kind: "biomass_characterization",
  name: "Sugarcane bagasse — Nunes et al. (2021)",
  model_id: "biomass.characterization.definitional",
  model_version: "1.0.0",
  code_version: "abc",
  status: "succeeded",
  created_at: "2026-12-05T00:00:00Z",
  inputs: {},
  outputs: {
    heating_value: {
      method: "channiwala_parikh_2002",
      hhv_db: { value: 19.12, unit: "MJ/kg", provenance: "estimated_correlation" },
    },
  },
} as unknown as RunOut;

const NO_HHV_FEED = {
  ...EST_FEED,
  id: "22222222-2222-2222-2222-222222222222",
  name: "Feed without HHV",
  outputs: { heating_value: { method: null, hhv_db: null } },
} as unknown as RunOut;

const CATALOG = {
  study_types: [
    { id: "G1", name: "Gasifier, specified temperature", status: "enabled" },
    { id: "G2", name: "Gasifier, autothermal", status: "not_enabled" },
    { id: "P1", name: "Pyrolysis temperature programme", status: "not_enabled" },
  ],
  agents: [
    { id: "air", label: "Air", status: "enabled" },
    { id: "oxygen", label: "Oxygen", status: "enabled" },
    { id: "steam", label: "Steam", status: "not_enabled" },
    { id: "air_steam", label: "Air + steam", status: "not_enabled" },
  ],
  fixed_inputs: { pressure_kpa: 101.325, agent_temperature_c: 25.0, feed_basis: "per kg dry fuel (M4)" },
  variables: [],
  objectives: [],
  constraints: [],
  algorithm: { pymoo_version: "0.6.2", defaults: { pop_size: 40, n_gen: 50, seed: 42, repeats: 1 }, limits: { max_evaluations: 10000 } },
  budget: { max_study_budget_s: 1500, estimated_eval_ms_reference: 50 },
  scan_feeds: [],
  notes: [],
};

const STUDY_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const CAND_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const SAVED_RUN_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";

const STUDY = {
  id: STUDY_ID,
  name: "Bagasse G1 air study",
  study_type: "G1",
  status: "completed",
  feed_run_id: EST_FEED.id,
  hhv_provenance: "estimated_correlation",
  job_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  cancel_requested: false,
  n_evaluations: 24,
  n_feasible: 24,
  n_refused: 0,
  n_failed: 0,
  termination_reason: "generations",
  created_at: "2026-12-05T01:00:00Z",
  started_at: "2026-12-05T01:00:01Z",
  finished_at: "2026-12-05T01:00:10Z",
  last_progress_at: "2026-12-05T01:00:10Z",
  code_version: "abc",
  pymoo_version: "0.6.2",
  model_versions: {},
  algorithm: { pop_size: 12, n_gen: 2, seed: 42, repeats: 1 },
  config: {
    agent: "air",
    feed_run_name: EST_FEED.name,
    labels: [
      "optimum of the equilibrium model",
      "not experimentally validated",
      "estimated feed HHV (Channiwala & Parikh correlation)",
    ],
  },
  hypervolume_history: {
    feasible: true,
    margin: 0.1,
    history: [
      { batch: 1, hypervolume: 0.72, front_size: 4 },
      { batch: 2, hypervolume: 0.81, front_size: 6 },
    ],
  },
  summary: {
    front_size: 1,
    verified_count: 1,
    verification_failed_count: 0,
    flag_counts: { "at bound": 1 },
    grid_check: { status: "checked", n_t: 5, n_er: 5, points_evaluated: 25, igd: 0.0042, igd_plus: 0.0011, resolution_r: 0.02, grid_dominates_nsga2: 0 },
  },
  error: null,
};

const CANDIDATE = {
  id: CAND_ID,
  study_id: STUDY_ID,
  ordinal: 5,
  batch: 2,
  source: "search",
  variables: { temperature_c: 850.0, equivalence_ratio: 0.25 },
  objectives: {
    cge: { value: 0.9612, unit: "1", provenance: "estimated_correlation" },
    q_plus: { value: 1.42, unit: "MJ/kg dry fuel", provenance: "estimated_correlation" },
  },
  reported: {
    q: { value: 1.42, unit: "MJ/kg dry fuel", provenance: "estimated_correlation" },
    q_minus: { value: 0.0, unit: "MJ/kg dry fuel", provenance: "estimated_correlation" },
    gas_lhv_mj_nm3: { value: 6.45, unit: "MJ/Nm³", provenance: "engineering_calculation" },
    carbon_conversion: { value: 0.999, unit: "1", provenance: "engineering_calculation" },
    dry_gas_nm3_per_kg: { value: 2.31, unit: "Nm³/kg dry fuel", provenance: "engineering_calculation" },
  },
  constraints: { g: {}, cv: 0.0, scales: {} },
  outcome: "ok",
  failure: null,
  rank: 0,
  on_front: true,
  flags: ["at bound"],
  verified: true,
  verification: { max_diff: 0.0, audit_passed: true },
  run_id: null as string | null,
  created_at: "2026-12-05T01:00:05Z",
};

function renderOpt(runs: RunOut[] = [EST_FEED, NO_HHV_FEED]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <OptimizationSection biomassRuns={runs} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("M8 OptimizationSection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows study setup labels (PD-5 estimated HHV, D-OP-28 oxygen), displays verified Pareto results, and saves a candidate as a run", async () => {
    let saved = false;
    const fetchMock = mockApi({
      "GET /api/v1/optimize/catalog": CATALOG,
      "GET /api/v1/optimize/studies": [STUDY],
      [`GET /api/v1/optimize/studies/${STUDY_ID}`]: STUDY,
      [`GET /api/v1/optimize/studies/${STUDY_ID}/candidates`]: (_body: unknown, url: string) => ({
        json: url.includes("verified=false")
          ? { items: [], total: 0, limit: 200, offset: 0 }
          : { items: [{ ...CANDIDATE, run_id: saved ? SAVED_RUN_ID : null }], total: 1, limit: 500, offset: 0 },
      }),
      [`POST /api/v1/optimize/studies/${STUDY_ID}/candidates/${CAND_ID}/run`]: () => {
        saved = true;
        return { status: 201, json: { id: SAVED_RUN_ID, kind: "gasification" } };
      },
    });

    renderOpt();

    // Study-level labels and verified candidate appear
    expect(await screen.findByText("optimum of the equilibrium model")).toBeInTheDocument();
    expect(screen.getByText("not experimentally validated")).toBeInTheDocument();
    expect(screen.getByText("estimated feed HHV (Channiwala & Parikh correlation)")).toBeInTheDocument();
    expect(screen.getByText("G2 not enabled")).toBeInTheDocument();
    expect(screen.getByText("P1 not enabled")).toBeInTheDocument();
    expect(await screen.findByText("0.9612")).toBeInTheDocument();
    expect(screen.getByText("at bound")).toBeInTheDocument();
    // The grid check shows IGD+ (the Q7(b) criterion as amended 2026-12-08) and plain IGD with r.
    expect(screen.getByText("IGD⁺: 0.00110")).toBeInTheDocument();
    expect(screen.getByText(/IGD: 0\.00420 \(grid r = 0\.02000\)/)).toBeInTheDocument();
    expect(screen.getAllByText("Corr").length).toBeGreaterThanOrEqual(2);

    // Selecting estimated-HHV feed labels it BEFORE study starts (PD-5)
    fireEvent.change(screen.getByLabelText(/Feed run/), { target: { value: EST_FEED.id } });
    expect(screen.getByText(/HHV 19.12 MJ\/kg db · estimated feed HHV/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start optimization study" })).toBeEnabled();

    // Selecting oxygen shows oxygen-energy note (D-OP-28)
    fireEvent.click(screen.getByRole("radio", { name: "Oxygen" }));
    expect(screen.getByText(/energy to produce the oxygen is not counted/)).toBeInTheDocument();

    // Selecting feed without HHV disables Start
    fireEvent.change(screen.getByLabelText(/Feed run/), { target: { value: NO_HHV_FEED.id } });
    expect(screen.getByRole("button", { name: "Start optimization study" })).toBeDisabled();

    // Save verified candidate as a normal gasification run (D-OP-18)
    fireEvent.click(screen.getByRole("button", { name: "Save as run" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u) === `/api/v1/optimize/studies/${STUDY_ID}/candidates/${CAND_ID}/run` && i?.method === "POST",
        ),
      ).toBe(true),
    );
    expect(await screen.findByRole("link", { name: "Report" })).toHaveAttribute("href", `/reports?run=${SAVED_RUN_ID}`);
    expect(screen.getByRole("link", { name: "Twin" })).toHaveAttribute("href", `/twin?run=${SAVED_RUN_ID}`);
    expect(screen.getByRole("link", { name: "Audit" })).toHaveAttribute("href", `/calculations?run=${SAVED_RUN_ID}`);
  });
});
