import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HhvPredictOut, HhvProximatePredictOut, MlDatasetsOut, MlEvaluation, MlModelsOut, MlTrainedModel } from "../../api/client";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";

vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const FEED = "33333333-3333-3333-3333-333333333333";
const RUNS = [{ id: FEED, kind: "biomass_characterization", name: "Bagasse", status: "completed", created_at: "2026-11-30T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" }];
const M = (mae: number, n = 144) => ({ n, mae, rmse: mae * 1.4, r2: 0.86 });
const TASKS = [
  { id: "hhv_ultimate", task: "Biomass HHV from ultimate analysis", targets: "HHV", status: "trained" as const, model_id: "ml.hhv_ultimate.baseline", note: "Baseline." },
  { id: "gasification_composition", task: "Gasification gas composition", targets: "H₂, CO", status: "pending" as const, model_id: null, note: "Pending: no open multi-study dataset." },
];
const CANDIDATES = ["linear", "random_forest", "gradient_boosting"];
function evaluation(selected: string, reference: string, mae: number): MlEvaluation {
  return {
    model_id: "m",
    model_version: "1.0.0",
    selected,
    reference,
    test_bootstrap: {
      method: "grouped bootstrap over test feedstock groups, 2000 resamples, seed 20261204, percentile intervals",
      n_groups: 116,
      ci95: Object.fromEntries([...CANDIDATES, reference].map((k) => [k, { mae: [mae - 0.1, mae + 0.12], rmse: [0.8, 1.2], r2: [0.66, 0.93] }])),
      paired_mae: [{ a: selected, b: reference, mae_difference: -0.072, ci95: [-0.207, 0.057], conclusion: "not distinguishable" }],
    },
    coverage: {
      levels: [
        { level: 0.5, half_width_mj_kg: 0.377, test_coverage: 0.3, nominal_range: [0.417, 0.583] },
        { level: 0.9, half_width_mj_kg: 1.615, test_coverage: 0.903, nominal_range: [0.847, 0.944] },
      ],
      by_source: { ghugare2014: { n: 98, coverage: 0.918, mae: 0.676, reference_mae: 0.743, bias: 0.039, reference_bias: 0.144 } },
      by_domain: { in_domain: { n: 139, coverage: 0.914, mae: 0.66, reference_mae: 0.736, bias: -0.007, reference_bias: 0.092 }, out_of_domain: { n: 5, coverage: 0.6, mae: 1.784, reference_mae: 1.717, bias: 0.773, reference_bias: -0.015 } },
      leave_one_compilation_out: [{ held_out_source: "ghugare2014", n: 439, coverage_at_served_half_width: 0.809 }],
    },
    leakage: {
      rule: "a test row whose every feature is within 0.1 wt% of a training row",
      n_test: 144,
      n_near_identical: 1,
      examples: [{ test_name: "Oat Straw", test_source: "ghugare2014", train_name: "Oats Straw", train_source: "ghugare2014", max_feature_difference_wt_pct: 0.04, test_hhv: 18.089, train_hhv: 18.09 }],
      without_near_identical: { n: 143, selected: M(0.704, 143), reference: M(0.787, 143) },
    },
    label_noise: { rule: "rows from different groups with every feature within 0.1 wt%", n_pairs: 10, abs_hhv_difference_median: 0.465, abs_hhv_difference_max: 1.305 },
    dataset_summary: [],
    feature_experiment: {
      features_added: ["H/C (molar)", "O/C (molar)"],
      data: "training set only",
      candidates: { linear: { base_mae_mean: 0.757, augmented_mae_mean: 0.708, augmented_mae_sd: 0.094, fold_differences: [-0.1, 0, 0, 0, -0.1], folds_improved: 5 } },
      adopted: false,
      note: "Reported, not adopted: the served model keeps its features.",
    },
    points: [{ name: "alder", source: "qian2016", measured: 19.9, predicted: 19.5, reference: 19.7, in_domain: true, covered: true }],
  };
}
function trained(task: string, refId: string, refLabel: string, mae: number, n: number): MlTrainedModel {
  return {
    task_id: task,
    card: {
      model_id: `ml.${task}.baseline`,
      model_version: "1.0.0",
      task: "HHV",
      dataset: `${task}_v1`,
      dataset_sha256: "abc",
      n_rows: 720,
      n_groups: 579,
      split: { method: "GroupShuffleSplit by feedstock name", n_train: 576, n_test: n, train_groups: 463, test_groups: 116, validation: "5-fold GroupKFold" },
      selected: "random_forest",
      selection_rule: "lowest mean validation MAE",
      validation: Object.fromEntries(
        [
          ["linear", 0.757],
          ["random_forest", 0.677],
          ["gradient_boosting", 0.778],
        ].map(([k, v]) => [k, { folds: [], mae_mean: v as number, mae_sd: 0.07, rmse_mean: 1.1, r2_mean: 0.88 }]),
      ),
      test: { linear: M(0.708, n), random_forest: M(mae, n), gradient_boosting: M(0.702, n) },
      reference: { id: refId, label: refLabel, citation: "Fuel" },
      reference_test: M(0.77, n),
      leave_one_compilation_out: [{ held_out_source: "ghugare2014", n_train: 214, n: 439, mae: 1.44, rmse: 2.88, r2: 0.48 }],
      interval: { method: "split-conformal", level: 0.9, half_width_mj_kg: 1.615, test_coverage: 0.903 },
      domain: { ranges_wt_pct: { C: [14.6, 92.7] }, nn_distance_threshold: 1.26, test_in_domain_fraction: 0.965 },
      provenance: "ml_prediction",
    },
    evaluation: evaluation("random_forest", refId, mae),
  };
}
const MODELS: MlModelsOut = {
  state: "ready",
  detail: null,
  tasks: TASKS,
  models: [trained("hhv_ultimate", "channiwala_parikh", "Channiwala & Parikh (2002)", 0.699, 144), trained("hhv_proximate", "parikh_2005", "Parikh, Channiwala & Ghosal (2005)", 0.987, 117)],
};
const DATASETS: MlDatasetsOut = {
  datasets: [
    { id: "k", title: "Ultimate_Analysis", authors: "A. Kijkarncharoensin", year: 2022, repository: "Mendeley Data", doi: "10.17632/t8x96g88p3.2", url: "https://data.mendeley.com/datasets/t8x96g88p3/2", licence: "MIT", companion_article: null, data_origin: "experimental (literature compilation)", status: "used", use: "HHV baseline", compilations: [{ id: "qian2016", citation: "H. Qian et al. 2016", doi: "10.1021/acs.jced.6b00537" }], traceability: "Rows trace to the compilation." },
    { id: "g", title: "Biomass properties and gasification results dataset", authors: null, year: 2022, repository: "Zenodo", doi: "10.5281/zenodo.7358117", url: "https://zenodo.org/records/7358117", licence: "CC BY 4.0", companion_article: null, data_origin: "experimental (one laboratory study)", status: "insufficient", use: "Not trained: 30 runs from one study.", compilations: [], traceability: null },
  ],
  curations: [
    { dataset: "hhv_ultimate_v1", source_sha256: "ff82a9e2e9d9bb9a", rows_read: 820, rows_kept: 720, groups: 579, by_source: { qian2016: { read: 78, kept: 78 } }, exclusions_by_reason: { duplicate: 96 } },
    { dataset: "hhv_proximate_v1", source_sha256: "b0a1431910af6292", rows_read: 666, rows_kept: 574, groups: 463, by_source: { qian2016: { read: 78, kept: 78 } }, exclusions_by_reason: { duplicate: 87 } },
  ],
};
const PRED: HhvPredictOut = {
  model_id: "ml.hhv_ultimate.baseline",
  model_version: "1.0.0",
  dataset: "hhv_ultimate_v1",
  dataset_sha256: "150df7912d422a64",
  selected_algorithm: "random_forest",
  provenance: "ml_prediction",
  hhv_mj_kg: 18.75,
  lower_mj_kg: 17.13,
  upper_mj_kg: 20.36,
  level: 0.9,
  in_domain: true,
  domain_notes: [],
  nn_distance: 0.3,
  reference_cp_mj_kg: 19.65,
  inputs_wt_pct_db: { C: 47.3, H: 6.56, O: 44, N: 0.6, S: 0 },
  source: "saved run Bagasse",
  measured_hhv_mj_kg_db: 19.0,
  warnings: ["ML prediction: it does not replace a measured HHV and is not used by any engineering model."],
};
const PROX_PRED: HhvProximatePredictOut = {
  model_id: "ml.hhv_proximate.baseline",
  model_version: "1.0.0",
  dataset: "hhv_proximate_v1",
  dataset_sha256: "6e47a6de537d4192",
  selected_algorithm: "random_forest",
  provenance: "ml_prediction",
  hhv_mj_kg: 18.41,
  lower_mj_kg: 16.56,
  upper_mj_kg: 20.26,
  level: 0.9,
  in_domain: true,
  domain_notes: [],
  nn_distance: 0.1,
  reference_mj_kg: 18.17,
  reference_label: "Parikh, Channiwala & Ghosal (2005)",
  inputs_wt_pct_db: { VM: 78, FC: 17, ash: 5 },
  source: "entered proximate analysis",
  measured_hhv_mj_kg_db: null,
  warnings: ["ML prediction: it does not replace a measured HHV and is not used by any engineering model."],
};

