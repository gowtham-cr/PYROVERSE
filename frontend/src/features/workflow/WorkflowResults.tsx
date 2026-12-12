import type { EChartsCoreOption } from "echarts/core";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { WorkflowOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { SERIES_COLORS } from "../../charts/echarts";
import { Badge, ProvenanceBadge, type Tone } from "../../components/ui/Badge";
import { SelectField } from "../../components/ui/Fields";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { EmbeddedTwin } from "./EmbeddedTwin";
import { AccountingPanel, TimeseriesProfilePanel } from "./WorkflowDataPanels";

type AnyRec = Record<string, any>;

function qVal(q: AnyRec | null | undefined): number | null {
  return q && typeof q.value === "number" ? q.value : null;
}

function statusTone(status: string | undefined): Tone {
  switch (status) {
    case "completed":
    case "applicable":
    case "normal":
    case "accepted":
      return "ok";
    case "running":
      return "cyan";
    case "warning":
    case "duplicate":
      return "warn";
    case "blocked":
    case "failed":
    case "rejected":
    case "invalid":
    case "anomaly":
    case "critical":
      return "error";
    default:
      return "neutral";
  }
}

function statusLabel(status: string | undefined): string {
  if (!status) return "Pending";
  return status.replace(/_/g, " ");
}

export function WorkflowResults({ wf }: { wf: WorkflowOut }) {
  const ds = (wf.dataset_summary ?? {}) as AnyRec;
  const res = (wf.results ?? {}) as AnyRec;
  const feedstocks: AnyRec[] = Array.isArray(res.feedstocks) ? res.feedstocks : [];
  const comparison: AnyRec[] = Array.isArray(res.comparison_table) ? res.comparison_table : [];
  const mlCards: AnyRec[] = Array.isArray(res.ml_model_cards) ? res.ml_model_cards : [];
  const summary: AnyRec = (res.final_summary ?? {}) as AnyRec;

  const [tab, setTab] = useState("summary");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const safeIdx = selectedIdx < feedstocks.length ? selectedIdx : 0;
  const fs = feedstocks[safeIdx] ?? null;

  const m1 = (fs?.m1 ?? {}) as AnyRec;
  const m2 = (fs?.m2 ?? {}) as AnyRec;
  const m3 = (fs?.m3 ?? {}) as AnyRec;
  const m4 = (fs?.m4 ?? {}) as AnyRec;
  const m5 = (fs?.m5 ?? {}) as AnyRec;
  const m6 = (fs?.m6 ?? {}) as AnyRec;
  const m7 = (fs?.m7 ?? {}) as AnyRec;
  const m8 = (fs?.m8 ?? {}) as AnyRec;

  const char = (m1.characterization ?? {}) as AnyRec;
  const proxDb = (char.proximate?.db ?? {}) as AnyRec;
  const proxAr = (char.proximate?.ar ?? {}) as AnyRec;
  const ultDb = (char.ultimate?.db ?? {}) as AnyRec;
  const hv = (char.heating_value ?? {}) as AnyRec;

  // ---- ECharts options ----
  const m1Chart = useMemo<EChartsCoreOption | null>(() => {
    const vm = qVal(proxDb.volatile_matter);
    const fc = qVal(proxDb.fixed_carbon);
    const ash = qVal(proxDb.ash);
    if (vm === null || fc === null || ash === null) return null;
    const labels = ["Volatile matter", "Fixed carbon", "Ash"];
    const values = [vm, fc, ash];
    const ultKeys = [
      ["Carbon", qVal(ultDb.carbon)],
      ["Hydrogen", qVal(ultDb.hydrogen)],
      ["Oxygen", qVal(ultDb.oxygen)],
      ["Nitrogen", qVal(ultDb.nitrogen)],
      ["Sulfur", qVal(ultDb.sulfur)],
    ].filter(([, v]) => v !== null) as [string, number][];
    return {
      tooltip: { trigger: "axis" },
      grid: { left: 48, right: 20, top: 24, bottom: 44 },
      xAxis: { type: "category", data: [...labels, ...ultKeys.map(([k]) => k)], axisLabel: { rotate: 20 } },
      yAxis: { type: "value", name: "wt% (db)", max: 100 },
      series: [
        {
          name: "Composition (db)",
          type: "bar",
          data: [
            ...values.map((v) => ({ value: Number(v.toFixed(2)), itemStyle: { color: SERIES_COLORS[0] } })),
            ...ultKeys.map(([, v]) => ({ value: Number(v.toFixed(2)), itemStyle: { color: SERIES_COLORS[1] } })),
          ],
          barMaxWidth: 36,
        },
      ],
    };
  }, [proxDb, ultDb]);

  const m2Chart = useMemo<EChartsCoreOption | null>(() => {
    const s = m2.series as AnyRec | undefined;
    if (!s || !Array.isArray(s.t_min) || s.t_min.length === 0) return null;
    return {
      tooltip: { trigger: "axis" },
      legend: { bottom: 0 },
      grid: { left: 52, right: 56, top: 20, bottom: 44 },
      xAxis: { type: "category", name: "Time (min)", data: s.t_min.map((t: number) => t.toFixed(1)) },
      yAxis: [
        { type: "value", name: "Mass fraction (daf)", min: 0, max: 1 },
        { type: "value", name: "Temp (°C)" },
      ],
      series: [
        { name: "Unconverted biomass", type: "line", showSymbol: false, data: s.wood },
        { name: "Biochar", type: "line", showSymbol: false, data: s.char },
        { name: "Bio-oil / tar", type: "line", showSymbol: false, data: s.tar },
        { name: "Non-condensable gas", type: "line", showSymbol: false, data: s.gas },
        { name: "Temperature (°C)", type: "line", yAxisIndex: 1, showSymbol: false, lineStyle: { type: "dashed" }, data: s.temperature_c },
      ],
    };
  }, [m2.series]);

  const m3Sankey = useMemo<EChartsCoreOption | null>(() => {
    const sk = m3.sankey_mass as AnyRec | undefined;
    if (!sk || !Array.isArray(sk.nodes) || !Array.isArray(sk.links) || sk.links.length === 0) return null;
    return {
      tooltip: { trigger: "item" },
      series: [
        {
          type: "sankey",
          emphasis: { focus: "adjacency" },
          data: sk.nodes.map((n: string) => ({ name: n })),
          links: sk.links.map((l: AnyRec) => ({ source: l.source, target: l.target, value: Number(l.value.toFixed(3)) })),
          lineStyle: { color: "gradient", curveness: 0.45 },
          label: { color: "#e5eefc", fontSize: 11 },
        },
      ],
    };
  }, [m3.sankey_mass]);

  const m4Chart = useMemo<EChartsCoreOption | null>(() => {
    const cd = m4.composition_dry as AnyRec | undefined;
    if (!cd) return null;
    const species = ["H2", "CO", "CO2", "CH4", "N2"].filter((sp) => cd[sp] !== undefined);
    if (species.length === 0) return null;
    return {
      tooltip: { trigger: "axis" },
      grid: { left: 48, right: 20, top: 20, bottom: 36 },
      xAxis: { type: "category", data: species },
      yAxis: { type: "value", name: "Dry mol%" },
      series: [
        {
          name: "Dry syngas (mol%)",
          type: "bar",
          barMaxWidth: 40,
          data: species.map((sp, i) => ({
            value: Number(((qVal(cd[sp]) ?? 0) * 100).toFixed(2)),
            itemStyle: { color: SERIES_COLORS[i % SERIES_COLORS.length] },
          })),
        },
      ],
    };
  }, [m4.composition_dry]);

  const m8Chart = useMemo<EChartsCoreOption | null>(() => {
    const cands = (m8.pareto_candidates ?? []) as AnyRec[];
    const pts = cands.filter((c) => typeof c.cge === "number" && typeof c.q_plus === "number");
    if (pts.length === 0) return null;
    return {
      tooltip: {
        trigger: "item",
        formatter: (p: AnyRec) => {
          const d = p.data?.raw as AnyRec;
          if (!d) return "";
          return `T = ${fmt(d.temperature_c, 1)} °C · ER = ${fmt(d.equivalence_ratio, 3)}<br/>CGE = ${fmt(d.cge * 100, 2)} % · Q⁺ = ${fmt(d.q_plus, 3)} MJ/kg`;
        },
      },
      grid: { left: 56, right: 24, top: 24, bottom: 44 },
      xAxis: { type: "value", name: "External heat Q⁺ (MJ/kg dry)", nameLocation: "middle", nameGap: 28 },
      yAxis: { type: "value", name: "CGE LHV (%)" },
      series: [
        {
          name: "Verified Pareto front",
          type: "scatter",
          symbolSize: 11,
          data: pts.map((c) => ({
            value: [Number(c.q_plus.toFixed(4)), Number((c.cge * 100).toFixed(2))],
            raw: c,
            itemStyle: { color: c.verified ? "#34d399" : "#f59e0b" },
          })),
        },
      ],
    };
  }, [m8.pareto_candidates]);

  const tabItems = [
    { value: "summary", label: "Summary & dataset" },
    { value: "m1", label: "M1 Biomass" },
    { value: "m2", label: "M2 Pyrolysis" },
    { value: "m3", label: "M3 Flowsheet" },
    { value: "m4", label: "M4 Gasification" },
    { value: "m5", label: "M5 Validation" },
    { value: "m6", label: "M6 3D Twin" },
    { value: "m7", label: "M7 AI/ML" },
    { value: "m8", label: "M8 Optimization" },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Feedstock selector when multiple feedstocks were uploaded */}
      {feedstocks.length > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-4 rounded-md border border-border bg-panel/80 px-4 py-3">
          <div className="min-w-[260px] flex-1">
            <SelectField
              label={`Active feedstock (${feedstocks.length} validated record${feedstocks.length > 1 ? "s" : ""})`}
              value={String(safeIdx)}
              onChange={(v) => setSelectedIdx(Number(v))}
              options={feedstocks.map((item, idx) => ({
                value: String(idx),
                label: `${item.name}${item.feedstock_type ? ` · ${item.feedstock_type}` : ""} (${item.hhv_label})`,
              }))}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Readout
              label="HHV (db)"
              value={qVal(hv.hhv_constant_volume?.db) !== null ? fmt(qVal(hv.hhv_constant_volume?.db), 2) : "—"}
              unit="MJ/kg"
              tone="accent"
            />
            <Readout
              label="M4 CGE (LHV)"
              value={qVal(m4.cold_gas_efficiency_lhv) !== null ? fmt(qVal(m4.cold_gas_efficiency_lhv)! * 100, 1) : "—"}
              unit="%"
              tone="cyan"
            />
            <Readout
              label="M5 Balances"
              value={m5.all_closures_passed ? "Closed" : m5.status ? statusLabel(m5.status) : "—"}
              tone={m5.all_closures_passed ? "accent" : "default"}
            />
          </div>
        </div>
      )}

      <Tabs id="wfl-res" tabs={tabItems} value={tab} onChange={setTab} label="Unified M0–M8 results sections" />

      {/* TAB 0: Executive Summary, Dataset Summary & Multi-Feedstock Comparison */}
      {tab === "summary" && <TabPanel id="wfl-res" value="summary">
        <div className="flex flex-col gap-5">
          <Panel code="WFL-SUM" title="Executive engineering summary">
            {summary.headline && <p className="mb-3 text-[12.5px] text-text-primary">{summary.headline}</p>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Readout label="Accepted feedstocks" value={`${ds.accepted_count ?? 0}/${ds.total_rows ?? 0}`} sub={ds.filename ?? wf.filename} tone="accent" />
              <Readout
                label="Best HHV (db)"
                value={summary.best_hhv_feedstock ? fmt(summary.best_hhv_feedstock.hhv_db_mj_kg, 2) : "—"}
                unit={summary.best_hhv_feedstock ? "MJ/kg" : undefined}
                sub={summary.best_hhv_feedstock?.name ?? "No HHV computed"}
              />
              <Readout
                label="Best CGE (LHV)"
                value={summary.best_cge_feedstock ? fmt(summary.best_cge_feedstock.cge_lhv_pct, 1) : "—"}
                unit={summary.best_cge_feedstock ? "%" : undefined}
                sub={summary.best_cge_feedstock?.name ?? "Gasification blocked/pending"}
                tone="cyan"
              />
              <Readout
                label="Balance closures"
                value={summary.all_balance_closures_passed ? "Verified" : "Check warnings"}
                sub={`${summary.anomaly_count ?? 0} anomalies · ${summary.engineering_warning_count ?? 0} warnings`}
              />
            </div>
            {summary.provenance_note && (
              <p className="mt-4 text-[12px] text-text-secondary">{summary.provenance_note}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-[11.5px] text-text-secondary">
              <span className="num">File SHA-256: {wf.file_sha256 ? wf.file_sha256.slice(0, 16) : "—"}</span>
              <span className="num">Code version: {wf.code_version}</span>
              {ds.sheet_name && <span>Sheet: {ds.sheet_name}</span>}
              <span>Detected properties: {(ds.detected_properties ?? []).join(", ") || "—"}</span>
            </div>
          </Panel>

          {comparison.length > 0 && (
            <Panel code="WFL-CMP" title="Multi-feedstock comparison (M1–M8)" bodyClassName="p-0 overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="label border-b border-border text-left">
                    <th className="px-3 py-2">Feedstock</th>
                    <th className="px-3 py-2 text-right">VM db%</th>
                    <th className="px-3 py-2 text-right">Ash db%</th>
                    <th className="px-3 py-2 text-right">HHV MJ/kg</th>
                    <th className="px-3 py-2 text-right">M2 Char</th>
                    <th className="px-3 py-2 text-right">M4 H₂%</th>
                    <th className="px-3 py-2 text-right">M4 CGE%</th>
                    <th className="px-3 py-2 text-right">M7 ML HHV</th>
                    <th className="px-3 py-2 text-right">M8 Opt CGE%</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((c, idx) => (
                    <tr
                      key={`${c.name}-${idx}`}
                      className={`cursor-pointer border-b border-border last:border-0 hover:bg-raised/40 ${idx === safeIdx ? "bg-raised/60" : ""}`}
                      onClick={() => setSelectedIdx(idx)}
                    >
                      <td className="px-3 py-2 font-medium text-text-primary">{c.name}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.volatile_matter_db_wt, 1)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.ash_db_wt, 1)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.hhv_db_mj_kg, 2)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.m2_char_yield_daf, 3)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.m4_h2_dry_mol_pct, 1)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.m4_cge_lhv_pct, 1)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.m7_ml_hhv_ult_mj_kg ?? c.m7_ml_hhv_prox_mj_kg, 2)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(c.m8_opt_cge_pct, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}

          <AccountingPanel accounting={ds.accounting as AnyRec | undefined} />
          <TimeseriesProfilePanel profile={res.timeseries_profile as AnyRec | undefined} />

          <Panel code="WFL-VAL" title="Dataset validation & provenance summary">
            <div className="mb-3 flex flex-wrap gap-2">
              <Badge tone="neutral">Total input: {ds.total_rows ?? 0}</Badge>
              <Badge tone="cyan">
                Processed: {ds.processed_rows ?? ds.total_rows ?? 0} ({ds.batches_processed ?? 1} batch{(ds.batches_processed ?? 1) === 1 ? "" : "es"} × {ds.batch_size ?? 500})
              </Badge>
              <Badge tone="ok">{ds.accepted_count ?? 0} accepted</Badge>
              {(ds.rejected_count ?? 0) > 0 && <Badge tone="error">{ds.rejected_count} rejected</Badge>}
              {(ds.invalid_count ?? 0) > 0 && <Badge tone="error">{ds.invalid_count} invalid</Badge>}
              <Badge tone={ds.critical_count ? "error" : "neutral"}>{ds.critical_count ?? 0} critical errors</Badge>
              <Badge tone={ds.warning_count ? "warn" : "neutral"}>{ds.warning_count ?? 0} warnings</Badge>
              <Badge tone="cyan">{ds.info_count ?? 0} info messages</Badge>
              {(ds.duplicate_count ?? 0) > 0 && <Badge tone="warn">{ds.duplicate_count} duplicates skipped</Badge>}
              <Badge tone={(ds.failed_batches ?? 0) > 0 ? "error" : "ok"}>{ds.failed_batches ?? 0} failed batches</Badge>
            </div>
            {(ds.file_issues ?? []).length > 0 && (
              <ul className="mb-4 flex flex-col gap-1.5 text-[12px]">
                {(ds.file_issues as AnyRec[]).map((iss, idx) => (
                  <li key={idx} className="flex items-start gap-2 rounded border border-border bg-inset/60 px-3 py-1.5">
                    <Badge tone={statusTone(iss.severity)}>{iss.severity}</Badge>
                    <span className="text-text-secondary">{iss.message}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="label border-b border-border text-left">
                    <th className="px-2 py-1.5">Line</th>
                    <th className="px-2 py-1.5">Sample</th>
                    <th className="px-2 py-1.5">Status</th>
                    <th className="px-2 py-1.5">HHV</th>
                    <th className="px-2 py-1.5">Conversions / notes</th>
                  </tr>
                </thead>
                <tbody>
                  {((ds.validation_rows ?? []) as AnyRec[]).slice(0, 50).map((r) => (
                    <tr key={`${r.sheet_name ?? ""}-${r.line}`} className="border-b border-border/60 last:border-0">
                      <td className="num px-2 py-1.5 text-text-secondary">
                        {r.sheet_name ? `${r.sheet_name} · ` : ""}
                        {r.line}
                      </td>
                      <td className="px-2 py-1.5 font-medium">{r.name}</td>
                      <td className="px-2 py-1.5">
                        <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                      </td>
                      <td className="px-2 py-1.5 text-text-secondary">{r.hhv_label}</td>
                      <td className="px-2 py-1.5 text-text-secondary">
                        {[...(r.unit_conversions ?? []), r.detail].filter(Boolean).join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </TabPanel>}

      {/* TAB 1: M1 Biomass Characterization */}
      {tab === "m1" && <TabPanel id="wfl-res" value="m1">
        {!fs || m1.status !== "completed" ? (
          <EmptyState title="No M1 characterization result">Upload a valid biomass dataset to view M1 results.</EmptyState>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid gap-5 lg:grid-cols-2">
              <Panel
                code="WFL-M1A"
                title="Proximate & ultimate analysis (dry basis)"
                actions={
                  m1.run_id && (
                    <Link to={`/biomass?run=${m1.run_id}`} className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                      Open in M1 <ExternalLink className="size-3" />
                    </Link>
                  )
                }
              >
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {[
                      ["Moisture (as-received)", proxAr.moisture],
                      ["Volatile matter (db)", proxDb.volatile_matter],
                      ["Fixed carbon (db)", proxDb.fixed_carbon],
                      ["Ash (db)", proxDb.ash],
                      ["Carbon (db)", ultDb.carbon],
                      ["Hydrogen (db)", ultDb.hydrogen],
                      ["Oxygen (db)", ultDb.oxygen],
                      ["Nitrogen (db)", ultDb.nitrogen],
                      ["Sulfur (db)", ultDb.sulfur],
                    ].map(([lbl, q]) => (
                      <tr key={String(lbl)} className="border-b border-border/60 last:border-0">
                        <td className="py-1.5 text-text-secondary">{lbl}</td>
                        <td className="num py-1.5 text-right">{q ? `${fmt(q.value, 2)} ${q.unit}` : "Not reported"}</td>
                        <td className="py-1.5 pl-3 text-right">{q && <ProvenanceBadge provenance={q.provenance} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {char.empirical_formula && (
                  <p className="num mt-3 text-[12px] text-accent-2">Empirical formula: {char.empirical_formula}</p>
                )}
              </Panel>

              <Panel code="WFL-M1B" title="Heating values (HHV / LHV) & composition chart">
                <div className="mb-4 grid grid-cols-2 gap-3">
                  <Readout
                    label="HHV constant vol (db)"
                    value={fmt(qVal(hv.hhv_constant_volume?.db), 2)}
                    unit="MJ/kg"
                    sub={hv.method ?? "Not reported"}
                    tone="accent"
                  />
                  <Readout
                    label="LHV constant press (db)"
                    value={fmt(qVal(hv.lhv_constant_pressure?.db), 2)}
                    unit="MJ/kg"
                    sub={qVal(hv.lhv_constant_pressure?.ar) !== null ? `ar: ${fmt(qVal(hv.lhv_constant_pressure?.ar), 2)} MJ/kg` : "dry basis"}
                  />
                </div>
                {m1Chart && <Chart option={m1Chart} height={240} label="M1 feedstock composition" />}
              </Panel>
            </div>
          </div>
        )}
      </TabPanel>}

      {/* TAB 2: M2 Pyrolysis */}
      {tab === "m2" && <TabPanel id="wfl-res" value="m2">
        {!fs || m2.status !== "completed" ? (
          <EmptyState title="Pyrolysis not completed">{m2.message ?? "No pyrolysis output for this feedstock."}</EmptyState>
        ) : (
          <div className="flex flex-col gap-5">
            <Panel
              code="WFL-M2"
              title="M2 — Primary pyrolysis kinetics & product yields"
              actions={
                m2.run_id && (
                  <Link to={`/reports?run=${m2.run_id}`} className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                    Run report <ExternalLink className="size-3" />
                  </Link>
                )
              }
            >
              <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Readout label="Biochar yield (daf)" value={fmt((qVal(m2.yields_daf?.char) ?? 0) * 100, 1)} unit="wt%" sub={`${fmt(qVal(m2.flows_kg_h?.char), 2)} kg/h`} />
                <Readout label="Bio-oil / tar yield (daf)" value={fmt((qVal(m2.yields_daf?.tar) ?? 0) * 100, 1)} unit="wt%" sub={`${fmt(qVal(m2.flows_kg_h?.tar), 2)} kg/h`} tone="accent" />
                <Readout label="Gas yield (daf)" value={fmt((qVal(m2.yields_daf?.gas) ?? 0) * 100, 1)} unit="wt%" sub={`${fmt(qVal(m2.flows_kg_h?.gas), 2)} kg/h`} tone="cyan" />
                <Readout label="Mass balance residual" value={fmt(m2.mass_balance_residual_kg_h, 6)} unit="kg/h" sub={m2.kinetics?.label ?? "Thurner–Mann–Beck 1980"} />
              </div>
              {m2Chart && <Chart option={m2Chart} height={290} label="Pyrolysis temperature and product kinetics" />}
              {Array.isArray(m2.warnings) && m2.warnings.length > 0 && (
                <ul className="mt-3 list-disc pl-5 text-[12px] text-warn">
                  {m2.warnings.map((w: string, i: number) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </TabPanel>}

      {/* TAB 3: M3 Process Engineering & Flowsheet */}
      {tab === "m3" && <TabPanel id="wfl-res" value="m3">
        {!fs || !m3.run_id ? (
          <EmptyState title="Flowsheet not completed">{m3.message ?? "No flowsheet output available."}</EmptyState>
        ) : (
          <div className="flex flex-col gap-5">
            <Panel
              code="WFL-M3"
              title={`M3 — Integrated process flowsheet (Route ${m3.route})`}
              actions={
                <div className="flex items-center gap-2">
                  <Badge tone={m3.checks_passed ? "ok" : "warn"}>{m3.checks_passed ? "Balances closed" : "Check residuals"}</Badge>
                  <Link to={`/reports?run=${m3.run_id}`} className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                    Run report <ExternalLink className="size-3" />
                  </Link>
                </div>
              }
            >
              <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Readout label="Total mass in" value={fmt(m3.mass_in_kg_h, 2)} unit="kg/h" />
                <Readout label="Total mass out" value={fmt(m3.mass_out_kg_h, 2)} unit="kg/h" sub={`residual ${fmt(m3.mass_residual, 8)}`} />
                <Readout label="Energy in" value={m3.energy_in_kw !== null ? fmt(m3.energy_in_kw, 1) : "—"} unit="kW" />
                <Readout label="Net heat duty" value={m3.heat_total_kw !== null ? fmt(m3.heat_total_kw, 1) : "—"} unit="kW" tone="cyan" />
              </div>
              {m3Sankey && <Chart option={m3Sankey} height={260} label="Flowsheet mass balance Sankey" />}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="label border-b border-border text-left">
                      <th className="px-2 py-1.5">Stream</th>
                      <th className="px-2 py-1.5">Kind</th>
                      <th className="px-2 py-1.5">Route</th>
                      <th className="px-2 py-1.5 text-right">Mass (kg/h)</th>
                      <th className="px-2 py-1.5 text-right">Temp (°C)</th>
                      <th className="px-2 py-1.5 text-right">Energy (kW)</th>
                      <th className="px-2 py-1.5 text-right">Provenance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((m3.streams ?? []) as AnyRec[]).map((st) => (
                      <tr key={st.id} className="border-b border-border/60 last:border-0">
                        <td className="px-2 py-1.5 font-medium">
                          <span className="num text-accent">{st.id}</span> {st.name}
                        </td>
                        <td className="px-2 py-1.5 text-text-secondary">{st.kind}</td>
                        <td className="px-2 py-1.5 text-text-secondary">
                          {st.source} → {st.target}
                        </td>
                        <td className="num px-2 py-1.5 text-right">{fmt(st.mass_kg_h, 2)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(st.temperature_c, 1)}</td>
                        <td className="num px-2 py-1.5 text-right">{st.energy_kw !== null ? fmt(st.energy_kw, 2) : "—"}</td>
                        <td className="px-2 py-1.5 text-right">
                          <ProvenanceBadge provenance={st.provenance} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        )}
      </TabPanel>}

      {/* TAB 4: M4 Gasification */}
      {tab === "m4" && <TabPanel id="wfl-res" value="m4">
        {!fs || !m4.run_id ? (
          <Panel code="WFL-M4" title="M4 — Gasification equilibrium">
            <EmptyState title={`Gasification ${statusLabel(m4.status)}`}>
              {m4.message ?? "Gasification requires ultimate analysis (C, H, ultimate basis)."}
            </EmptyState>
          </Panel>
        ) : (
          <Panel
            code="WFL-M4"
            title="M4 — 0-D Gibbs equilibrium gasification"
            actions={
              <Link to={`/reports?run=${m4.run_id}`} className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                Run report <ExternalLink className="size-3" />
              </Link>
            }
          >
            <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Readout label="Operating condition" value={`${fmt(qVal(m4.temperature_c), 0)} °C`} sub={`Agent: ${m4.agent}${m4.equivalence_ratio ? ` · ER ${fmt(m4.equivalence_ratio, 2)}` : ""}`} />
              <Readout label="Dry syngas yield" value={fmt(qVal(m4.gas_yield_dry_nm3_per_kg), 3)} unit="Nm³/kg" sub={`LHV ${fmt(qVal(m4.gas_lhv_mj_nm3), 2)} MJ/Nm³`} tone="accent" />
              <Readout label="Cold gas efficiency (LHV)" value={qVal(m4.cold_gas_efficiency_lhv) !== null ? fmt(qVal(m4.cold_gas_efficiency_lhv)! * 100, 1) : "—"} unit="%" tone="cyan" />
              <Readout label="Carbon conversion" value={fmt((qVal(m4.carbon_conversion) ?? 0) * 100, 1)} unit="%" sub={`Heat duty ${fmt(qVal(m4.heat_duty_mj_per_kg), 2)} MJ/kg`} />
            </div>
            {m4Chart && <Chart option={m4Chart} height={260} label="Dry syngas composition (mol%)" />}
          </Panel>
        )}
      </TabPanel>}

      {/* TAB 5: M5 Engineering Validation */}
      {tab === "m5" && <TabPanel id="wfl-res" value="m5">
        <div className="flex flex-col gap-5">
          <Panel
            code="WFL-M5A"
            title="M5 — Mass, element & energy balance closures"
            actions={
              <Badge tone={m5.all_closures_passed ? "ok" : "warn"}>
                {m5.all_closures_passed ? "All closures passed" : statusLabel(m5.status)}
              </Badge>
            }
          >
            {(m5.audits ?? []).length === 0 ? (
              <EmptyState title="No audits recorded">{m5.message ?? "Process runs are required for balance auditing."}</EmptyState>
            ) : (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="label border-b border-border text-left">
                    <th className="px-2 py-1.5">Module</th>
                    <th className="px-2 py-1.5">Route</th>
                    <th className="px-2 py-1.5">Reproduced</th>
                    <th className="px-2 py-1.5">Mass residual</th>
                    <th className="px-2 py-1.5">Energy residual</th>
                    <th className="px-2 py-1.5 text-right">Audit link</th>
                  </tr>
                </thead>
                <tbody>
                  {(m5.audits as AnyRec[]).map((a, idx) => (
                    <tr key={idx} className="border-b border-border/60 last:border-0">
                      <td className="px-2 py-1.5 font-medium">{a.module} ({a.run_kind})</td>
                      <td className="px-2 py-1.5">{a.route ?? "—"}</td>
                      <td className="px-2 py-1.5">
                        <Badge tone={a.checks_passed ? "ok" : "error"}>{a.checks_passed ? "Pass" : "Fail"}</Badge>
                      </td>
                      <td className="num px-2 py-1.5">{fmt(a.overall?.mass_residual, 9)}</td>
                      <td className="num px-2 py-1.5">{a.overall?.energy_residual !== null && a.overall?.energy_residual !== undefined ? fmt(a.overall.energy_residual, 8) : "—"}</td>
                      <td className="px-2 py-1.5 text-right">
                        {a.run_id && (
                          <Link to={`/calculations?run=${a.run_id}`} className="text-accent-2 hover:underline">
                            Open M5 audit
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <Panel
            code="WFL-M5B"
            title="Deterministic physics anomaly diagnostics"
            actions={<Badge tone={statusTone(m5.anomaly_status)}>{m5.anomaly_status ?? "normal"}</Badge>}
          >
            {((m5.anomalies ?? []) as AnyRec[]).flatMap((an) => an.findings ?? []).length === 0 ? (
              <p className="text-[12.5px] text-ok">No thermodynamic, closure, or physical-validity anomalies flagged across M1–M4 runs.</p>
            ) : (
              <ul className="flex flex-col gap-2 text-[12px]">
                {((m5.anomalies ?? []) as AnyRec[]).flatMap((an) =>
                  (an.findings ?? []).map((f: AnyRec, idx: number) => (
                    <li key={`${an.run_id}-${f.code}-${idx}`} className="flex flex-wrap items-center gap-2 rounded border border-border bg-inset/60 px-3 py-2">
                      <Badge tone={statusTone(f.severity)}>{f.severity}</Badge>
                      <span className="num text-text-secondary">{f.code}</span>
                      <span className="flex-1 text-text-primary">{f.message}</span>
                      {f.threshold && <span className="num text-[11px] text-text-secondary">threshold: {f.threshold}</span>}
                    </li>
                  )),
                )}
              </ul>
            )}
          </Panel>
        </div>
      </TabPanel>}

      {/* TAB 6: M6 3D Digital Twin */}
      {tab === "m6" && <TabPanel id="wfl-res" value="m6">
        <EmbeddedTwin runId={m6.twin_run_id ?? res.primary_twin_run_id ?? null} />
      </TabPanel>}

      {/* TAB 7: M7 AI/ML */}
      {tab === "m7" && <TabPanel id="wfl-res" value="m7">
        <div className="flex flex-col gap-5">
          <Panel
            code="WFL-M7A"
            title="M7 — Trained ML HHV predictions (90% split-conformal intervals)"
            actions={
              <Link to="/ai" className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                Full AI model registry <ExternalLink className="size-3" />
              </Link>
            }
          >
            <div className="grid gap-4 md:grid-cols-3">
              <Readout
                label="Measured / correlation HHV (db)"
                value={fmt(m7.measured_hhv_db_mj_kg ?? m7.correlation_hhv_db_mj_kg, 2)}
                unit="MJ/kg"
                sub={m7.measured_hhv_db_mj_kg ? "Measured input" : m7.correlation_hhv_db_mj_kg ? "Channiwala–Parikh correlation" : "Not available"}
              />
              <Readout
                label="ML HHV (ultimate baseline)"
                value={m7.hhv_ultimate ? fmt(m7.hhv_ultimate.hhv_mj_kg, 2) : "—"}
                unit={m7.hhv_ultimate ? "MJ/kg" : undefined}
                sub={
                  m7.hhv_ultimate
                    ? `90% CI [${fmt(m7.hhv_ultimate.lower_mj_kg, 2)}, ${fmt(m7.hhv_ultimate.upper_mj_kg, 2)}] · ${m7.hhv_ultimate.in_domain ? "In domain" : "Outside domain"}`
                    : "Requires ultimate C/H/O"
                }
                tone="accent"
              />
              <Readout
                label="ML HHV (proximate baseline)"
                value={m7.hhv_proximate ? fmt(m7.hhv_proximate.hhv_mj_kg, 2) : "—"}
                unit={m7.hhv_proximate ? "MJ/kg" : undefined}
                sub={
                  m7.hhv_proximate
                    ? `90% CI [${fmt(m7.hhv_proximate.lower_mj_kg, 2)}, ${fmt(m7.hhv_proximate.upper_mj_kg, 2)}] · ${m7.hhv_proximate.in_domain ? "In domain" : "Outside domain"}`
                    : "Unavailable"
                }
                tone="cyan"
              />
            </div>
            {m7.limitations && <p className="mt-3 text-[12px] text-text-secondary">{m7.limitations}</p>}
          </Panel>

          {mlCards.length > 0 && (
            <Panel code="WFL-M7B" title="Trained model evaluation metrics & dataset provenance">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="label border-b border-border text-left">
                    <th className="px-2 py-1.5">Task</th>
                    <th className="px-2 py-1.5">Algorithm</th>
                    <th className="px-2 py-1.5">Dataset</th>
                    <th className="px-2 py-1.5 text-right">Test MAE</th>
                    <th className="px-2 py-1.5 text-right">Test R²</th>
                    <th className="px-2 py-1.5 text-right">90% Coverage</th>
                    <th className="px-2 py-1.5 text-right">SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {mlCards.map((c) => (
                    <tr key={c.task_id} className="border-b border-border/60 last:border-0">
                      <td className="px-2 py-1.5 font-medium">{c.task_id}</td>
                      <td className="px-2 py-1.5 text-text-secondary">{c.selected_algorithm}</td>
                      <td className="px-2 py-1.5 text-text-secondary">
                        {c.dataset} ({c.n_rows} rows)
                      </td>
                      <td className="num px-2 py-1.5 text-right">{fmt(c.test_metrics?.mae, 3)} MJ/kg</td>
                      <td className="num px-2 py-1.5 text-right">{fmt(c.test_metrics?.r2, 3)}</td>
                      <td className="num px-2 py-1.5 text-right">{fmt((c.conformal_90?.empirical_coverage ?? 0) * 100, 1)}%</td>
                      <td className="num px-2 py-1.5 text-right text-text-secondary">{String(c.dataset_sha256 ?? "").slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </div>
      </TabPanel>}

      {/* TAB 8: M8 NSGA-II Optimization */}
      {tab === "m8" && <TabPanel id="wfl-res" value="m8">
        {!fs || !m8.study_id ? (
          <Panel code="WFL-M8" title="M8 — NSGA-II multi-objective optimization">
            <EmptyState title={`Optimization ${statusLabel(m8.status)}`}>
              {m8.message ?? "Optimization requires ultimate analysis and feedstock HHV."}
            </EmptyState>
          </Panel>
        ) : (
          <div className="flex flex-col gap-5">
            <Panel
              code="WFL-M8"
              title="M8 — NSGA-II Pareto front & optimal operating conditions (G1)"
              actions={
                <Link to="/scenarios" className="inline-flex items-center gap-1 text-[11.5px] text-accent-2 hover:underline">
                  Manage studies in Scenarios <ExternalLink className="size-3" />
                </Link>
              }
            >
              {m8.recommended_candidate && (
                <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Readout label="Optimal temperature" value={fmt(m8.recommended_candidate.temperature_c, 1)} unit="°C" tone="accent" />
                  <Readout label="Optimal ER" value={fmt(m8.recommended_candidate.equivalence_ratio, 3)} sub={`Agent: ${m8.agent}`} />
                  <Readout
                    label="Predicted CGE (LHV)"
                    value={fmt((m8.recommended_candidate.cge ?? 0) * 100, 2)}
                    unit="%"
                    tone="cyan"
                    sub={
                      (m8.recommended_candidate.cge ?? 0) > 1
                        ? "Above 100 %: CGE counts only the fuel's LHV as input; the external heat Q⁺ supplies the rest"
                        : undefined
                    }
                  />
                  <Readout
                    label="External heat Q⁺"
                    value={fmt(m8.recommended_candidate.q_plus, 3)}
                    unit="MJ/kg"
                    sub={`${m8.verified_count}/${m8.n_front} Pareto verified (${m8.n_evaluations} evals)`}
                  />
                </div>
              )}
              {m8Chart && <Chart option={m8Chart} height={280} label="M8 NSGA-II Pareto front (CGE vs external heat)" />}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="label border-b border-border text-left">
                      <th className="px-2 py-1.5">#</th>
                      <th className="px-2 py-1.5 text-right">Temp (°C)</th>
                      <th className="px-2 py-1.5 text-right">ER</th>
                      <th className="px-2 py-1.5 text-right">CGE (%)</th>
                      <th className="px-2 py-1.5 text-right">Q⁺ (MJ/kg)</th>
                      <th className="px-2 py-1.5 text-right">Gas LHV</th>
                      <th className="px-2 py-1.5 text-right">Carbon conv%</th>
                      <th className="px-2 py-1.5 text-right">Verification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((m8.pareto_candidates ?? []) as AnyRec[]).slice(0, 25).map((p) => (
                      <tr key={p.candidate_id} className="border-b border-border/60 last:border-0">
                        <td className="num px-2 py-1.5 text-text-secondary">{p.ordinal}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(p.temperature_c, 1)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(p.equivalence_ratio, 3)}</td>
                        <td className="num px-2 py-1.5 text-right text-accent-2">{fmt((p.cge ?? 0) * 100, 2)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(p.q_plus, 3)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(p.gas_lhv_mj_nm3, 2)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt((p.carbon_conversion ?? 0) * 100, 1)}</td>
                        <td className="px-2 py-1.5 text-right">
                          <Badge tone={p.verified ? "ok" : "warn"}>{p.verified ? "Verified" : "Unverified"}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        )}
      </TabPanel>}
    </div>
  );
}
