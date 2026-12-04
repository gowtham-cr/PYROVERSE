import { useMutation, useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { BrainCircuit } from "lucide-react";
import { useState } from "react";
import { ApiError, api, type FieldErrors, type HhvPredictIn, type MlModelsOut } from "../../api/client";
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
const ELEMENTS = [
  ["carbon", "C"],
  ["hydrogen", "H"],
  ["oxygen", "O"],
  ["nitrogen", "N"],
  ["sulfur", "S"],
] as const;
type Comp = Record<(typeof ELEMENTS)[number][0], string>;

function parityOption(m: MlModelsOut): EChartsCoreOption {
  const pts = m.test_points.map((p) => [p.measured, p.predicted, p.name, p.source]);
  const all = m.test_points.flatMap((p) => [p.measured, p.predicted]);
  const lo = Math.floor(Math.min(...all));
  const hi = Math.ceil(Math.max(...all));
  const q = m.card!.interval.half_width_mj_kg;
  const line = (d: number) => ({ type: "line", data: [[lo, lo + d], [hi, hi + d]], showSymbol: false, silent: true, lineStyle: { type: d === 0 ? "solid" : "dashed", width: 1, color: d === 0 ? CHART_CHROME.text : CHART_CHROME.muted }, tooltip: { show: false } });
  return {
    tooltip: { trigger: "item", formatter: (p: { data: [number, number, string, string] }) => `${p.data[2]} (${SOURCE_LABEL[p.data[3]] ?? p.data[3]})<br/>measured ${p.data[0].toFixed(2)} · predicted ${p.data[1].toFixed(2)} MJ/kg` },
    grid: { left: 66, right: 16, top: 16, bottom: 44 },
    xAxis: { type: "value", name: "Measured HHV (MJ/kg, dry)", nameLocation: "middle", nameGap: 28, min: lo, max: hi },
    yAxis: { type: "value", name: "Predicted (MJ/kg)", nameLocation: "middle", nameGap: 44, min: lo, max: hi },
    series: [{ type: "scatter", symbolSize: 6, data: pts, itemStyle: { color: "#22d3ee", opacity: 0.8 } }, line(0), line(q), line(-q)],
  };
}

function ModelCard({ m }: { m: MlModelsOut }) {
  const c = m.card!;
  const sel = c.selected;
  const t = c.test[sel]!;
  const ref = c.reference_channiwala_parikh_test;
  return (
    <div className="flex flex-col gap-5" data-testid="model-card">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Selected (validation MAE)" value={<span className="text-[15px]">{MODEL_LABEL[sel] ?? sel}</span>} sub={c.selection_rule} />
        <Readout label="Test MAE" value={fmt(t.mae, 3)} unit="MJ/kg" tone="accent" sub={`n = ${t.n} held-out rows`} />
        <Readout label="Test RMSE" value={fmt(t.rmse, 3)} unit="MJ/kg" />
        <Readout label="Test R²" value={fmt(t.r2, 3)} />
        <Readout label="Channiwala & Parikh (reference)" value={fmt(ref.mae, 3)} unit="MJ/kg MAE" sub={`RMSE ${fmt(ref.rmse, 3)} · R² ${fmt(ref.r2, 3)}`} />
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
              <thead>
                <tr className="label border-b border-border">
                  {["Model", "Validation MAE (5 folds)", "Validation R²", "Test MAE", "Test RMSE", "Test R²"].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-left font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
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
                    <td className="num px-2 py-1.5">{fmt(c.test[k]!.rmse, 3)}</td>
                    <td className="num px-2 py-1.5">{fmt(c.test[k]!.r2, 3)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="px-2 py-1.5 text-text-secondary">Channiwala & Parikh 2002 (engineering correlation, not ML)</td>
                  <td className="px-2 py-1.5 text-text-secondary">—</td>
                  <td className="px-2 py-1.5 text-text-secondary">—</td>
                  <td className="num px-2 py-1.5">{fmt(ref.mae, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(ref.rmse, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(ref.r2, 3)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11.5px] text-text-secondary">
            {c.split.method}; train {c.split.n_train} rows ({c.split.train_groups} groups), test {c.split.n_test} rows ({c.split.test_groups} groups). Selection used validation only; every candidate is
            reported on the test set. Fixed hyperparameters (baseline, no search).
          </p>
          <p className="label mt-4 mb-1">Leave-one-compilation-out ({MODEL_LABEL[sel] ?? sel}; shared feedstock names removed from training)</p>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Held-out compilation", "Train rows", "Test rows", "MAE", "RMSE", "R²"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.leave_one_compilation_out.map((l) => (
                <tr key={l.held_out_source} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{SOURCE_LABEL[l.held_out_source] ?? l.held_out_source}</td>
                  <td className="num px-2 py-1.5">{l.n_train}</td>
                  <td className="num px-2 py-1.5">{l.n}</td>
                  <td className="num px-2 py-1.5">{fmt(l.mae, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(l.rmse, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(l.r2, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-text-secondary">
            Generalisation to a compilation not seen in training is weaker where its composition range is not covered by the others. Domain: {Object.entries(c.domain.ranges_wt_pct).map(([k, [a, b]]) => `${k} ${a}–${b}`).join(", ")} wt%;{" "}
            {fmt(100 * c.domain.test_in_domain_fraction, 1)} % of test rows in domain.
          </p>
        </Panel>
        <Panel code="AIM-PP" title={`Held-out test set: measured vs predicted (n = ${m.test_points.length})`}>
          <Chart option={parityOption(m)} height={340} label="Parity plot of the held-out test set" />
          <p className="mt-1 text-[11.5px] text-text-secondary">Solid: y = x. Dashed: ± the {Math.round(100 * c.interval.level)} % interval half-width.</p>
        </Panel>
      </div>
    </div>
  );
}

function PredictPanel({ ready }: { ready: boolean }) {
  const [mode, setMode] = useState<"run" | "entered">("run");
  const [runId, setRunId] = useState("");
  const [comp, setComp] = useState<Comp>({ carbon: "", hydrogen: "", oxygen: "", nitrogen: "", sulfur: "" });
  const pred = useMutation({ mutationFn: api.predictHhv });
  const errors: FieldErrors = pred.error instanceof ApiError ? pred.error.fieldErrors : {};
  const body: HhvPredictIn | null =
    mode === "run"
      ? runId
        ? { feed_run_id: runId }
        : null
      : ELEMENTS.every(([k]) => comp[k].trim() !== "" && Number.isFinite(Number(comp[k])))
        ? (Object.fromEntries(ELEMENTS.map(([k]) => [k, Number(comp[k])])) as HhvPredictIn)
        : null;
  const p = pred.data;
  return (
    <Panel code="AIM-PR" title="Predict HHV (ML)">
      <div className="flex flex-col gap-3">
        <Segmented
          label="Input"
          value={mode}
          onChange={setMode}
          options={[
            { value: "run", label: "Saved biomass run" },
            { value: "entered", label: "Enter C, H, O, N, S" },
          ]}
        />
        {mode === "run" ? (
          <div className="flex flex-col gap-1">
            <FeedstockSelect value={runId} onChange={setRunId} />
            {errors.feed_run_id && <span className="text-[11.5px] text-error">{errors.feed_run_id}</span>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {ELEMENTS.map(([k, sym]) => (
              <NumberField key={k} label={sym} unit="wt% db" value={comp[k]} onChange={(v) => setComp((c) => ({ ...c, [k]: v }))} error={errors[k] ?? null} placeholder="required" />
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
            <span className="text-text-secondary">{mode === "run" ? "Select a saved biomass run with an ultimate analysis." : "Enter the dry-basis ultimate analysis."}</span>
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
              <dt className="text-text-secondary">Channiwala & Parikh (engineering estimate)</dt>
              <dd className="num">{fmt(p.reference_cp_mj_kg, 2)} MJ/kg</dd>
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
  const m = models.data;
  const ready = m?.state === "ready";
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
        <PredictPanel ready={ready} />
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
        ) : (
          <ModelCard m={m} />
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
        <Panel code="AIM-CU" title="Curation of the HHV dataset">
          {datasets.data ? (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[12px]" data-testid="curation">
              <dt className="text-text-secondary">Rows read</dt>
              <dd className="num">{datasets.data.curation.rows_read}</dd>
              {Object.entries(datasets.data.curation.exclusions_by_reason).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-text-secondary">Excluded: {k}</dt>
                  <dd className="num">{v}</dd>
                </div>
              ))}
              <dt className="text-text-secondary">Rows kept · feedstock groups</dt>
              <dd className="num">
                {datasets.data.curation.rows_kept} · {datasets.data.curation.groups}
              </dd>
              {Object.entries(datasets.data.curation.by_source).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-text-secondary">{SOURCE_LABEL[k] ?? k}</dt>
                  <dd className="num">
                    {v.kept} / {v.read}
                  </dd>
                </div>
              ))}
              <dt className="text-text-secondary">Source workbook SHA-256</dt>
              <dd className="num truncate text-[10.5px]" title={datasets.data.curation.source_sha256}>
                {datasets.data.curation.source_sha256.slice(0, 16)}…
              </dd>
            </dl>
          ) : (
            <EmptyState title="Loading…" />
          )}
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-4 text-[11.5px] text-text-secondary">
            <li>Every row is a measured HHV (dry basis) from a published compilation; no synthetic or simulated rows.</li>
            <li>Splits are grouped by feedstock name, so copies of one measurement never straddle train and test.</li>
            <li>The test set is never used for training, selection or interval calibration.</li>
            <li>Predictions show a {ready && m?.card ? Math.round(100 * m.card.interval.level) : 90} % interval and an out-of-domain warning.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