function renderAt(path = "/ai") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("AI models page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows trained and pending tasks, the model card and the dataset registry", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "GET /api/v1/ml/models": MODELS, "GET /api/v1/ml/datasets": DATASETS });
    renderAt();
    const card = await screen.findByTestId("model-card");
    expect(screen.getByText("Baseline trained")).toBeInTheDocument();
    expect(screen.getByText("Pending: data")).toBeInTheDocument();
    expect(card).toHaveTextContent("0.699");
    expect(card).toHaveTextContent("95 % CI 0.599 – 0.819");
    expect(card).toHaveTextContent("Channiwala & Parikh (2002) (engineering correlation, not ML)");
    expect(card).toHaveTextContent("Ghugare et al. 2014");
    expect(card).toHaveTextContent("test coverage 90.3 %");
    expect(card).toHaveTextContent("80.9 %");
    expect(within(card).getByText("Parity plot of the held-out test set")).toBeInTheDocument();
    expect(within(card).getByText("Residuals of the held-out test set")).toBeInTheDocument();
    const cmp = screen.getByTestId("comparison");
    expect(cmp).toHaveTextContent("Random forest − Channiwala & Parikh (2002)");
    expect(cmp).toHaveTextContent("-0.207 – 0.057");
    expect(cmp).toHaveTextContent("not distinguishable");
    const cov = screen.getByTestId("coverage");
    expect(within(cov).getByText("30.0 %")).toHaveClass("text-warn");
    expect(within(cov).getByText("90.3 %")).not.toHaveClass("text-warn");
    const checks = screen.getByTestId("data-checks");
    expect(checks).toHaveTextContent("1 of 144 test rows match a training row under another feedstock name");
    expect(checks).toHaveTextContent("Oat Straw");
    expect(checks).toHaveTextContent("Reported, not adopted");
    const reg = await screen.findByTestId("dataset-registry");
    expect(reg).toHaveTextContent("MIT");
    expect(reg).toHaveTextContent("insufficient");
    expect(screen.getByTestId("curation")).toHaveTextContent("720 · 579");
  });

  it("labels a prediction from a saved run as ML, with interval, reference and measured value", async () => {
    const fetchMock = mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "GET /api/v1/ml/models": MODELS,
      "GET /api/v1/ml/datasets": DATASETS,
      "POST /api/v1/ml/hhv/predict": PRED,
    });
    renderAt();
    await screen.findByTestId("model-card");
    const select = await screen.findByRole("combobox", { name: /Feedstock/ });
    await screen.findByRole("option", { name: /Bagasse/ });
    fireEvent.change(select, { target: { value: FEED } });
    fireEvent.click(screen.getByRole("button", { name: /^Predict$/ }));
    const out = await screen.findByTestId("ml-prediction");
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("ml/hhv/predict"))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ feed_run_id: FEED });
    expect(out).toHaveTextContent("ML prediction · not an engineering calculation");
    expect(out).toHaveTextContent("17.13 – 20.36 MJ/kg");
    expect(out).toHaveTextContent("19.65 MJ/kg");
    expect(out).toHaveTextContent("19.00 MJ/kg");
  });

  it("switches to the proximate-analysis model, its card, curation and prediction form", async () => {
    const fetchMock = mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "GET /api/v1/ml/models": MODELS,
      "GET /api/v1/ml/datasets": DATASETS,
      "POST /api/v1/ml/hhv-proximate/predict": PROX_PRED,
    });
    renderAt();
    await screen.findByTestId("model-card");
    fireEvent.click(screen.getByRole("radio", { name: "From proximate analysis" }));
    const card = await screen.findByTestId("model-card");
    expect(card).toHaveTextContent("0.987");
    expect(card).toHaveTextContent("Parikh, Channiwala & Ghosal (2005) (engineering correlation, not ML)");
    expect(await screen.findByTestId("curation")).toHaveTextContent("574 · 463");
    fireEvent.click(screen.getByRole("radio", { name: "Enter VM, FC, Ash" }));
    for (const [name, v] of [
      ["VM", "78"],
      ["FC", "17"],
      ["Ash", "5"],
    ] as const) {
      fireEvent.change(screen.getByLabelText(new RegExp(`^${name}`)), { target: { value: v } });
    }
    fireEvent.click(screen.getByRole("button", { name: /^Predict$/ }));
    const out = await screen.findByTestId("ml-prediction");
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("ml/hhv-proximate/predict"))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ volatile_matter: 78, fixed_carbon: 17, ash: 5 });
    expect(out).toHaveTextContent("Parikh, Channiwala & Ghosal (2005) (engineering estimate)18.17 MJ/kg");
    expect(out).toHaveTextContent("16.56 – 20.26 MJ/kg");
  });

  it("waits for training before predictions are possible", async () => {
    mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "GET /api/v1/ml/models": { state: "training", detail: "Training the HHV baseline.", tasks: TASKS, models: [] }, "GET /api/v1/ml/datasets": DATASETS });
    renderAt();
    expect(await screen.findByText("Training the baseline")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Model training/ })).toBeDisabled();
  });
});
