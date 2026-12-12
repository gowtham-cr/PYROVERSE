import type { EChartsCoreOption } from "echarts/core";
import type { FlowsheetOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { EngineeringResultHeader } from "../../components/EngineeringResultHeader";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";

type Sankey = FlowsheetOut["sankey_mass"];

export function sankeyOption(s: Sankey, unit: string): EChartsCoreOption {
  return {
    tooltip: { trigger: "item", valueFormatter: (v: unknown) => (typeof v === "number" ? `${v.toFixed(2)} ${unit}` : String(v)) },
    series: [
      {
        type: "sankey",
        left: 8,
        right: 130,
        top: 10,
        bottom: 10,
        nodeGap: 14,
        emphasis: { focus: "adjacency" },
        lineStyle: { color: "gradient", opacity: 0.45 },
        label: { color: CHART_CHROME.strong, fontSize: 11, width: 110, overflow: "break" },
        data: s.nodes.map((name) => ({ name })),
        links: s.links.map((l) => ({ source: l.source, target: l.target, value: l.value })),
      },
    ],
  };
}

const sci = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toExponential(1));

/** Results of one flowsheet solution (used by the Process page and the run report). */
export function FlowsheetResults({ r }: { r: FlowsheetOut }) {
  const gasifier = r.units.find((u) => u.id === "R-301");
  const massTol = r.tolerances.mass_relative ?? 1e-4;
  const energyTol = r.tolerances.energy_relative_to_feed ?? 1e-3;
  return (
    <div className="flex flex-col gap-5" data-testid="flowsheet-results">
      <EngineeringResultHeader
        modelName={`Integrated process flowsheet (Route ${r.route})`}
        modelId={r.model_id}
        modelVersion={r.model_version}
        massClosure={{
          status: r.mass_residual <= massTol ? "pass" : "fail",
          detail: `rel. ${sci(r.mass_residual)}`,
        }}
        energyClosure={{
          status:
            r.energy_residual === null
              ? "na"
              : r.energy_residual <= energyTol
                ? "pass"
                : "fail",
          detail: r.energy_residual === null ? "missing stream HHV" : `rel. ${sci(r.energy_residual)}`,
        }}
        warningCount={r.warnings.length}
        equations={[
          "Σ ṁ_in = Σ ṁ_out   (per unit and overall flowsheet)",
          "Σ (ṁ_in · h_in) + Q_unit = Σ (ṁ_out · h_out)   (chemical HHV + sensible enthalpy)",
          "Element conservation: C, H, O, N, S, ash verified across M1/M2/M4 unit boundaries",
        ]}
        assumptions={r.assumptions}
        limitations={[
          "Template Routes A–D connect verified M1, M2, and M4 blocks with ideal phase separation.",
          "Condenser, reformer, combustor, and heat-exchanger pinch recovery are not modelled yet.",
        ]}
        provenanceTypes={["user_input", "engineering_calculation", "estimated_correlation"]}
      />
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Route" value={<span className="text-[15px]">{r.route}</span>} sub={r.description} />
        <Readout label="Mass in" value={fmt(r.mass_in_kg_h, 2)} unit="kg/h" />
        <Readout label="Mass residual" value={sci(r.mass_residual)} unit="relative" />
        <Readout label="Energy residual" value={sci(r.energy_residual)} unit="relative" sub={r.energy_residual === null ? "energy incomplete" : undefined} />
        <Readout label="Net heat to units" value={r.heat_total_kw === null ? "—" : fmt(r.heat_total_kw, 2)} unit="kW" tone="cyan" />
        <Readout
          label="Closure checks"
          value={<Badge tone={r.checks_passed ? "ok" : "error"}>{r.checks_passed ? "Pass" : "Fail"}</Badge>}
          sub={`mass ≤ ${r.tolerances.mass_relative}, energy ≤ ${r.tolerances.energy_relative_to_feed}`}
        />
      </div>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="PRC-SM" title="Mass Sankey (kg/h)">
          <Chart option={sankeyOption(r.sankey_mass, "kg/h")} height={300} label="Mass Sankey diagram" />
        </Panel>
        <Panel code="PRC-SE" title="Energy Sankey (kW, chemical + sensible)">
          {r.sankey_energy ? (
            <Chart option={sankeyOption(r.sankey_energy, "kW")} height={300} label="Energy Sankey diagram" />
          ) : (
            <EmptyState title="Energy balance incomplete">Needs: {r.energy_missing.join("; ")}. Nothing is estimated to fill the gaps.</EmptyState>
          )}
        </Panel>
      </div>

      <Panel code="PRC-ST" title="Stream table">
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Stream", "From → to", "Type", "T (°C)", "Mass (kg/h)", "Energy (kW)", "Main components (kg/h)"].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.streams.map((s) => (
                <tr key={s.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-3 py-2">
                    <span className="num text-accent">{s.id}</span> <span className="text-text-secondary">{s.name}</span>
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {s.source} → {s.target}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">{s.kind}</td>
                  <td className="num px-3 py-2">{fmt(s.temperature_c, 1)}</td>
                  <td className="num px-3 py-2">{fmt(s.mass_kg_h, 3)}</td>
                  <td className="num px-3 py-2">{s.energy_kw === null ? <span className="text-warn">{s.energy_note ?? "unknown"}</span> : fmt(s.energy_kw, 2)}</td>
                  <td className="px-3 py-2 text-text-secondary">
                    {Object.entries(s.components_kg_h)
                      .filter(([, v]) => v > 1e-9)
                      .sort(([, a], [, b]) => b - a)
                      .slice(0, 4)
                      .map(([k, v]) => `${k} ${fmt(v, 2)}`)
                      .join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel code="PRC-U" title="Unit balances">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Unit", "Heat (kW)", "Mass", "Elements", "Energy"].map((h) => (
                  <th key={h} className="px-2 py-2 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.units.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-2 py-2">
                    <span className="num text-accent">{u.id}</span> <span className="text-text-secondary">{u.name}</span>
                  </td>
                  <td className="num px-2 py-2">{u.heat_kw === null ? "—" : fmt(u.heat_kw, 2)}</td>
                  <td className="num px-2 py-2">{sci(u.mass_residual)}</td>
                  <td className="num px-2 py-2" title={u.element_note ?? undefined}>
                    {u.element_residual === null ? <span className="text-text-secondary">n/a</span> : sci(u.element_residual)}
                  </td>
                  <td className="num px-2 py-2" title={u.energy_note ?? undefined}>
                    {u.energy_residual === null ? <span className="text-text-secondary">n/a</span> : sci(u.energy_residual)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-secondary">
            Relative residuals. n/a: not checkable with the available data (hover for the reason). Heat: positive is supplied to the unit.
          </p>
          {gasifier && (
            <p className="mt-2 text-[12px] text-text-secondary">
              Gasifier: H₂ {fmt(100 * Number(gasifier.summary.h2_dry), 1)} %, CO {fmt(100 * Number(gasifier.summary.co_dry), 1)} % (dry), gas LHV{" "}
              {fmt(Number(gasifier.summary.gas_lhv_mj_nm3), 2)} MJ/Nm³, carbon conversion {fmt(100 * Number(gasifier.summary.carbon_conversion), 1)} %.
            </p>
          )}
        </Panel>
        <Panel code="PRC-Q" title="Warnings and assumptions">
          {r.warnings.length === 0 ? (
            <EmptyState title="No warnings">All checks passed with complete data.</EmptyState>
          ) : (
            <ul className="flex flex-col gap-1.5 text-[12px]">
              {r.warnings.map((w) => (
                <li key={w} className="flex gap-2 text-warn">
                  <span aria-hidden>▲</span>
                  {w}
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-3 list-disc pl-5 text-[11.5px] text-text-secondary">
            {r.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
