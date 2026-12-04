import { useMutation, useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { BrainCircuit } from "lucide-react";
import { useState } from "react";
import { ApiError, api, type FieldErrors, type HhvPredictIn, type HhvPredictOut, type HhvProximatePredictIn, type HhvProximatePredictOut, type MlEvaluation, type MlTrainedModel } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { FeedstockSelect } from "../process/FeedstockSelect";

const MODEL_LABEL: Record<string, string> = { linear: "Linear regression", random_forest: "Random forest", gradient_boosting: "Gradient boosting" };
const SOURCE_LABEL: Record<string, string> = { qian2016: "Qian et al. 2016", nhuchhen2017: "Nhuchhen & Afzal 2017", ghugare2014: "Ghugare et al. 2014" };
const STATUS_TONE: Record<string, "accent" | "warn" | "neutral" | "error"> = { used: "accent", trained: "accent", deferred: "neutral", insufficient: "warn", pending: "warn", excluded: "error" };
const WARN = "#f59e0b";
const CYAN = "#22d3ee";

type TaskId = "hhv_ultimate" | "hhv_proximate";
const TASK_OPTIONS: { value: TaskId; label: string }[] = [
  { value: "hhv_ultimate", label: "From ultimate analysis" },
  { value: "hhv_proximate", label: "From proximate analysis" },
];
const TASK_DATASET: Record<TaskId, string> = { hhv_ultimate: "hhv_ultimate_v1", hhv_proximate: "hhv_proximate_v1" };
const FIELDS: Record<TaskId, readonly (readonly [string, string])[]> = {
  hhv_ultimate: [
    ["carbon", "C"],
    ["hydrogen", "H"],
    ["oxygen", "O"],
    ["nitrogen", "N"],
    ["sulfur", "S"],
  ],
  hhv_proximate: [
    ["volatile_matter", "VM"],
    ["fixed_carbon", "FC"],
    ["ash", "Ash"],
  ],
};

const label = (k: string, e: MlEvaluation, refLabel: string) => (k === e.reference ? refLabel : (MODEL_LABEL[k] ?? k));
const range = (r: readonly number[] | undefined, d = 3) => (r && r.length === 2 ? `${fmt(r[0]!, d)} – ${fmt(r[1]!, d)}` : "—");

function bounds(values: number[]) {
  return [Math.floor(Math.min(...values)), Math.ceil(Math.max(...values))] as const;
}

function parityOption(model: MlTrainedModel): EChartsCoreOption {
  const { card: c, evaluation: e } = model;
  const pts = e.points.map((p) => [p.measured, p.predicted, p.name, p.source]);
  const ref = e.points.map((p) => [p.measured, p.reference, p.name, p.source]);
  const [lo, hi] = bounds(e.points.flatMap((p) => [p.measured, p.predicted, p.reference]));
  const q = c.interval.half_width_mj_kg;
  const line = (d: number) => ({ type: "line", data: [[lo, lo + d], [hi, hi + d]], showSymbol: false, silent: true, lineStyle: { type: d === 0 ? "solid" : "dashed", width: 1, color: d === 0 ? CHART_CHROME.text : CHART_CHROME.muted }, tooltip: { show: false } });
  return {
    tooltip: { trigger: "item", formatter: (p: { seriesName: string; data: [number, number, string, string] }) => `${p.data[2]} (${SOURCE_LABEL[p.data[3]] ?? p.data[3]})<br/>measured ${p.data[0].toFixed(2)} · ${p.seriesName} ${p.data[1].toFixed(2)} MJ/kg` },
    legend: { top: 0, right: 8, textStyle: { color: CHART_CHROME.text, fontSize: 10.5 }, data: [MODEL_LABEL[c.selected] ?? c.selected, c.reference.label] },
    grid: { left: 66, right: 16, top: 28, bottom: 44 },
    xAxis: { type: "value", name: "Measured HHV (MJ/kg, dry)", nameLocation: "middle", nameGap: 28, min: lo, max: hi },
    yAxis: { type: "value", name: "Predicted (MJ/kg)", nameLocation: "middle", nameGap: 44, min: lo, max: hi },
    series: [
      { name: c.reference.label, type: "scatter", symbolSize: 4, data: ref, itemStyle: { color: CHART_CHROME.muted, opacity: 0.7 } },
      { name: MODEL_LABEL[c.selected] ?? c.selected, type: "scatter", symbolSize: 6, data: pts, itemStyle: { color: CYAN, opacity: 0.85 } },
      line(0),
      line(q),
      line(-q),
    ],
  };
}

function residualOption(model: MlTrainedModel): EChartsCoreOption {
  const { card: c, evaluation: e } = model;
  const q = c.interval.half_width_mj_kg;
  const res = (inDomain: boolean) => e.points.filter((p) => p.in_domain === inDomain).map((p) => [p.predicted, p.measured - p.predicted, p.name, p.source]);
  const [lo, hi] = bounds(e.points.map((p) => p.predicted));
  const ymax = Math.ceil(Math.max(q, ...e.points.map((p) => Math.abs(p.measured - p.predicted))));
  const line = (y: number) => ({ type: "line", data: [[lo, y], [hi, y]], showSymbol: false, silent: true, lineStyle: { type: y === 0 ? "solid" : "dashed", width: 1, color: y === 0 ? CHART_CHROME.text : CHART_CHROME.muted }, tooltip: { show: false } });
  return {
    tooltip: { trigger: "item", formatter: (p: { data: [number, number, string, string] }) => `${p.data[2]} (${SOURCE_LABEL[p.data[3]] ?? p.data[3]})<br/>predicted ${p.data[0].toFixed(2)} · residual ${p.data[1].toFixed(2)} MJ/kg` },
    legend: { top: 0, right: 8, textStyle: { color: CHART_CHROME.text, fontSize: 10.5 }, data: ["In domain", "Out of domain"] },
    grid: { left: 66, right: 16, top: 28, bottom: 44 },
    xAxis: { type: "value", name: "Predicted HHV (MJ/kg)", nameLocation: "middle", nameGap: 28, min: lo, max: hi },
    yAxis: { type: "value", name: "Measured − predicted", nameLocation: "middle", nameGap: 44, min: -ymax, max: ymax },
    series: [
      { name: "In domain", type: "scatter", symbolSize: 6, data: res(true), itemStyle: { color: CYAN, opacity: 0.85 } },
      { name: "Out of domain", type: "scatter", symbol: "diamond", symbolSize: 8, data: res(false), itemStyle: { color: WARN } },
      line(0),
      line(q),
      line(-q),
    ],
  };
}

function Th({ cols }: { cols: string[] }) {
  return (
    <thead>
      <tr className="label border-b border-border">
        {cols.map((h) => (
          <th key={h} className="px-2 py-1.5 text-left font-normal">
            {h}
          </th>
        ))}
      </tr>
    </thead>
  );
}

const CONCLUSION: Record<string, string> = { "a lower": "first lower", "b lower": "second lower", "not distinguishable": "not distinguishable" };

function ModelCard({ model }: { model: MlTrainedModel }) {
  const { card: c, evaluation: e } = model;
  const sel = c.selected;
  const t = c.test[sel]!;
  const ref = c.reference_test;
  const ci = e.test_bootstrap.ci95;
  const refCi = ci[e.reference]!;
  const locoCov = Object.fromEntries(e.coverage.leave_one_compilation_out.map((l) => [l.held_out_source, l.coverage_at_served_half_width]));
  const leak = e.leakage;
  const fe = e.feature_experiment;
  return (
    <div className="flex flex-col gap-5" data-testid="model-card">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Selected (validation MAE)" value={<span className="text-[15px]">{MODEL_LABEL[sel] ?? sel}</span>} sub={c.selection_rule} />
        <Readout label="Test MAE" value={fmt(t.mae, 3)} unit="MJ/kg" tone="accent" sub={`95 % CI ${range(ci[sel]!.mae)} · n = ${t.n}`} />
        <Readout label="Test RMSE" value={fmt(t.rmse, 3)} unit="MJ/kg" sub={`95 % CI ${range(ci[sel]!.rmse)}`} />
        <Readout label="Test R²" value={fmt(t.r2, 3)} sub={`95 % CI ${range(ci[sel]!.r2)}`} />
        <Readout label={`${c.reference.label} (reference)`} value={fmt(ref.mae, 3)} unit="MJ/kg MAE" sub={`95 % CI ${range(refCi.mae)} · R² ${fmt(ref.r2, 3)}`} />
        <Readout
          label={`${Math.round(100 * c.interval.level)} % interval`}
          value={`± ${fmt(c.interval.half_width_mj_kg, 2)}`}
          unit="MJ/kg"
          tone="cyan"
          sub={`test coverage ${fmt(100 * c.interval.test_coverage, 1)} %`}
        />
      </div>
      <div className="grid gap-5 2xl:grid-cols-[1fr_520px]">
        <Panel code="AIM-MC" title="Candidates: grouped validation and held-out test (MJ/kg)">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <Th cols={["Model", "Validation MAE (5 folds)", "Validation R²", "Test MAE", "Test MAE 95 % CI", "Test RMSE", "Test R²"]} />
              <tbody>
                {Object.entries(c.validation).map(([k, v]) => (
                  <tr key={k} className="border-b border-border">
                    <td className="px-2 py-1.5">
                      {MODEL_LABEL[k] ?? k} {k === sel && <Badge tone="accent">served</Badge>}
                    </td>
                    <td className="num px-2 py-1.5">
                      {fmt(v.mae_mean, 3)} ± {fmt(v.mae_sd, 3)}
                    </td>
                    <td className="num px-2 py-1.5">{fmt(v.r2_mean, 3)}</td>
                    <td className="num px-2 py-1.5">{fmt(c.test[k]!.mae, 3)}</td>
                    <td className="num px-2 py-1.5 text-text-secondary">{range(ci[k]!.mae)}</td>
                    <td className="num px-2 py-1.5">{fmt(c.test[k]!.rmse, 3)}</td>
                    <td className="num px-2 py-1.5">{fmt(c.test[k]!.r2, 3)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="px-2 py-1.5 text-text-secondary">{c.reference.label} (engineering correlation, not ML)</td>
                  <td className="px-2 py-1.5 text-text-secondary">—</td>
                  <td className="px-2 py-1.5 text-text-secondary">—</td>
                  <td className="num px-2 py-1.5">{fmt(ref.mae, 3)}</td>
                  <td className="num px-2 py-1.5 text-text-secondary">{range(refCi.mae)}</td>
                  <td className="num px-2 py-1.5">{fmt(ref.rmse, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(ref.r2, 3)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11.5px] text-text-secondary">
            {c.split.method}; train {c.split.n_train} rows ({c.split.train_groups} groups), test {c.split.n_test} rows ({c.split.test_groups} groups). Selection used validation only; every candidate is
            reported on the test set. Fixed hyperparameters (baseline, no search). Confidence intervals: {e.test_bootstrap.method}.
          </p>
          <p className="label mt-4 mb-1">Model comparison: paired test-MAE differences (same resamples)</p>
          <table className="w-full text-[12px]" data-testid="comparison">
            <Th cols={["First − second", "Difference (MJ/kg)", "95 % CI", "Conclusion"]} />
            <tbody>
              {e.test_bootstrap.paired_mae.map((p) => (
                <tr key={`${p.a}-${p.b}`} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">
                    {label(p.a, e, c.reference.label)} − {label(p.b, e, c.reference.label)}
                  </td>
                  <td className="num px-2 py-1.5">{fmt(p.mae_difference, 3)}</td>
                  <td className="num px-2 py-1.5">{range(p.ci95)}</td>
                  <td className="px-2 py-1.5">
                    <Badge tone={p.conclusion === "not distinguishable" ? "neutral" : "accent"}>{CONCLUSION[p.conclusion]}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-text-secondary">A difference whose interval contains zero is not distinguishable on this test set.</p>
          <p className="label mt-4 mb-1">Leave-one-compilation-out ({MODEL_LABEL[sel] ?? sel}; shared feedstock names removed from training)</p>
          <table className="w-full text-[12px]">
            <Th cols={["Held-out compilation", "Train rows", "Test rows", "MAE", "RMSE", "R²", `Coverage of ± ${fmt(c.interval.half_width_mj_kg, 2)}`]} />
            <tbody>
              {c.leave_one_compilation_out.map((l) => (
                <tr key={l.held_out_source} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{SOURCE_LABEL[l.held_out_source] ?? l.held_out_source}</td>
                  <td className="num px-2 py-1.5">{l.n_train}</td>
                  <td className="num px-2 py-1.5">{l.n}</td>
                  <td className="num px-2 py-1.5">{fmt(l.mae, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(l.rmse, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(l.r2, 3)}</td>
                  <td className="num px-2 py-1.5">{locoCov[l.held_out_source] === undefined ? "—" : `${fmt(100 * locoCov[l.held_out_source]!, 1)} %`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-text-secondary">
            Generalisation to a compilation not seen in training is weaker where its composition range is not covered by the others. Domain: {Object.entries(c.domain.ranges_wt_pct).map(([k, [a, b]]) => `${k} ${a}–${b}`).join(", ")} wt%;{" "}
            {fmt(100 * c.domain.test_in_domain_fraction, 1)} % of test rows in domain.
          </p>
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel code="AIM-PP" title={`Held-out test set: measured vs predicted (n = ${e.points.length})`}>
            <Chart option={parityOption(model)} height={320} label="Parity plot of the held-out test set" />
            <p className="mt-1 text-[11.5px] text-text-secondary">Solid: y = x. Dashed: ± the {Math.round(100 * c.interval.level)} % interval half-width. Grey: the reference correlation on the same rows.</p>
          </Panel>
          <Panel code="AIM-RS" title="Residuals of the served model">
            <Chart option={residualOption(model)} height={240} label="Residuals of the held-out test set" />
          </Panel>
        </div>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel code="AIM-UQ" title="Uncertainty: interval coverage on the held-out test set">
          <table className="w-full text-[12px]" data-testid="coverage">
            <Th cols={["Level", "Half-width (MJ/kg)", "Test coverage", "Expected if calibrated"]} />
            <tbody>
              {e.coverage.levels.map((l) => {
                const [lo, hi] = l.nominal_range;
                const inside = l.test_coverage >= lo && l.test_coverage <= hi;
                return (
                  <tr key={l.level} className="border-b border-border last:border-0">
                    <td className="num px-2 py-1.5">{Math.round(100 * l.level)} %</td>
                    <td className="num px-2 py-1.5">± {fmt(l.half_width_mj_kg, 3)}</td>
                    <td className={`num px-2 py-1.5 ${inside ? "" : "text-warn"}`}>{fmt(100 * l.test_coverage, 1)} %</td>
                    <td className="num px-2 py-1.5 text-text-secondary">
                      {fmt(100 * lo, 1)} – {fmt(100 * hi, 1)} %
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="label mt-4 mb-1">By compilation and by domain status (served model, {Math.round(100 * c.interval.level)} % interval)</p>
          <table className="w-full text-[12px]">
            <Th cols={["Test subset", "n", "Coverage", "MAE", "Bias", "Reference MAE", "Reference bias"]} />
            <tbody>
              {[...Object.entries(e.coverage.by_source).map(([k, v]) => [SOURCE_LABEL[k] ?? k, v] as const), ["In domain", e.coverage.by_domain.in_domain!] as const, ["Out of domain", e.coverage.by_domain.out_of_domain!] as const].map(([name, v]) => (
                <tr key={name} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{name}</td>
                  <td className="num px-2 py-1.5">{v.n}</td>
                  <td className="num px-2 py-1.5">{v.coverage == null ? "—" : `${fmt(100 * v.coverage, 1)} %`}</td>
                  <td className="num px-2 py-1.5">{v.mae == null ? "—" : fmt(v.mae, 3)}</td>
                  <td className="num px-2 py-1.5">{v.bias == null ? "—" : fmt(v.bias, 3)}</td>
                  <td className="num px-2 py-1.5">{v.reference_mae == null ? "—" : fmt(v.reference_mae, 3)}</td>
                  <td className="num px-2 py-1.5">{v.reference_bias == null ? "—" : fmt(v.reference_bias, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-text-secondary">
            Split-conformal intervals from grouped out-of-fold residuals. Coverage holds on average for data exchangeable with the training data; it is not conditional on the input, and a whole new compilation can fall
            below it (leave-one-compilation-out column above). Bias = mean of predicted − measured. Subsets with few rows are imprecise.
          </p>
        </Panel>
        <Panel code="AIM-DQ" title="Data checks and feature experiment">
          <div className="flex flex-col gap-3 text-[12px]" data-testid="data-checks">
            <div>
              <p className="label mb-1">Leakage audit</p>
              <p>
                {leak.n_near_identical} of {leak.n_test} test rows match a training row under another feedstock name. Without them: n = {leak.without_near_identical.n}, MAE{" "}
                {leak.without_near_identical.selected ? fmt(leak.without_near_identical.selected.mae, 3) : "—"} (served model),{" "}
                {leak.without_near_identical.reference ? fmt(leak.without_near_identical.reference.mae, 3) : "—"} (reference) MJ/kg.
              </p>
              {leak.examples.length > 0 && (
                <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-4 text-[11.5px] text-text-secondary">
                  {leak.examples.slice(0, 5).map((x) => (
                    <li key={`${x.test_name}-${x.train_name}`}>
                      {x.test_name} ({SOURCE_LABEL[x.test_source] ?? x.test_source}, {fmt(x.test_hhv, 2)}) ↔ {x.train_name} ({SOURCE_LABEL[x.train_source] ?? x.train_source}, {fmt(x.train_hhv, 2)} MJ/kg)
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-[11px] text-text-secondary">{leak.rule}.</p>
            </div>
            <div>
              <p className="label mb-1">Measurement spread</p>
              <p>
                {e.label_noise.n_pairs} pairs of rows from different groups share an analysis to within 0.1 wt%
                {e.label_noise.abs_hhv_difference_median != null && (
                  <>
                    ; their measured HHVs differ by a median of {fmt(e.label_noise.abs_hhv_difference_median, 2)} and up to {fmt(e.label_noise.abs_hhv_difference_max!, 2)} MJ/kg
                  </>
                )}
                . No model using only these inputs can separate them.
              </p>
            </div>
            {fe && (
              <div>
                <p className="label mb-1">Feature experiment (validation only): adding {fe.features_added.join(", ")}</p>
                <table className="w-full text-[12px]">
                  <Th cols={["Model", "Validation MAE", "With added features", "Folds improved"]} />
                  <tbody>
                    {Object.entries(fe.candidates).map(([k, v]) => (
                      <tr key={k} className="border-b border-border last:border-0">
                        <td className="px-2 py-1.5">{MODEL_LABEL[k] ?? k}</td>
                        <td className="num px-2 py-1.5">{fmt(v.base_mae_mean, 3)}</td>
                        <td className="num px-2 py-1.5">
                          {fmt(v.augmented_mae_mean, 3)} ± {fmt(v.augmented_mae_sd, 3)}
                        </td>
                        <td className="num px-2 py-1.5">{v.folds_improved} / 5</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-[11px] text-text-secondary">{fe.note}</p>
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function PredictPanel({ ready, task }: { ready: boolean; task: TaskId }) {
  const fields = FIELDS[task];
  const [mode, setMode] = useState<"run" | "entered">("run");
  const [runId, setRunId] = useState("");
  const [comp, setComp] = useState<Record<string, string>>(Object.fromEntries(fields.map(([k]) => [k, ""])));
  const pred = useMutation<HhvPredictOut | HhvProximatePredictOut, Error, HhvPredictIn | HhvProximatePredictIn>({
    mutationFn: (b) => (task === "hhv_ultimate" ? api.predictHhv(b as HhvPredictIn) : api.predictHhvProximate(b as HhvProximatePredictIn)),
  });
  const errors: FieldErrors = pred.error instanceof ApiError ? pred.error.fieldErrors : {};
  const body =
    mode === "run"
      ? runId
        ? { feed_run_id: runId }
        : null
      : fields.every(([k]) => comp[k]!.trim() !== "" && Number.isFinite(Number(comp[k])))
        ? Object.fromEntries(fields.map(([k]) => [k, Number(comp[k])]))
        : null;
  const p = pred.data;
  const refValue = p ? ("reference_cp_mj_kg" in p ? p.reference_cp_mj_kg : p.reference_mj_kg) : null;
  const refLabel = p && "reference_label" in p ? p.reference_label : "Channiwala & Parikh (2002)";
  const analysis = task === "hhv_ultimate" ? "ultimate" : "proximate";
  return (
    <Panel code="AIM-PR" title={`Predict HHV from ${analysis} analysis (ML)`}>
      <div className="flex flex-col gap-3">
        <Segmented
          label="Input"
          value={mode}
          onChange={setMode}
          options={[
            { value: "run", label: "Saved biomass run" },
            { value: "entered", label: `Enter ${fields.map(([, s]) => s).join(", ")}` },
          ]}
        />
        {mode === "run" ? (
          <div className="flex flex-col gap-1">
            <FeedstockSelect value={runId} onChange={setRunId} />
            {errors.feed_run_id && <span className="text-[11.5px] text-error">{errors.feed_run_id}</span>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {fields.map(([k, sym]) => (
              <NumberField key={k} label={sym} unit="wt% db" value={comp[k]!} onChange={(v) => setComp((c) => ({ ...c, [k]: v }))} error={errors[k] ?? null} placeholder="required" />
            ))}
          </div>
        )}
        <Button variant="primary" icon={<BrainCircuit className="size-3.5" />} loading={pred.isPending} disabled={!body || !ready} onClick={() => body && pred.mutate(body)}>
          {ready ? "Predict" : "Model training…"}
        </Button>
        <p aria-live="polite" className="text-[12px]">
          {pred.isError ? (
            <span className="text-error">{Object.values(errors)[0] ?? pred.error.message}</span>
          ) : p ? (
            <span className="text-accent-2">ML prediction from the backend</span>
          ) : (
            <span className="text-text-secondary">{mode === "run" ? `Select a saved biomass run with ${analysis === "ultimate" ? "an ultimate" : "a proximate"} analysis.` : `Enter the dry-basis ${analysis} analysis.`}</span>
          )}
        </p>
        {p && (
          <div className="flex flex-col gap-2 border border-accent-2/40 bg-accent-2/5 p-3" data-testid="ml-prediction">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="cyan">ML prediction · not an engineering calculation</Badge>
              {p.in_domain ? <Badge tone="accent">In domain</Badge> : <Badge tone="warn">Out of domain</Badge>}
            </div>
            <div className="num text-[22px] leading-none text-accent-2">
              {fmt(p.hhv_mj_kg, 2)} <span className="text-[12px] text-text-secondary">MJ/kg dry</span>
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-text-secondary">{Math.round(100 * p.level)} % interval</dt>
              <dd className="num">
                {fmt(p.lower_mj_kg, 2)} – {fmt(p.upper_mj_kg, 2)} MJ/kg
              </dd>
              <dt className="text-text-secondary">{refLabel} (engineering estimate)</dt>
              <dd className="num">{fmt(refValue!, 2)} MJ/kg</dd>
              {p.measured_hhv_mj_kg_db !== null && (
                <>
                  <dt className="text-text-secondary">Measured (entered in M1)</dt>
                  <dd className="num">{fmt(p.measured_hhv_mj_kg_db, 2)} MJ/kg</dd>
                </>
              )}
              <dt className="text-text-secondary">Input (wt% db)</dt>
              <dd className="num">
                {Object.entries(p.inputs_wt_pct_db)
                  .map(([k, v]) => `${k} ${fmt(v, 2)}`)
                  .join(" · ")}
              </dd>
              <dt className="text-text-secondary">Model</dt>
              <dd className="num">
                {p.model_id} {p.model_version}
              </dd>
            </dl>
            <ul className="flex flex-col gap-1 text-[11.5px] text-warn">
              {[...p.domain_notes, ...p.warnings].map((w) => (
                <li key={w}>▲ {w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function AiPage() {
  const models = useQuery({
    queryKey: ["ml", "models"],
    queryFn: api.mlModels,
    retry: false,
    refetchInterval: (q) => (q.state.data?.state === "training" ? 3000 : false),
  });
  const datasets = useQuery({ queryKey: ["ml", "datasets"], queryFn: api.mlDatasets, retry: false });
  const [task, setTask] = useState<TaskId>("hhv_ultimate");
  const m = models.data;
  const ready = m?.state === "ready";
  const model = m?.models.find((x) => x.task_id === task);
  const curation = datasets.data?.curations.find((c) => c.dataset === TASK_DATASET[task]);
  return (
    <div>
      <PageHeader
        code="AIM-07 · M7"
        title="AI models"
        description="Prediction models trained only on open, licensed, experimental data, validated on held-out feedstock groups and reported as obtained. ML predictions carry their own label and are never used by the engineering models."
        status={<ModuleStatusBadge status="live" milestone="M7" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="AIM-01" title="Prediction tasks" bodyClassName="p-0">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="label border-b border-border text-left">
                  <th className="px-4 py-2 font-normal">Task</th>
                  <th className="px-4 py-2 font-normal">Targets</th>
                  <th className="px-4 py-2 font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {(m?.tasks ?? []).map((t) => (
                  <tr key={t.id} className="border-b border-border align-top last:border-0">
                    <td className="px-4 py-2.5">{t.task}</td>
                    <td className="px-4 py-2.5 text-text-secondary">{t.targets}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={STATUS_TONE[t.status]}>{t.status === "trained" ? "Baseline trained" : "Pending: data"}</Badge>
                      <p className="mt-1 text-[11.5px] text-text-secondary">{t.note}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
        <div className="flex flex-col gap-3">
          <div className="panel p-3">
            <Segmented label="HHV model" value={task} onChange={setTask} options={TASK_OPTIONS} />
          </div>
          <PredictPanel key={task} ready={ready} task={task} />
        </div>
      </div>

      <div className="mt-5">
        {models.isError ? (
          <Panel code="AIM-MC" title="HHV baseline">
            <EmptyState title="Model card not available">{models.error.message}</EmptyState>
          </Panel>
        ) : !m || m.state === "training" ? (
          <Panel code="AIM-MC" title="HHV baseline">
            <EmptyState title="Training the baseline">{m?.detail ?? "Loading…"} The card appears when the fixed protocol has run.</EmptyState>
          </Panel>
        ) : m.state === "failed" ? (
          <Panel code="AIM-MC" title="HHV baseline">
            <EmptyState title="Training failed">{m.detail}</EmptyState>
          </Panel>
        ) : model ? (
          <ModelCard key={task} model={model} />
        ) : (
          <Panel code="AIM-MC" title="HHV baseline">
            <EmptyState title="No trained model for this task" />
          </Panel>
        )}
      </div>

      <div className="mt-5 grid gap-5 2xl:grid-cols-[1fr_380px]">
        <Panel code="AIM-DS" title="Dataset registry (searched 2026-11-29)">
          {datasets.data ? (
            <div className="overflow-x-auto" data-testid="dataset-registry">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="label border-b border-border">
                    {["Dataset", "Licence", "Data origin", "Status and use"].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-left font-normal">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {datasets.data.datasets.map((d) => (
                    <tr key={d.id} className="border-b border-border align-top last:border-0">
                      <td className="px-2 py-1.5">
                        <a href={d.url} target="_blank" rel="noreferrer" className="hover:text-accent-2">
                          {d.title}
                        </a>
                        <div className="text-[11px] text-text-secondary">
                          {[d.authors, d.year, d.repository, d.doi && `doi:${d.doi}`].filter(Boolean).join(" · ")}
                        </div>
                        {d.compilations.length > 0 && <div className="mt-1 text-[11px] text-text-secondary">Compilations: {d.compilations.map((c) => `${c.citation}, doi:${c.doi}`).join("; ")}</div>}
                      </td>
                      <td className="px-2 py-1.5">{d.licence}</td>
                      <td className="px-2 py-1.5 text-text-secondary">{d.data_origin}</td>
                      <td className="px-2 py-1.5">
                        <Badge tone={STATUS_TONE[d.status]}>{d.status}</Badge>
                        <p className="mt-1 text-[11.5px] text-text-secondary">{d.use}</p>
                        {d.traceability && <p className="mt-1 text-[11px] text-warn">{d.traceability}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="Loading the registry…" />
          )}
        </Panel>
        <Panel code="AIM-CU" title={`Curation of ${TASK_DATASET[task]}`}>
          {curation ? (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[12px]" data-testid="curation">
              <dt className="text-text-secondary">Rows read</dt>
              <dd className="num">{curation.rows_read}</dd>
              {Object.entries(curation.exclusions_by_reason).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-text-secondary">Excluded: {k}</dt>
                  <dd className="num">{v}</dd>
                </div>
              ))}
              <dt className="text-text-secondary">Rows kept · feedstock groups</dt>
              <dd className="num">
                {curation.rows_kept} · {curation.groups}
              </dd>
              {Object.entries(curation.by_source).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-text-secondary">{SOURCE_LABEL[k] ?? k}</dt>
                  <dd className="num">
                    {v.kept} / {v.read}
                  </dd>
                </div>
              ))}
              <dt className="text-text-secondary">Source workbook SHA-256</dt>
              <dd className="num truncate text-[10.5px]" title={curation.source_sha256}>
                {curation.source_sha256.slice(0, 16)}…
              </dd>
            </dl>
          ) : (
            <EmptyState title="Loading…" />
          )}
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-4 text-[11.5px] text-text-secondary">
            <li>Every row is a measured HHV (dry basis) from a published compilation; no synthetic or simulated rows.</li>
            <li>Splits are grouped by feedstock name, so copies of one measurement never straddle train and test.</li>
            <li>The test set is never used for training, selection or interval calibration.</li>
            <li>Predictions show a {model ? Math.round(100 * model.card.interval.level) : 90} % interval and an out-of-domain warning.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
