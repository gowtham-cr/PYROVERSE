/**
 * Digital Twin analysis panels (MSD digital-twin.md D-DT-9 … D-DT-11): what-if operating parameters, operating
 * conditions, material and energy flows, state comparison, one-variable sensitivity and the G1 objectives of a state.
 * Every number shown comes from a backend model solution; nothing here is measured or live.
 */
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ApiError, api, type FlowsheetIn, type G1StateIn, type SensitivityOut, type TwinWhatIfOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { Badge, ProvenanceBadge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField } from "../../components/ui/Fields";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { AUDITABLE_KINDS, KIND_LABEL } from "../calc/calcModel";
import type { Agent, TMode } from "../gasification/model";
import { shortId } from "../history/RunTable";
import { FeedstockSelect } from "../process/FeedstockSelect";
import { sankeyOption } from "../process/FlowsheetResults";
import { temperatureColor } from "./twinModel";
import {
  applyEdits,
  baseValue,
  changedInputs,
  compareStates,
  editsFromRequest,
  g1Applicable,
  isWhatIf,
  SENSITIVITY_LABEL,
  type SensitivityVariable,
  sensitivityVariables,
  sweepValues,
  type TwinState,
  type WhatIfEdits,
} from "./whatIfModel";

const SAVED_COLOUR = "#93a6c3";
const WHAT_IF_COLOUR = "#22d3ee";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- What-if operating parameters (D-DT-9) -----------------------------------------------------------------------

