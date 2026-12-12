import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type RunOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { SERIES_COLORS } from "../../charts/echarts";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { asCharacterization } from "../biomass/model";
import { formatTime, shortId } from "../history/RunTable";
import { OptimizationSection } from "./OptimizationSection";

const MAX = 4;

interface Metric {
  label: string;
  unit: string;
  digits: number;
  get: (r: RunOut) => number | undefined;
}

const c = asCharacterization;
const METRICS: Metric[] = [
  { label: "Moisture", unit: "wt% ar", digits: 2, get: (r) => c(r).proximate.ar?.moisture?.value },
  { label: "Volatile matter", unit: "wt% db", digits: 2, get: (r) => c(r).proximate.db?.volatile_matter?.value },
  { label: "Fixed carbon", unit: "wt% db", digits: 2, get: (r) => c(r).proximate.db?.fixed_carbon?.value },
  { label: "Ash", unit: "wt% db", digits: 2, get: (r) => c(r).proximate.db?.ash?.value },
  { label: "Volatile matter", unit: "wt% daf", digits: 2, get: (r) => c(r).proximate.daf?.volatile_matter?.value },
  { label: "Carbon", unit: "wt% daf", digits: 2, get: (r) => c(r).ultimate.daf?.carbon?.value },
  { label: "Hydrogen", unit: "wt% daf", digits: 2, get: (r) => c(r).ultimate.daf?.hydrogen?.value },
  { label: "Oxygen", unit: "wt% daf", digits: 2, get: (r) => c(r).ultimate.daf?.oxygen?.value },
  { label: "H/C", unit: "mol/mol", digits: 3, get: (r) => c(r).atomic_ratios["H/C"]?.value },
  { label: "O/C", unit: "mol/mol", digits: 3, get: (r) => c(r).atomic_ratios["O/C"]?.value },
];

const INPUT_KEYS: [string, string][] = [
  ["feedstock_type", "Feedstock type"],
  ["proximate_basis", "Proximate basis"],
  ["moisture_ar", "Moisture (wt% ar)"],
  ["volatile_matter", "Volatile matter"],
  ["fixed_carbon", "Fixed carbon"],
  ["ash", "Ash"],
  ["ultimate_basis", "Ultimate basis"],
  ["carbon", "C"],
  ["hydrogen", "H"],
  ["oxygen", "O"],
  ["data_source", "Data source"],
];

function show(v: unknown) {
  return v === null || v === undefined || v === "" ? "—" : String(v);
}

