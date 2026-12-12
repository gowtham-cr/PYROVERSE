import { useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { ArrowRight, ExternalLink, FileSpreadsheet, FlaskConical } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type ExperimentalComparisonRowOut, type GasificationValidationOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { Detail } from "../../components/Detail";
import { Badge, ProvenanceBadge } from "../../components/ui/Badge";
import { Segmented } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";

type SpeciesKey = "h2" | "co" | "co2" | "ch4" | "yield";

const SPECIES_OPTIONS: { value: SpeciesKey; label: string; unit: string; axisName: string }[] = [
  { value: "h2", label: "H₂", unit: "mol% dry, N₂-free", axisName: "H₂ (mol% dry, N₂-free)" },
  { value: "co", label: "CO", unit: "mol% dry, N₂-free", axisName: "CO (mol% dry, N₂-free)" },
  { value: "co2", label: "CO₂", unit: "mol% dry, N₂-free", axisName: "CO₂ (mol% dry, N₂-free)" },
  { value: "ch4", label: "CH₄", unit: "mol% dry, N₂-free", axisName: "CH₄ (mol% dry, N₂-free)" },
  { value: "yield", label: "Gas yield", unit: "Nm³/kg", axisName: "Dry gas yield (Nm³/kg)" },
];

function pairFor(r: ExperimentalComparisonRowOut, key: SpeciesKey): [number, number] {
  switch (key) {
    case "h2":
      return [r.exp_h2_pct, r.sim_h2_pct];
    case "co":
      return [r.exp_co_pct, r.sim_co_pct];
    case "co2":
      return [r.exp_co2_pct, r.sim_co2_pct];
    case "ch4":
      return [r.exp_ch4_pct, r.sim_ch4_pct];
    case "yield":
      return [r.exp_gas_yield, r.sim_gas_yield];
  }
}

function parityOption(rows: ExperimentalComparisonRowOut[], key: SpeciesKey): EChartsCoreOption {
  const meta = SPECIES_OPTIONS.find((s) => s.value === key) ?? SPECIES_OPTIONS[0]!;
  const pts = rows.map((r) => {
    const [exp, sim] = pairFor(r, key);
    return [exp, sim, r.biomass, r.temperature_c, r.equivalence_ratio, r.steam_to_biomass];
  });
  const vals = pts.flatMap((p) => [Number(p[0]), Number(p[1])]);
  const lo = Math.max(0, Math.floor(Math.min(...vals, 0)));
  const hi = Math.ceil(Math.max(...vals, 1) * 1.05);

  return {
    tooltip: {
      trigger: "item",
      formatter: (p: { data: [number, number, string, number, number, number] }) => {
        const [exp, sim, bio, t, er, sbr] = p.data;
        const diff = sim - exp;
        const sign = diff >= 0 ? "+" : "";
        return [
          `<b>${bio}</b> (T=${t.toFixed(0)} °C, ER=${er.toFixed(2)}, SBR=${sbr.toFixed(2)})`,
          `Measured (Exp): ${exp.toFixed(2)} ${meta.unit}`,
          `Simulated (M4 0-D): ${sim.toFixed(2)} ${meta.unit}`,
          `Residual (Sim − Exp): ${sign}${diff.toFixed(2)}`,
        ].join("<br/>");
      },
    },
    legend: {
      top: 0,
      right: 8,
      textStyle: { color: CHART_CHROME.text, fontSize: 10.5 },
      data: ["Experimental vs. M4 0-D equilibrium", "1:1 parity"],
    },
    grid: { left: 64, right: 20, top: 30, bottom: 46 },
    xAxis: {
      type: "value",
      name: `Measured ${meta.axisName}`,
      nameLocation: "middle",
      nameGap: 28,
      min: lo,
      max: hi,
    },
    yAxis: {
      type: "value",
      name: `Simulated ${meta.axisName}`,
      nameLocation: "middle",
      nameGap: 44,
      min: lo,
      max: hi,
    },
    series: [
      {
        name: "Experimental vs. M4 0-D equilibrium",
        type: "scatter",
        symbolSize: 8,
        data: pts,
        itemStyle: { color: "#22d3ee", opacity: 0.9 },
      },
      {
        name: "1:1 parity",
        type: "line",
        data: [
          [lo, lo],
          [hi, hi],
        ],
        showSymbol: false,
        silent: true,
        lineStyle: { type: "dashed", width: 1.2, color: CHART_CHROME.muted },
        tooltip: { show: false },
      },
    ],
  };
}

function BenchmarkBody({ data }: { data: GasificationValidationOut }) {
  const [species, setSpecies] = useState<SpeciesKey>("h2");
  const [biomassFilter, setBiomassFilter] = useState<string>("all");

  const biomassNames = useMemo(
    () => Array.from(new Set(data.rows.map((r) => r.biomass))).sort((a, b) => a.localeCompare(b)),
    [data.rows],
  );

  const filteredRows = useMemo(
    () => (biomassFilter === "all" ? data.rows : data.rows.filter((r) => r.biomass === biomassFilter)),
    [data.rows, biomassFilter],
  );

  const chartOption = useMemo(() => parityOption(filteredRows, species), [filteredRows, species]);

  return (
    <div className="flex flex-col gap-5" data-testid="gasification-validation">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-4">
        <Readout label="Experimental runs" value={data.n_runs} sub={`${data.n_feedstocks} biomass feedstocks`} />
        <Readout label="Verified solver" value={data.model_id} sub={`v${data.model_version}`} tone="cyan" />
        <Readout
          label="Source DOI"
          value={
            <a
              href={`https://doi.org/${data.doi}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[14px] text-accent hover:text-accent-2"
            >
              {data.doi} <ExternalLink className="size-3.5" aria-hidden />
            </a>
          }
          sub={data.license}
        />
        <Readout
          label="Dataset SHA-256"
          value={<span className="num text-[13px]">{data.file_sha256.slice(0, 14)}…</span>}
          sub="Immutable checksum"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Panel
          code="RES-P"
          title="Experimental vs. simulated parity plot"
          actions={
            <div className="flex items-center gap-2">
              <ProvenanceBadge provenance="experimental" />
              <span className="text-[11px] text-text-secondary">vs.</span>
              <ProvenanceBadge provenance="engineering_calculation" />
            </div>
          }
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Species"
              value={species}
              onChange={(v) => setSpecies(v as SpeciesKey)}
              options={SPECIES_OPTIONS.map((s) => ({ value: s.value, label: s.label }))}
            />
            <label className="flex items-center gap-2 text-[11.5px] text-text-secondary">
              Feedstock
              <select
                aria-label="Filter by feedstock"
                value={biomassFilter}
                onChange={(e) => setBiomassFilter(e.target.value)}
                className="rounded border border-border-strong bg-inset px-2 py-1 text-[12px] text-text-primary focus:border-accent focus:outline-none"
              >
                <option value="all">All feedstocks ({data.n_runs})</option>
                {biomassNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Chart option={chartOption} height={310} label="Experimental versus simulated gasification parity plot" />
          <p className="mt-2 text-[11px] text-text-secondary">
            Points on the dashed 1:1 line indicate exact agreement between measured laboratory gasifier data and M4 0-D
            Gibbs equilibrium.
          </p>
        </Panel>

        <Panel code="RES-M" title="Model performance metrics (all 30 runs)">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border">
                  <th className="px-2.5 py-2 text-left font-normal">Species / output</th>
                  <th className="px-2.5 py-2 text-right font-normal">N</th>
                  <th className="px-2.5 py-2 text-right font-normal">MAE</th>
                  <th className="px-2.5 py-2 text-right font-normal">RMSE</th>
                  <th className="px-2.5 py-2 text-right font-normal">Mean bias</th>
                </tr>
              </thead>
              <tbody>
                {data.metrics.map((m) => (
                  <tr key={m.species} className="border-b border-border last:border-0">
                    <td className="px-2.5 py-2">
                      <div className="text-text-primary">{m.species}</div>
                      <div className="text-[10.5px] text-text-secondary">{m.unit}</div>
                    </td>
                    <td className="num px-2.5 py-2 text-right text-text-secondary">{m.n}</td>
                    <td className="num px-2.5 py-2 text-right">{fmt(m.mae, 3)}</td>
                    <td className="num px-2.5 py-2 text-right">{fmt(m.rmse, 3)}</td>
                    <td
                      className={`num px-2.5 py-2 text-right ${
                        Math.abs(m.mean_bias) > 2 ? "text-warn" : "text-text-secondary"
                      }`}
                    >
                      {m.mean_bias >= 0 ? `+${fmt(m.mean_bias, 3)}` : fmt(m.mean_bias, 3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 rounded-md border border-warn/35 bg-warn/5 p-3">
            <div className="mb-1.5 text-[11.5px] font-medium text-warn">Scientific interpretation &amp; limitations</div>
            <ul className="list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-text-secondary">
              {data.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>

      <Panel
        code="RES-T"
        title={`Experimental vs. simulated runs (${filteredRows.length} of ${data.n_runs})`}
        actions={
          <div className="flex items-center gap-2 text-[11px] text-text-secondary">
            <span>Exp = measured</span>
            <span>·</span>
            <span>Sim = M4 Gibbs 0-D</span>
          </div>
        }
      >
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-[11.5px]">
            <thead className="sticky top-0 bg-surface">
              <tr className="label border-b border-border">
                <th className="px-2 py-2 text-left font-normal">#</th>
                <th className="px-2 py-2 text-left font-normal">Biomass</th>
                <th className="px-2 py-2 text-right font-normal">T (°C)</th>
                <th className="px-2 py-2 text-right font-normal">ER</th>
                <th className="px-2 py-2 text-right font-normal">SBR</th>
                <th className="px-2 py-2 text-right font-normal">H₂ Exp / Sim</th>
                <th className="px-2 py-2 text-right font-normal">CO Exp / Sim</th>
                <th className="px-2 py-2 text-right font-normal">CO₂ Exp / Sim</th>
                <th className="px-2 py-2 text-right font-normal">CH₄ Exp / Sim</th>
                <th className="px-2 py-2 text-right font-normal">Yield Exp / Sim</th>
                <th className="px-2 py-2 text-right font-normal">Mass res.</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => (
                <tr key={r.row_index} className="border-b border-border/60 last:border-0 hover:bg-raised/40">
                  <td className="num px-2 py-1.5 text-text-secondary">{r.row_index}</td>
                  <td className="px-2 py-1.5 font-medium text-text-primary">{r.biomass}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(r.temperature_c, 0)}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(r.equivalence_ratio, 2)}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(r.steam_to_biomass, 2)}</td>
                  <td className="num px-2 py-1.5 text-right">
                    <span className="text-warn">{fmt(r.exp_h2_pct, 1)}</span> /{" "}
                    <span className="text-accent-2">{fmt(r.sim_h2_pct, 1)}</span>
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    <span className="text-warn">{fmt(r.exp_co_pct, 1)}</span> /{" "}
                    <span className="text-accent-2">{fmt(r.sim_co_pct, 1)}</span>
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    <span className="text-warn">{fmt(r.exp_co2_pct, 1)}</span> /{" "}
                    <span className="text-accent-2">{fmt(r.sim_co2_pct, 1)}</span>
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    <span className="text-warn">{fmt(r.exp_ch4_pct, 1)}</span> /{" "}
                    <span className="text-accent-2">{fmt(r.sim_ch4_pct, 2)}</span>
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    <span className="text-warn">{fmt(r.exp_gas_yield, 2)}</span> /{" "}
                    <span className="text-accent-2">{fmt(r.sim_gas_yield, 2)}</span>
                  </td>
                  <td className="num px-2 py-1.5 text-right text-ok">{r.mass_residual.toExponential(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function ResearchPage() {
  const validation = useQuery({
    queryKey: ["validation-gasification"],
    queryFn: api.gasificationValidation,
    retry: false,
  });
  const refs = useQuery({ queryKey: ["references"], queryFn: api.references, retry: false });
  const datasets = useQuery({ queryKey: ["ml-datasets"], queryFn: api.mlDatasets, retry: false });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        code="RES-01"
        title="Research validation & dataset provenance"
        description="Experimental versus simulated gasification parity benchmark, model error metrics, dataset checksums, and peer-reviewed DOI citations."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/workflow"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[12px] text-text-secondary hover:border-accent hover:text-text-primary"
            >
              <FileSpreadsheet className="size-3.5 text-accent" aria-hidden />
              Batch dataset upload
            </Link>
            <Link
              to="/ai"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[12px] text-text-secondary hover:border-accent-2 hover:text-text-primary"
            >
              <FlaskConical className="size-3.5 text-accent-2" aria-hidden />
              ML HHV benchmarks
            </Link>
            <Link
              to="/scenarios"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[12px] text-text-secondary hover:border-accent hover:text-text-primary"
            >
              Optimization <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        }
      />

      <Detail tag="explanation">
        <div className="panel border-accent-2/40 bg-accent-2/5 px-4 py-3 text-[12.5px] leading-relaxed text-text-secondary">
          <strong className="text-text-primary">Why compare equilibrium against experiment?</strong> Thermodynamic
          equilibrium predicts the theoretical gas composition at infinite residence time. Comparing it with laboratory
          measurements shows where kinetic limits (such as incomplete methane reforming or tar formation) cause real
          gasifiers to deviate from ideal equilibrium.
        </div>
      </Detail>

      {validation.isLoading ? (
        <Panel code="RES-V" title="Gasification validation benchmark">
          <EmptyState title="Running 30 experimental benchmark cases…">
            Evaluating Gil et al. (2022) air–steam gasification runs against verified M4 Gibbs equilibrium.
          </EmptyState>
        </Panel>
      ) : validation.isError ? (
        <Panel code="RES-V" title="Gasification validation benchmark">
          <EmptyState title="Validation benchmark unavailable">
            {validation.error instanceof Error ? validation.error.message : "Could not load validation dataset."}
          </EmptyState>
        </Panel>
      ) : validation.data ? (
        <BenchmarkBody data={validation.data} />
      ) : null}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          code="RES-D"
          title="Open datasets & provenance"
          actions={
            <Badge tone="neutral">
              {(datasets.data?.datasets.length ?? 0) + (validation.data ? 1 : 0)} registered
            </Badge>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border">
                  <th className="px-2.5 py-2 text-left font-normal">Dataset</th>
                  <th className="px-2.5 py-2 text-left font-normal">License</th>
                  <th className="px-2.5 py-2 text-left font-normal">Use in PYROVERSE</th>
                </tr>
              </thead>
              <tbody>
                {validation.data && (
                  <tr className="border-b border-border align-top">
                    <td className="px-2.5 py-2">
                      <div className="font-medium text-text-primary">{validation.data.title}</div>
                      <div className="mt-0.5 text-[11px] text-text-secondary">{validation.data.citation}</div>
                      <div className="num mt-0.5 text-[10.5px] text-text-secondary">
                        SHA-256: {validation.data.file_sha256.slice(0, 24)}…
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-text-secondary">{validation.data.license}</td>
                    <td className="px-2.5 py-2">
                      <Badge tone="ok">validation</Badge>
                      <p className="mt-1 text-[11px] text-text-secondary">
                        {validation.data.n_runs} measured gasification runs compared against M4 equilibrium.
                      </p>
                    </td>
                  </tr>
                )}
                {(datasets.data?.datasets ?? []).map((d) => (
                  <tr key={d.id} className="border-b border-border align-top last:border-0">
                    <td className="px-2.5 py-2">
                      <a href={d.url} target="_blank" rel="noreferrer" className="font-medium hover:text-accent-2">
                        {d.title}
                      </a>
                      <div className="mt-0.5 text-[11px] text-text-secondary">
                        {[d.authors, d.year, d.doi && `doi:${d.doi}`].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-text-secondary">{d.licence}</td>
                    <td className="px-2.5 py-2">
                      <Badge tone={d.status === "used" ? "accent" : "neutral"}>{d.status}</Badge>
                      <p className="mt-1 text-[11px] text-text-secondary">{d.use}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          code="RES-R"
          title="Peer-reviewed references & DOI registry"
          actions={<Badge tone="neutral">{refs.data?.length ?? 0} citations</Badge>}
        >
          {refs.isLoading ? (
            <EmptyState title="Loading references…" />
          ) : (refs.data?.length ?? 0) === 0 ? (
            <EmptyState title="No references loaded" />
          ) : (
            <ul className="divide-y divide-border text-[12px]">
              {refs.data!.map((ref) => (
                <li key={ref.key} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="num font-medium text-accent">{ref.key}</span>
                    {ref.doi && (
                      <a
                        href={ref.url ?? `https://doi.org/${ref.doi}`}
                        target="_blank"
                        rel="noreferrer"
                        className="num inline-flex items-center gap-1 text-[11px] text-accent-2 hover:underline"
                      >
                        doi:{ref.doi} <ExternalLink className="size-3" aria-hidden />
                      </a>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-text-primary">{ref.citation}</div>
                  {ref.notes && <div className="mt-0.5 text-[11px] text-text-secondary">{ref.notes}</div>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