export function WhatIfPanel({ base, current, onSolved, onReset }: { base: FlowsheetIn; current: FlowsheetIn; onSolved: (w: TwinWhatIfOut) => void; onReset: () => void }) {
  const [edits, setEdits] = useState<WhatIfEdits>(() => editsFromRequest(current));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const solve = useMutation({
    mutationFn: (r: FlowsheetIn) => api.twinWhatIf(r),
    onSuccess: onSolved,
    onError: (e) => setErrors(e instanceof ApiError ? e.fieldErrors : {}),
  });
  const set = <K extends keyof WhatIfEdits>(k: K, v: WhatIfEdits[K]) => setEdits((e) => ({ ...e, [k]: v }));
  const g = base.gasifier;
  const submit = () => {
    const r = applyEdits(base, edits);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    solve.mutate({ ...r.request, name: `What-if of ${base.name}` });
  };
  const changed = base === current ? [] : changedInputs(base, current);
  return (
    <Panel code="DTW-WI" title="Interactive reactor parameters (what-if)">
      <p className="mb-3 text-[11.5px] text-text-secondary">
        Change operating parameters and re-solve with the same models (M3 with M2 and M4, audited by M5). The result replaces the 3D state as an <strong>unsaved what-if state</strong>: a model result, not a measurement,
        and nothing is stored. Route {base.route}, product data and char analysis are kept from the saved run.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FeedstockSelect value={edits.feed_run_id} onChange={(v) => set("feed_run_id", v)} />
          {errors.feed_run_id && <p className="mt-1 text-[11px] text-error">{errors.feed_run_id}</p>}
        </div>
        <NumberField label="Feed rate" unit="kg/h" value={edits.feed_rate_kg_h} onChange={(v) => set("feed_rate_kg_h", v)} error={errors.feed_rate_kg_h} step={1} />
        <Segmented label="Feed rate basis" value={edits.feed_rate_basis} onChange={(v) => set("feed_rate_basis", v)} options={[{ value: "ar", label: "As received" }, { value: "db", label: "Dry" }]} />
        {base.route === "D" && (
          <NumberField label="Fraction of feed to the gasifier" value={edits.split_to_gasifier} onChange={(v) => set("split_to_gasifier", v)} error={errors.split_to_gasifier} step={0.05} />
        )}
        {base.programme && (
          <>
            <NumberField label="Pyrolysis final temperature" unit="°C" value={edits.tf_c} onChange={(v) => set("tf_c", v)} error={errors.tf_c} step={5} />
            <NumberField label="Heating rate" unit="K/min" value={edits.heating_rate_k_min} onChange={(v) => set("heating_rate_k_min", v)} error={errors.heating_rate_k_min} step={1} />
            <NumberField label="Hold time" unit="min" value={edits.hold_min} onChange={(v) => set("hold_min", v)} error={errors.hold_min} step={1} />
          </>
        )}
        {g && (
          <>
            <SelectField<Agent>
              label="Gasifying agent"
              value={edits.agent}
              onChange={(v) => set("agent", v)}
              options={[
                { value: "air", label: "Air" },
                { value: "oxygen", label: "Oxygen" },
                { value: "steam", label: "Steam" },
                { value: "air_steam", label: "Air + steam" },
              ]}
            />
            <Segmented<TMode> label="Temperature mode" value={edits.temperature_mode} onChange={(v) => set("temperature_mode", v)} options={[{ value: "specified", label: "Specified" }, { value: "adiabatic", label: "Adiabatic" }]} />
            {edits.temperature_mode === "specified" && (
              <NumberField label="Gasifier temperature" unit="°C" value={edits.temperature_c} onChange={(v) => set("temperature_c", v)} error={errors.temperature_c} step={10} />
            )}
            {edits.agent !== "steam" && <NumberField label="Equivalence ratio" value={edits.equivalence_ratio} onChange={(v) => set("equivalence_ratio", v)} error={errors.equivalence_ratio} step={0.01} />}
            {(edits.agent === "steam" || edits.agent === "air_steam") && (
              <NumberField label="Steam-to-biomass" unit="kg/kg dry" value={edits.steam_to_biomass} onChange={(v) => set("steam_to_biomass", v)} error={errors.steam_to_biomass} step={0.05} />
            )}
          </>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" loading={solve.isPending} onClick={submit}>
          Solve what-if
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={base === current}
          onClick={() => {
            setEdits(editsFromRequest(base));
            setErrors({});
            onReset();
          }}
        >
          Back to the saved run
        </Button>
        {solve.isError && <span className="text-[11.5px] text-error">{errorText(solve.error)}</span>}
      </div>
      {changed.length > 0 && <p className="mt-2 text-[11px] text-text-secondary">Inputs changed from the saved run: {changed.join(", ")}</p>}
    </Panel>
  );
}

// ---- Operating conditions -----------------------------------------------------------------------------------------

export function ConditionsPanel({ columns }: { columns: { label: string; state: TwinState }[] }) {
  const ids = [...new Set(columns.flatMap((c) => c.state.units.map((u) => u.id)))];
  const scale = columns[0]!.state.temperature_scale_c as [number, number];
  const colour = (i: number) => (columns.length === 1 ? undefined : i === 0 ? SAVED_COLOUR : WHAT_IF_COLOUR);
  const bars = (key: "temperature_c" | "heat_kw", name: string, unit: string): EChartsCoreOption => ({
    tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? `${v.toFixed(1)} ${unit}` : "—") },
    legend: columns.length > 1 ? { top: 0, textStyle: { color: CHART_CHROME.text, fontSize: 11 } } : undefined,
    grid: { left: 60, right: 16, top: columns.length > 1 ? 28 : 12, bottom: 28 },
    xAxis: { type: "category", data: ids },
    yAxis: { type: "value", name: `${name} (${unit})`, nameTextStyle: { color: CHART_CHROME.text } },
    series: columns.map((c, i) => ({
      type: "bar",
      name: c.label,
      color: colour(i),
      data: ids.map((id) => {
        const u = c.state.units.find((x) => x.id === id);
        const v = u ? (u[key] ?? null) : null;
        return key === "temperature_c" && columns.length === 1 ? { value: v, itemStyle: { color: temperatureColor(v, scale) } } : v;
      }),
    })),
  });
  return (
    <Panel code="DTW-OC" title="Operating conditions (computed)">
      <div className="grid gap-4 lg:grid-cols-2">
        <Chart option={bars("temperature_c", "Outlet temperature", "°C")} height={220} label="Unit outlet temperatures" />
        <Chart option={bars("heat_kw", "Heat duty", "kW")} height={220} label="Unit heat duties" />
      </div>
      <p className="mt-2 text-[11px] text-text-secondary">
        0-D units at their computed outlet temperature (single-bar colours on the twin's fixed {scale[0]}–{scale[1]} °C scale). Heat duty: positive = heat supplied to the unit, negative = heat removed. No spatial temperature
        field is computed.
      </p>
    </Panel>
  );
}

// ---- Material and energy flows -------------------------------------------------------------------------------------

export function FlowsPanel({ state }: { state: TwinState }) {
  const [view, setView] = useState<"mass" | "energy">("mass");
  const t = state.totals;
  const sankey = view === "mass" ? state.sankey_mass : state.sankey_energy;
  return (
    <Panel code="DTW-FL" title="Material and energy flows (M3 solution)" actions={<Segmented label="Flow view" value={view} onChange={setView} options={[{ value: "mass", label: "Mass" }, { value: "energy", label: "Energy" }]} />}>
      {sankey ? (
        <Chart option={sankeyOption(sankey, view === "mass" ? "kg/h" : "kW")} height={280} label={view === "mass" ? "Mass flow Sankey" : "Energy flow Sankey"} />
      ) : view === "energy" && t ? (
        <EmptyState title="No energy Sankey">Energy values are missing for: {t.energy_missing.join(", ") || "—"} (D-EC-6: missing properties are never estimated).</EmptyState>
      ) : (
        <EmptyState title="No flow summary">This state carries no flow summary.</EmptyState>
      )}
      {t && (
        <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] sm:grid-cols-4">
          <dt className="text-text-secondary">Mass in</dt>
          <dd>{fmt(t.mass_in_kg_h, 2)} kg/h</dd>
          <dt className="text-text-secondary">Mass out</dt>
          <dd>{fmt(t.mass_out_kg_h, 2)} kg/h</dd>
          <dt className="text-text-secondary">Energy in</dt>
          <dd>{t.energy_in_kw === null ? "—" : `${fmt(t.energy_in_kw, 1)} kW`}</dd>
          <dt className="text-text-secondary">Energy out</dt>
          <dd>{t.energy_out_kw === null ? "—" : `${fmt(t.energy_out_kw, 1)} kW`}</dd>
          <dt className="text-text-secondary">External heat</dt>
          <dd>{t.heat_total_kw === null ? "—" : `${fmt(t.heat_total_kw, 1)} kW`}</dd>
          <dt className="text-text-secondary">Mass residual</dt>
          <dd>{t.mass_residual.toExponential(1)}</dd>
          <dt className="text-text-secondary">Energy residual</dt>
          <dd>{t.energy_residual === null ? "—" : t.energy_residual.toExponential(1)}</dd>
        </dl>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="num w-full text-[11.5px]" aria-label="Streams">
          <thead className="text-left text-text-secondary">
            <tr>
              <th className="py-1 pr-2 font-normal">Stream</th>
              <th className="pr-2 font-normal">From → to</th>
              <th className="pr-2 text-right font-normal">kg/h</th>
              <th className="pr-2 text-right font-normal">°C</th>
              <th className="text-right font-normal">kW</th>
            </tr>
          </thead>
          <tbody>
            {state.streams.map((s) => (
              <tr key={s.id} className="border-t border-border/60">
                <td className="py-1 pr-2">
                  <span className="text-accent">{s.id}</span> <span className="font-sans">{s.name}</span>
                </td>
                <td className="pr-2 font-sans text-text-secondary">
                  {s.source} → {s.target}
                </td>
                <td className="pr-2 text-right">{fmt(s.mass_kg_h, 2)}</td>
                <td className="pr-2 text-right">{fmt(s.temperature_c, 1)}</td>
                <td className="text-right">{s.energy_kw === null ? "—" : fmt(s.energy_kw, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-text-secondary">Stream energy: chemical (HHV) plus sensible and latent energy, relative to the combustion products at 25 °C (M5 D-EC-2).</p>
    </Panel>
  );
}

// ---- Performance comparison ------------------------------------------------------------------------------------------

export function ComparisonTable({ columns }: { columns: { label: string; state: TwinState }[] }) {
  const rows = useMemo(() => compareStates(columns.map((c) => c.state)), [columns]);
  let group = "";
  return (
    <div className="overflow-x-auto">
      <table className="num w-full text-[11.5px]" aria-label="State comparison">
        <thead className="text-left text-text-secondary">
          <tr>
            <th className="py-1 pr-2 font-normal">Computed value</th>
            {columns.map((c, i) => (
              <th key={i} className="pr-2 text-right font-normal">
                {c.label}
                {i > 0 && " (Δ)"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.flatMap((r) => {
            const out = [];
            if (r.group !== group) {
              group = r.group;
              out.push(
                <tr key={`g-${r.group}`}>
                  <td colSpan={columns.length + 1} className="pt-2 font-sans text-[11px] text-accent">
                    {r.group}
                  </td>
                </tr>,
              );
            }
            out.push(
              <tr key={r.key} className="border-t border-border/60">
                <td className="py-0.5 pr-2 font-sans text-text-secondary">
                  {r.label}
                  {r.unit && ` (${r.unit})`}
                </td>
                {r.values.map((v, i) => (
                  <td key={i} className="pr-2 text-right">
                    {v === null ? (r.texts[i] ?? "—") : fmt(v, 2)}
                    {i > 0 && r.deltas[i] !== null && <span className={`ml-1 ${r.deltas[i] === 0 ? "text-text-secondary" : "text-accent-2"}`}>({r.deltas[i]! >= 0 ? "+" : ""}{fmt(r.deltas[i], 2)})</span>}
                  </td>
                ))}
              </tr>,
            );
            return out;
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Process performance comparison: the shown state(s) and up to three other saved runs, each recomputed by the twin. */
export function ComparePanel({ columns, savedId }: { columns: { label: string; state: TwinState }[]; savedId: string | null }) {
  const MAX_EXTRA = 3;
  const [extra, setExtra] = useState<string[]>([]);
  const runs = useQuery({
    queryKey: ["runs", "auditable"],
    queryFn: async () => (await api.allRuns()).filter((r) => (AUDITABLE_KINDS as readonly string[]).includes(r.kind)),
    retry: false,
  });
  const others = useQueries({ queries: extra.map((id) => ({ queryKey: ["twin", id], queryFn: () => api.twin(id), retry: false })) });
  const name = (id: string) => runs.data?.find((r) => r.id === id)?.name ?? shortId(id);
  const all = [...columns, ...others.flatMap((q, i) => (q.data ? [{ label: `${name(extra[i]!)} · ${shortId(extra[i]!)}`, state: q.data as TwinState }] : []))];
  const options = (runs.data ?? []).filter((r) => r.id !== savedId && !extra.includes(r.id));
  return (
    <Panel code="DTW-CMP" title="Process performance comparison (computed)">
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1">
          <SelectField
            label={`Add a saved run (up to ${MAX_EXTRA})`}
            value=""
            onChange={(id) => id && extra.length < MAX_EXTRA && setExtra([...extra, id])}
            options={[{ value: "", label: extra.length >= MAX_EXTRA ? "Limit reached" : "Select a pyrolysis, gasification or process run" }, ...options.map((r) => ({ value: r.id, label: `${r.name} · ${KIND_LABEL[r.kind] ?? r.kind} · ${shortId(r.id)}` }))]}
          />
        </div>
        {extra.map((id) => (
          <Button key={id} size="sm" variant="ghost" onClick={() => setExtra(extra.filter((x) => x !== id))}>
            Remove {name(id)}
          </Button>
        ))}
      </div>
      {others.some((q) => q.isPending) && <p className="mb-2 text-[11.5px] text-text-secondary">Recomputing the added runs…</p>}
      {others.map((q, i) => (q.isError ? <p key={extra[i]} className="mb-2 text-[11.5px] text-error">{name(extra[i]!)}: {errorText(q.error)}</p> : null))}
      <ComparisonTable columns={all} />
      <p className="mt-2 text-[11px] text-text-secondary">
        Every column is a model solution: saved runs are re-solved from their stored inputs and checked against their stored outputs; a what-if is unsaved. Δ is the difference from the first column. Runs of
        different routes share only the units they have in common.
      </p>
    </Panel>
  );
}

// ---- Sensitivity (D-DT-10) ------------------------------------------------------------------------------------------

function defaultRange(v: SensitivityVariable, b: number | null): [string, string] {
  if (b === null) return ["", ""];
  const span: Partial<Record<SensitivityVariable, number>> = { "gasifier.temperature_c": 100, "programme.tf_c": 75, "gasifier.equivalence_ratio": 0.1, "split_to_gasifier": 0.2 };
  const d = span[v] ?? Math.abs(b) * 0.5;
  const lo = v === "gasifier.equivalence_ratio" || v === "split_to_gasifier" ? Math.max(0.01, b - d) : Math.max(0, b - d);
  const hi = v === "gasifier.equivalence_ratio" || v === "split_to_gasifier" ? Math.min(v === "split_to_gasifier" ? 1 : 0.99, b + d) : b + d;
  return [String(Number(lo.toPrecision(6))), String(Number(hi.toPrecision(6)))];
}

function sensitivityOption(s: SensitivityOut, output: string): EChartsCoreOption {
  const o = s.outputs.find((x) => x.id === output);
  const ok = s.points.filter((p) => p.outcome === "ok");
  return {
    tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? v.toFixed(3) : "—") },
    grid: { left: 64, right: 20, top: 16, bottom: 40 },
    xAxis: { type: "value", name: `${s.label}${s.unit ? ` (${s.unit})` : ""}`, nameLocation: "middle", nameGap: 26, scale: true },
    yAxis: { type: "value", name: o ? `${o.label}${o.unit ? ` (${o.unit})` : ""}` : output, scale: true, nameTextStyle: { color: CHART_CHROME.text } },
    series: [
      {
        type: "line",
        name: o?.label ?? output,
        color: WHAT_IF_COLOUR,
        symbolSize: 6,
        data: ok.map((p) => [p.value, p.outputs?.[output] ?? null]),
        ...(s.base_value !== null
          ? { markLine: { silent: true, symbol: "none", lineStyle: { color: CHART_CHROME.muted, type: "dashed" }, label: { color: CHART_CHROME.text, formatter: "this state" }, data: [{ xAxis: s.base_value }] } }
          : {}),
      },
    ],
  };
}

export function SensitivityPanel({ request }: { request: FlowsheetIn }) {
  const vars = sensitivityVariables(request);
  const [variable, setVariable] = useState<SensitivityVariable>(vars[0]!);
  const [range, setRange] = useState<[string, string]>(() => defaultRange(vars[0]!, baseValue(request, vars[0]!)));
  const [points, setPoints] = useState("9");
  const [output, setOutput] = useState("");
  const run = useMutation({ mutationFn: api.twinSensitivity });
  const key = JSON.stringify(request);
  useEffect(() => {
    // A new state invalidates the sweep around the old one.
    const v = vars.includes(variable) ? variable : vars[0]!;
    setVariable(v);
    setRange(defaultRange(v, baseValue(request, v)));
    run.reset();
  }, [key]);
  const s = run.data;
  const shown = s && s.outputs.some((o) => o.id === output) ? output : (s?.outputs[0]?.id ?? "");
  const from = Number(range[0]);
  const to = Number(range[1]);
  const valid = range[0] !== "" && range[1] !== "" && Number.isFinite(from) && Number.isFinite(to) && from !== to;
  return (
    <Panel code="DTW-SA" title="Sensitivity analysis (one variable at a time)">
      <div className="grid gap-3 sm:grid-cols-4">
        <SelectField<SensitivityVariable>
          label="Variable"
          value={variable}
          onChange={(v) => {
            setVariable(v);
            setRange(defaultRange(v, baseValue(request, v)));
          }}
          options={vars.map((v) => ({ value: v, label: SENSITIVITY_LABEL[v] }))}
        />
        <NumberField label="From" value={range[0]} onChange={(v) => setRange([v, range[1]])} />
        <NumberField label="To" value={range[1]} onChange={(v) => setRange([range[0], v])} />
        <NumberField label="Points (2–25)" value={points} onChange={setPoints} step={1} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={!valid} loading={run.isPending} onClick={() => run.mutate({ request, variable, values: sweepValues(from, to, Number(points) || 9) })}>
          Run sweep
        </Button>
        <span className="text-[11px] text-text-secondary">This state: {SENSITIVITY_LABEL[variable]} = {fmt(baseValue(request, variable), 3)}</span>
        {run.isError && <span className="text-[11.5px] text-error">{errorText(run.error)}</span>}
      </div>
      {s && (
        <div className="mt-3">
          <SelectField label="Output" value={shown} onChange={setOutput} options={s.outputs.map((o) => ({ value: o.id, label: `${o.label}${o.unit ? ` (${o.unit})` : ""}` }))} />
          <Chart option={sensitivityOption(s, shown)} height={260} label="Sensitivity chart" />
          {s.points.some((p) => p.outcome !== "ok") && (
            <ul className="mt-2 text-[11.5px] text-warn" aria-label="Points not computed">
              {s.points
                .filter((p) => p.outcome !== "ok")
                .map((p) => (
                  <li key={p.value}>
                    {String(p.value)}: {p.outcome} — {p.detail}
                  </li>
                ))}
            </ul>
          )}
          <ul className="mt-2 list-disc pl-5 text-[11px] text-text-secondary">
            <li>Model: {s.model}. {s.points.filter((p) => p.outcome === "ok").length} of {s.points.length} points solved; closure checks passed at {s.points.filter((p) => p.checks_passed).length}.</li>
            {s.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

// ---- G1 objectives and constraints (D-DT-11) ------------------------------------------------------------------------

type ConstraintKey = keyof NonNullable<G1StateIn["constraints"]>;
const CONSTRAINT_FIELDS: { key: ConstraintKey; label: string; unit: string; step: number }[] = [
  { key: "min_carbon_conversion", label: "C-G1 · minimum carbon conversion", unit: "fraction", step: 0.01 },
  { key: "max_heat_mj_per_kg", label: "C-G2 · maximum external heat Q", unit: "MJ/kg dry", step: 0.1 },
  { key: "min_heat_mj_per_kg", label: "C-G2 · minimum Q (heat rejection limit)", unit: "MJ/kg dry", step: 0.1 },
  { key: "min_gas_lhv_mj_nm3", label: "C-G3 · minimum dry gas LHV", unit: "MJ/Nm³", step: 0.1 },
];

export function ObjectivesPanel({ request }: { request: FlowsheetIn }) {
  const reason = g1Applicable(request);
  const [draft, setDraft] = useState<Record<ConstraintKey, string>>({ min_carbon_conversion: "", max_heat_mj_per_kg: "", min_heat_mj_per_kg: "", min_gas_lhv_mj_nm3: "" });
  const [applied, setApplied] = useState<Partial<Record<ConstraintKey, number>>>({});
  const q = useQuery({
    queryKey: ["twin-g1", request, applied],
    queryFn: () => api.twinObjectives({ request, constraints: applied }),
    enabled: reason === null,
    retry: false,
  });
  const fieldErrors = q.error instanceof ApiError ? q.error.fieldErrors : {};
  const o = q.data;
  return (
    <Panel code="DTW-G1" title="Optimization objectives and constraints (G1, this state)">
      {reason ? (
        <EmptyState title="G1 does not apply to this state">{reason}</EmptyState>
      ) : (
        <>
          <p className="mb-3 text-[11.5px] text-text-secondary">
            The approved G1 objective pair evaluated for this one state by the M8 evaluator (M4 direct and M3 route A must agree; the M5 audit must close). <strong>No search is run</strong> in this single-state check; run a full M8 NSGA-II Pareto study on{" "}
            <Link to="/scenarios" className="text-accent-2 hover:underline">
              Scenario comparison
            </Link>
            . Constraints have no defaults; enter only the ones you want checked.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {CONSTRAINT_FIELDS.map((c) => (
              <NumberField key={c.key} label={c.label} unit={c.unit} value={draft[c.key]} onChange={(v) => setDraft({ ...draft, [c.key]: v })} error={fieldErrors[c.key]} step={c.step} placeholder="off" />
            ))}
          </div>
          <div className="mt-3">
            <Button
              size="sm"
              variant="secondary"
              loading={q.isFetching}
              onClick={() => setApplied(Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, Number(v)])) as Partial<Record<ConstraintKey, number>>)}
            >
              Check constraints
            </Button>
          </div>
          {q.isError && <p className="mt-2 text-[11.5px] text-error">{errorText(q.error)}</p>}
          {o && (
            <div className="mt-3 flex flex-col gap-2 text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={o.outcome === "ok" ? "ok" : o.outcome === "infeasible" ? "warn" : "error"}>
                  {o.outcome === "ok" ? "Evaluated · feasible" : o.outcome === "infeasible" ? "Evaluated · infeasible" : o.outcome}
                </Badge>
                {!o.within_default_bounds && <Badge tone="warn">Outside the G1 default bounds</Badge>}
                {o.cv !== null && <span className="num text-text-secondary">CV = {fmt(o.cv, 3)}</span>}
              </div>
              {o.detail && <p className="text-[11.5px] text-warn">{o.detail}</p>}
              <dl className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1">
                {o.objectives.map((x) => (
                  <div key={x.id} className="contents">
                    <dt className="text-text-secondary">
                      {x.id} · {x.sense === "max" ? "maximize" : "minimize"} {x.label}
                    </dt>
                    <dd className="num text-right">{x.value === null ? "—" : `${fmt(x.value, 4)} ${x.unit === "1" ? "" : x.unit}`}</dd>
                    <dd>
                      <ProvenanceBadge provenance={x.provenance} />
                    </dd>
                  </div>
                ))}
              </dl>
              {o.constraints.length > 0 && (
                <table className="num w-full text-[11.5px]" aria-label="G1 constraints">
                  <tbody>
                    {o.constraints.map((c) => (
                      <tr key={c.id} className="border-t border-border/60">
                        <td className="py-0.5 pr-2 font-sans text-text-secondary">
                          {c.id} · {c.label} {fmt(c.threshold, 3)}
                        </td>
                        <td className="pr-2 text-right">value {fmt(c.value, 3)}</td>
                        <td className="pr-2 text-right">g {fmt(c.g, 3)}</td>
                        <td className="text-right">
                          <Badge tone={c.satisfied ? "ok" : "warn"}>{c.satisfied ? "Satisfied" : `Violated · ${fmt(c.g / c.scale, 2)} scaled`}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-[11px] text-text-secondary">
                Checks: route A {o.route_checks_passed ? "closed" : o.route_checks_passed === false ? "did not close" : "not reached"} · M5 audit {o.audit_passed ? "closed" : o.audit_passed === false ? "did not close" : "not reached"}
                {o.worst_agreement && ` · largest two-call difference ${o.worst_agreement[1].toExponential(1)} (${o.worst_agreement[0]})`}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {o.labels.map((l) => (
                  <Badge key={l} tone="neutral">
                    {l}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

// ---- Composition on the twin page ---------------------------------------------------------------------------------

export function TwinAnalysis({ saved, whatIf, onWhatIf }: { saved: TwinState; whatIf: TwinWhatIfOut | null; onWhatIf: (w: TwinWhatIfOut | null) => void }) {
  const savedId = isWhatIf(saved) ? null : saved.run_id;
  const shown = whatIf ?? saved;
  const base = saved.request;
  const columns = whatIf ? [{ label: isWhatIf(saved) ? "Base" : "Saved run", state: saved }, { label: "What-if", state: whatIf }] : [{ label: "Saved run", state: saved }];
  return (
    <div className="mt-5 grid gap-5 2xl:grid-cols-2">
      {base ? (
        <WhatIfPanel key={JSON.stringify(base)} base={base} current={whatIf?.request ?? base} onSolved={onWhatIf} onReset={() => onWhatIf(null)} />
      ) : (
        <Panel code="DTW-WI" title="Interactive reactor parameters (what-if)">
          <EmptyState title="No request">This state carries no request to start a what-if from.</EmptyState>
        </Panel>
      )}
      <ConditionsPanel columns={columns} />
      <FlowsPanel state={shown} />
      <ComparePanel key={savedId ?? "what-if"} columns={columns} savedId={savedId} />
      {shown.request && <SensitivityPanel request={shown.request} />}
      {shown.request && <ObjectivesPanel request={shown.request} />}
    </div>
  );
}
