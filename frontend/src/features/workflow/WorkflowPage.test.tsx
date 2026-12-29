import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";

vi.mock("../twin/PlantScene", () => ({
  PlantScene: () => <div data-testid="embedded-plant-scene">3D Plant Twin</div>,
}));
vi.mock("../../charts/Chart", () => ({
  Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div>,
}));

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  );
}

const AUTO_RES = {
  preview: {
    filename: "bagasse.xlsx",
    format: "xlsx",
    file_size_bytes: 1200,
    file_sha256: "abc123def456",
    sheet_name: "Feedstocks",
    available_sheets: ["Readme", "Feedstocks"],
    total_rows: 1,
    columns: [
      { index: 0, name: "Sample", detected_type: "text", non_empty_count: 1, missing_count: 0, sample_values: ["Bagasse"], suggested_field: "name", match_confidence: "high", match_reason: "Matched", detected_unit: null, detected_basis: null },
      { index: 1, name: "VM (%)", detected_type: "number", non_empty_count: 1, missing_count: 0, sample_values: ["82.2"], suggested_field: "volatile_matter", match_confidence: "high", match_reason: "Matched", detected_unit: "wt%", detected_basis: "db" },
      { index: 2, name: "Ash Content (%)", detected_type: "number", non_empty_count: 1, missing_count: 0, sample_values: ["1.4"], suggested_field: "ash", match_confidence: "high", match_reason: "Matched", detected_unit: "wt%", detected_basis: "db" },
    ],
    preview_rows: [{ line: 2, cells: ["Bagasse"] }],
    target_fields: [],
    detected_proximate_basis: "db",
    detected_ultimate_basis: "db",
    detected_hhv_basis: "db",
    detected_hhv_unit: "kJ/kg",
    detected_composition_unit: "wt%",
    detected_properties: ["ash", "carbon", "hhv_measured_mj_kg", "hydrogen", "name", "volatile_matter"],
    missing_optional_properties: ["Particle size"],
  },
  parsed: {
    filename: "bagasse.xlsx",
    format: "xlsx",
    file_size_bytes: 1200,
    file_sha256: "abc123def456",
    sheet_name: "Feedstocks",
    available_sheets: ["Readme", "Feedstocks"],
    rows: [
      {
        line: 2,
        name: "Bagasse",
        status: "accepted",
        sample: null,
        errors: {},
        warnings: [],
        issues: [{ severity: "info", code: "UNIT_AUTO_CONVERTED", field: "hhv_measured_mj_kg", message: "Converted kJ/kg to MJ/kg", affected_modules: [] }],
        unit_conversions: ["hhv_measured_mj_kg converted from kJ/kg to MJ/kg"],
        estimated_fields: [],
        module_eligibility: [],
        detail: "Closure passed",
        hhv_label: "measured, 19.45 MJ/kg db",
        duplicate_of_line: null,
        duplicate_run_id: null,
        characterization: null,
      },
    ],
    accepted_count: 1,
    rejected_count: 0,
    invalid_count: 0,
    duplicate_count: 0,
    critical_count: 0,
    warning_count: 0,
    info_count: 1,
    file_issues: [{ severity: "info", code: "MISSING_OPTIONAL_PROPERTIES", field: null, message: "Optional properties not present: Particle size.", affected_modules: [] }],
    detected_properties: ["ash", "carbon", "hhv_measured_mj_kg", "hydrogen", "name", "volatile_matter"],
    missing_optional_properties: ["Particle size"],
    provenance_summary: "Source file: bagasse.xlsx",
  },
};

const WF_ID = "11111111-1111-1111-1111-111111111111";
const TWIN_RUN_ID = "22222222-2222-2222-2222-222222222222";