export function ScenariosPage() {
  const runs = useQuery({ queryKey: ["runsFull", "biomass_characterization", "all"], queryFn: () => api.allRunsFull("biomass_characterization"), retry: false });
  const [params, setParams] = useSearchParams();
  const ids = (params.get("runs") ?? "").split(",").filter(Boolean);
  const byId = useMemo(() => new Map((runs.data ?? []).map((r) => [r.id, r])), [runs.data]);
  const selected = ids.map((id) => byId.get(id)).filter((r): r is RunOut => !!r);

  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(0, MAX);
    setParams(next.length ? { runs: next.join(",") } : {});
  };

  const chartOption =
    selected.length >= 2
      ? {
          tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
          legend: { top: 0, right: 0 },
          grid: { left: 48, right: 16, top: 34, bottom: 30 },
          xAxis: { type: "category", data: ["VM (db)", "FC (db)", "Ash (db)", "C (daf)", "O (daf)"] },
          yAxis: { type: "value", name: "wt%" },
          series: selected.map((r, i) => ({
            name: `${shortId(r.id)} ${r.name}`,
            type: "bar",
            barMaxWidth: 18,
            itemStyle: { color: SERIES_COLORS[i] },
            data: [METRICS[1]!, METRICS[2]!, METRICS[3]!, METRICS[5]!, METRICS[7]!].map((m) => m.get(r) ?? null),
          })),
        }
      : null;

  return (
    <div>
      <PageHeader
        code="SCN-08"
        title="Scenario comparison"
        description="Compare recorded biomass runs side by side, or run multi-objective NSGA-II gasification optimization (M8) with independent two-call verification."
        status={<ModuleStatusBadge status="live" milestone="M8" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[340px_1fr]">
        <Panel code="SCN-SEL" title={`Select runs (${selected.length}/${MAX})`} bodyClassName="p-0">
          {runs.isError && <div className="p-4 text-[12px] text-error">Runs unavailable.</div>}
          {runs.data?.length === 0 && (
            <div className="p-4">
              <EmptyState title="No runs">
                <Link to="/biomass" className="text-accent-2 hover:underline">
                  Save biomass runs
                </Link>{" "}
                to compare them.
              </EmptyState>
            </div>
          )}
          <ul>
            {(runs.data ?? []).map((r) => {
              const idx = ids.indexOf(r.id);
              const disabled = idx < 0 && ids.length >= MAX;
              return (
                <li key={r.id} className="border-b border-border last:border-0">
                  <label className={`flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-raised/40 ${disabled ? "opacity-40" : ""}`}>
                    <input type="checkbox" checked={idx >= 0} disabled={disabled} onChange={() => toggle(r.id)} className="accent-[var(--color-accent)]" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[12.5px]">{r.name}</span>
                      <span className="num text-[10.5px] text-text-secondary">
                        {shortId(r.id)} · {formatTime(r.created_at)}
                      </span>
                    </span>
                    {idx === 0 && <Badge tone="cyan">Base</Badge>}
                    {idx > 0 && <span className="size-2.5" style={{ background: SERIES_COLORS[idx] }} aria-hidden />}
                  </label>
                </li>
              );
            })}
          </ul>
        </Panel>

        <div className="flex flex-col gap-5">
          {selected.length < 2 ? (
            <Panel code="SCN-R" title="Comparison">
              <EmptyState title="Select at least two runs">The first selected run is the baseline for differences.</EmptyState>
            </Panel>
          ) : (
            <>
              <Panel code="SCN-R1" title="Results" bodyClassName="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="label border-b border-border">
                        <th className="px-4 py-2 text-left font-normal">Quantity</th>
                        {selected.map((r, i) => (
                          <th key={r.id} className="px-4 py-2 text-right font-normal">
                            <span className="mr-1.5 inline-block size-2" style={{ background: SERIES_COLORS[i] }} />
                            {shortId(r.id)} {i === 0 ? "(base)" : "· Δ"}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {METRICS.map((m) => {
                        const base = m.get(selected[0]!);
                        return (
                          <tr key={m.label + m.unit} className="border-b border-border last:border-0">
                            <td className="px-4 py-2 text-text-secondary">
                              {m.label} <span className="num text-[10.5px] text-text-secondary/60">{m.unit}</span>
                            </td>
                            {selected.map((r, i) => {
                              const v = m.get(r);
                              const d = i > 0 && v !== undefined && base !== undefined ? v - base : undefined;
                              return (
                                <td key={r.id} className="num px-4 py-2 text-right">
                                  {fmt(v, m.digits)}
                                  {d !== undefined && (
                                    <span className={`ml-2 text-[11px] ${Math.abs(d) < 1e-9 ? "text-text-secondary" : d > 0 ? "text-accent" : "text-warn"}`}>
                                      {d > 0 ? "+" : ""}
                                      {d.toFixed(m.digits)}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <div className="grid gap-5 2xl:grid-cols-2">
                <Panel code="SCN-G1" title="Composition comparison">
                  {chartOption && <Chart option={chartOption} height={280} label="Composition comparison of selected runs" />}
                </Panel>
                <Panel code="SCN-R2" title="Input differences" bodyClassName="p-0">
                  <table className="w-full text-[12px]">
                    <tbody>
                      {INPUT_KEYS.map(([k, lbl]) => {
                        const base = show(selected[0]!.inputs[k]);
                        return (
                          <tr key={k} className="border-b border-border last:border-0">
                            <td className="px-4 py-1.5 text-text-secondary">{lbl}</td>
                            {selected.map((r, i) => {
                              const v = show(r.inputs[k]);
                              const diff = i > 0 && v !== base;
                              return (
                                <td key={r.id} className={`num max-w-[140px] truncate px-4 py-1.5 text-right ${diff ? "text-accent-2" : ""}`} title={v}>
                                  {v}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="border-t border-border px-4 py-2 text-[11px] text-text-secondary">
                    Inputs that differ from the baseline are highlighted in cyan.
                  </p>
                </Panel>
              </div>
            </>
          )}
        </div>
      </div>
      <OptimizationSection biomassRuns={runs.data ?? []} />
    </div>
  );
}