const WORKFLOW_OUT = {
  id: WF_ID,
  name: "Workflow — bagasse.xlsx",
  filename: "bagasse.xlsx",
  file_format: "xlsx",
  file_sha256: "abc123def4567890",
  sheet_name: "Feedstocks",
  status: "completed",
  current_stage: "done",
  progress: 1.0,
  job_id: null,
  accepted_feedstocks: 1,
  total_rows: 1,
  code_version: "test-sha",
  created_at: "2026-12-05T12:00:00Z",
  started_at: "2026-12-05T12:00:00Z",
  finished_at: "2026-12-05T12:00:10Z",
  module_statuses: [
    { module: "M0", label: "M0 — Software Foundation & Validation", status: "completed", message: "Validated 1/1 feedstock row(s).", run_ids: [], elapsed_s: 0.1, error: null },
    { module: "M1", label: "M1 — Biomass Characterization", status: "completed", message: "Characterized 1/1 feedstock.", run_ids: ["r1"], elapsed_s: 0.2, error: null },
    { module: "M4", label: "M4 — Gasification Simulation", status: "completed", message: "Gasification completed.", run_ids: ["r4"], elapsed_s: 0.5, error: null },
    { module: "M8", label: "M8 — NSGA-II Optimization", status: "completed", message: "NSGA-II verified 4 Pareto points.", run_ids: ["s8"], elapsed_s: 2.1, error: null },
  ],
  config: {},
  dataset_summary: {
    ...AUTO_RES.parsed,
    total_rows: 1,
    validation_rows: AUTO_RES.parsed.rows,
  },
  results: {
    primary_twin_run_id: TWIN_RUN_ID,
    ml_model_cards: [
      { task_id: "hhv_ultimate", selected_algorithm: "HistGradientBoosting", dataset: "hhv_ultimate_v1", n_rows: 720, dataset_sha256: "deadbeef", test_metrics: { mae: 0.699, r2: 0.91 }, conformal_90: { empirical_coverage: 0.90 } },
    ],
    comparison_table: [
      { name: "Bagasse", volatile_matter_db_wt: 82.2, ash_db_wt: 1.4, hhv_db_mj_kg: 19.45, m2_char_yield_daf: 0.21, m4_h2_dry_mol_pct: 22.4, m4_cge_lhv_pct: 78.3, m7_ml_hhv_ult_mj_kg: 19.2, m8_opt_cge_pct: 83.4 },
    ],
    final_summary: {
      best_hhv_feedstock: { name: "Bagasse", hhv_db_mj_kg: 19.45 },
      best_cge_feedstock: { name: "Bagasse", cge_lhv_pct: 78.3 },
      all_balance_closures_passed: true,
      anomaly_count: 0,
      engineering_warning_count: 0,
      provenance_note: "All numerical outputs are computed directly from PYROVERSE verified physics models.",
    },
    feedstocks: [
      {
        index: 0,
        line: 2,
        name: "Bagasse",
        feedstock_type: "Agricultural residue",
        hhv_label: "measured, 19.45 MJ/kg db",
        m1: {
          status: "completed",
          run_id: "r1",
          characterization: {
            proximate: { db: { volatile_matter: { value: 82.2, unit: "wt%", provenance: "user_input" }, fixed_carbon: { value: 16.4, unit: "wt%", provenance: "user_input" }, ash: { value: 1.4, unit: "wt%", provenance: "user_input" } }, ar: { moisture: { value: 6.5, unit: "wt%", provenance: "user_input" } } },
            ultimate: { db: { carbon: { value: 47.3, unit: "wt%", provenance: "user_input" }, hydrogen: { value: 6.56, unit: "wt%", provenance: "user_input" }, oxygen: { value: 44.1, unit: "wt%", provenance: "calculated_by_difference" } } },
            empirical_formula: "CH1.65O0.70",
            heating_value: { method: "measured", hhv_constant_volume: { db: { value: 19.45, unit: "MJ/kg", provenance: "user_input" } }, lhv_constant_pressure: { db: { value: 18.02, unit: "MJ/kg", provenance: "engineering_calculation" } } },
          },
        },
        m2: { status: "completed", run_id: "r2", yields_daf: { char: { value: 0.21 }, tar: { value: 0.56 }, gas: { value: 0.23 } }, flows_kg_h: { char: { value: 19.2 }, tar: { value: 51.3 }, gas: { value: 21.1 } }, mass_balance_residual_kg_h: 0, series: { t_min: [0, 30], temperature_c: [25, 375], wood: [1, 0.01], char: [0, 0.21], tar: [0, 0.56], gas: [0, 0.23] }, warnings: [] },
        m3: { status: "completed", run_id: TWIN_RUN_ID, route: "A", checks_passed: true, mass_in_kg_h: 230, mass_out_kg_h: 230, mass_residual: 0, energy_in_kw: 520, heat_total_kw: 15, streams: [{ id: "S1", name: "Feed", kind: "solid", source: "Feedstock", target: "R-301", mass_kg_h: 100, temperature_c: 25, energy_kw: 520, provenance: "user_input" }], sankey_mass: { nodes: ["Feedstock", "R-301"], links: [{ source: "Feedstock", target: "R-301", value: 100 }] } },
        m4: { status: "completed", run_id: "r4", agent: "air", equivalence_ratio: 0.28, temperature_c: { value: 850 }, gas_yield_dry_nm3_per_kg: { value: 2.31 }, gas_lhv_mj_nm3: { value: 6.12 }, carbon_conversion: { value: 0.998 }, cold_gas_efficiency_lhv: { value: 0.783 }, heat_duty_mj_per_kg: { value: 0.45 }, composition_dry: { H2: { value: 0.224 }, CO: { value: 0.241 }, CO2: { value: 0.11 }, CH4: { value: 0.002 }, N2: { value: 0.423 } } },
        m5: { status: "completed", all_closures_passed: true, anomaly_status: "normal", audits: [{ module: "M3", run_id: TWIN_RUN_ID, run_kind: "flowsheet", route: "A", checks_passed: true, overall: { mass_residual: 0, energy_residual: 0 } }], anomalies: [{ run_id: TWIN_RUN_ID, status: "normal", findings: [] }] },
        m6: { status: "completed", twin_run_id: TWIN_RUN_ID, route: "A" },
        m7: { status: "completed", measured_hhv_db_mj_kg: 19.45, hhv_ultimate: { hhv_mj_kg: 19.2, lower_mj_kg: 17.8, upper_mj_kg: 20.6, in_domain: true }, hhv_proximate: { hhv_mj_kg: 19.0, lower_mj_kg: 17.1, upper_mj_kg: 20.9, in_domain: true }, limitations: "ML prediction does not replace measured HHV." },
        m8: { status: "completed", study_id: "s8", agent: "air", n_evaluations: 24, n_front: 1, verified_count: 1, recommended_candidate: { candidate_id: "c1", ordinal: 1, temperature_c: 820, equivalence_ratio: 0.25, cge: 0.834, q_plus: 0.21, gas_lhv_mj_nm3: 6.4, carbon_conversion: 0.999, verified: true }, pareto_candidates: [{ candidate_id: "c1", ordinal: 1, temperature_c: 820, equivalence_ratio: 0.25, cge: 0.834, q_plus: 0.21, gas_lhv_mj_nm3: 6.4, carbon_conversion: 0.999, verified: true }] },
      },
    ],
  },
  error: null,
};

const TWIN_DATA = {
  model_id: "twin.virtual",
  model_version: "1.1.0",
  run_id: TWIN_RUN_ID,
  run_kind: "flowsheet",
  run_name: "Bagasse Route A",
  run_code_version: "test-sha",
  route: "A",
  description: "Direct gasification",
  feed_name: "Bagasse",
  code_version: "test-sha",
  basis_note: null,
  reproduced: true,
  checks_passed: true,
  units: [{ id: "R-301", name: "Gasifier", kind: "gasifier", temperature_c: 850, temperature_note: "0-D", heat_kw: 15, inlets: ["S1"], outlets: ["S2"], metrics: [], mass_residual: 0, element_residual: 0, energy_residual: 0, passed: true, representation: "0-D" }],
  streams: [{ id: "S1", name: "Feed", source: "Feedstock", target: "R-301", kind: "solid", mass_kg_h: 100, temperature_c: 25, energy_kw: 520, components_kg_h: {} }],
  timeline: null,
  timeline_note: "Steady state",
  temperature_scale_c: [25, 1200],
  representation: [],
  warnings: [],
  assumptions: [],
  totals: { mass_in_kg_h: 100, mass_out_kg_h: 100, mass_residual: 0, energy_in_kw: 520, energy_out_kw: 520, heat_total_kw: 15, energy_residual: 0, energy_missing: [] },
  sankey_mass: { nodes: [], links: [] },
  sankey_energy: null,
  request: {},
};

describe("Automated M0–M8 Workflow & Unified Results Dashboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("auto-analyzes an uploaded Excel file, launches the workflow, renders all M1–M8 tabs, embedded 3D Twin and exports", async () => {
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/workflows": [],
      "POST /api/v1/biomass/import/auto": AUTO_RES,
      "POST /api/v1/workflows": WORKFLOW_OUT,
      [`GET /api/v1/workflows/${WF_ID}`]: WORKFLOW_OUT,
      [`GET /api/v1/twin/${TWIN_RUN_ID}`]: TWIN_DATA,
    });

    renderAt("/workflow");

    const fileInput = screen.getByLabelText("Upload biomass dataset file") as HTMLInputElement;
    const file = new File(["dummy"], "bagasse.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    // jsdom File.arrayBuffer polyfill if needed
    Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1, 2, 3]).buffer });
    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(await screen.findByText("bagasse.xlsx")).toBeInTheDocument();
    expect(screen.getByText("1/1 valid")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Run automated M0–M8 workflow/ }));

    expect(await screen.findByText(/Pipeline execution & module status/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Export PDF/ })).toHaveAttribute("href", `/api/v1/workflows/${WF_ID}/export/pdf`);
    expect(screen.getByRole("link", { name: /Export Excel/ })).toHaveAttribute("href", `/api/v1/workflows/${WF_ID}/export/xlsx`);
    expect(screen.getByRole("link", { name: /Export CSV/ })).toHaveAttribute("href", `/api/v1/workflows/${WF_ID}/export/csv`);

    // Switch to M6 3D Twin tab and verify embedded 3D scene loads real simulation run
    fireEvent.click(screen.getByRole("tab", { name: "M6 3D Twin" }));
    expect(await screen.findByTestId("embedded-plant-scene")).toBeInTheDocument();

    // Switch to M8 Optimization tab and verify Pareto candidate table renders
    fireEvent.click(screen.getByRole("tab", { name: "M8 Optimization" }));
    await waitFor(() => expect(screen.getByText(/Optimal temperature/)).toBeInTheDocument());
    expect(screen.getAllByText("820.0").length).toBeGreaterThanOrEqual(2);
  });

  it("recognises a measured time series and launches it without a feedstock mapping", async () => {
    const tsAnalysis = {
      preview: {
        ...AUTO_RES.preview,
        filename: "plant_log.xlsx",
        sheet_name: "Sheet1",
        available_sheets: ["Sheet1"],
        total_rows: 34200,
        columns: ["Time", "Plt5_PG_H2", "Plt5_PG_CO"].map((name, index) => ({
          index, name, detected_type: "number", non_empty_count: 34200, missing_count: 0, sample_values: ["1"],
          suggested_field: null, match_confidence: "low", match_reason: "No match", detected_unit: null, detected_basis: null,
        })),
      },
      parsed: null,
      needs_manual_mapping: true,
      missing_required_fields: ["name"],
      missing_required_guidance: [],
      dataset_kind: "syngas_timeseries",
    };
    let startBody: Record<string, unknown> | undefined;
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/workflows": [],
      "POST /api/v1/biomass/import/auto": tsAnalysis,
      "POST /api/v1/workflows": (body: unknown) => {
        startBody = body as Record<string, unknown>;
        return { status: 422, json: { title: "stop here", detail: "stop here", status: 422 } };
      },
    });
    renderAt("/workflow");
    const file = new File(["x"], "plant_log.xlsx");
    Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
    fireEvent.change(screen.getByLabelText("Upload biomass dataset file"), { target: { files: [file] } });

    expect(await screen.findByTestId("timeseries-detected")).toHaveTextContent("34,200 rows");
    const launch = screen.getByRole("button", { name: "Register and check the measured time series" });
    expect(launch).toBeEnabled();
    fireEvent.click(launch);
    await waitFor(() => expect(startBody).toBeDefined());
    expect(startBody).not.toHaveProperty("column_mapping");
    expect(startBody).toMatchObject({ filename: "plant_log.xlsx" });
  });

  it("updates the saved list when a background workflow finishes", async () => {
    const item = { id: "wf-1", name: "Background study", created_at: "2026-12-29T10:00:00Z", valid_rows: 1, total_rows: 1 };
    let calls = 0;
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/workflows": () => ({ status: 200, json: [{ ...item, status: ++calls < 2 ? "queued" : "completed" }] }),
    });
    renderAt("/workflow");
    expect(await screen.findByText("queued")).toBeInTheDocument();
    expect(await screen.findByText("completed", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("queued")).not.toBeInTheDocument();
  });
});
