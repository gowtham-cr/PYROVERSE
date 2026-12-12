import type { PyrolysisOut, QuantityOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { EngineeringResultHeader } from "../../components/EngineeringResultHeader";
import { ProvenanceBadge } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { yieldsOverTimeOption } from "./charts";
import { PRODUCT_LABEL } from "./model";

const FLOW_ORDER = ["gas", "tar", "char", "unconverted", "ash", "water_vapour"];

function QCell({ q, digits = 3 }: { q?: QuantityOut | null; digits?: number }) {
  if (!q) return <td className="num px-3 py-2 text-right text-text-secondary/60">—</td>;
  return (
    <td className="px-3 py-2 text-right">
      <span className="inline-flex items-center justify-end gap-2">
        <span className="num">{fmt(q.value, digits)}</span>
        <ProvenanceBadge provenance={q.provenance} />
      </span>
    </td>
  );
}

/** Results of one pyrolyzer simulation (used by the workspace and the run report). */
export function PyrolysisResults({ r }: { r: PyrolysisOut }) {
  const y = r.yields_daf;
  const e = r.energy;
  const conversion = 1 - (y.wood?.value ?? 0);
  const energyRows: { label: string; q: QuantityOut | null | undefined; unit: string }[] = [
    { label: "Drying (moisture to vapour at T)", q: e.drying_kw, unit: "kW" },
    { label: "Reaction heat at 25 °C (Hess)", q: e.reaction_25c_kw, unit: "kW" },
    { label: "Sensible heat of products to T", q: e.sensible_kw, unit: "kW" },
    { label: "Total heat to supply", q: e.total_kw, unit: "kW" },
  ];
  return (
    <div className="flex flex-col gap-5" data-testid="pyrolysis-results">
      <EngineeringResultHeader
        modelName="Primary wood pyrolysis kinetics (Thurner, Mann & Beck 1980)"
        modelId={r.model_id}
        modelVersion={r.model_version}
        massClosure={{
          status: Math.abs(r.mass_balance_residual_kg_h) <= 1e-6 ? "pass" : "warn",
          detail: `residual ${r.mass_balance_residual_kg_h.toExponential(1)} kg/h`,
        }}
        energyClosure={{
          status: e.total_kw ? "pass" : "na",
          detail: e.total_kw ? `Q = ${fmt(e.total_kw.value, 2)} kW` : "needs product HHV/composition",
        }}
        warningCount={r.warnings.length}
        equations={[
          "dW/dt = -(k₁ + k₂ + k₃) · W,  kᵢ(T) = Aᵢ · exp(-Eᵢ / (R·T))",
          "dYᵢ/dt = kᵢ(T) · W   for i ∈ {gas, tar, char}",
          "Q_total = Q_drying + ΔH_rxn(25 °C, Hess) + Q_sensible(25 °C → T_f)",
        ]}
        assumptions={r.assumptions}
        limitations={[
          `Kinetics fitted over ${r.kinetics.fitted_range_c[0]}–${r.kinetics.fitted_range_c[1]} °C; secondary tar cracking is not modelled.`,
          `Refused above ${r.kinetics.kinetic_control_below_c} °C where heat/mass transfer limits apply.`,
        ]}
        provenanceTypes={["user_input", "engineering_calculation", "experimental"]}
      />
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Conversion" value={fmt(100 * conversion, 1)} unit="%" />
        <Readout label="Gas" value={fmt(y.gas?.value, 3)} unit="kg/kg daf" />
        <Readout label="Tar" value={fmt(y.tar?.value, 3)} unit="kg/kg daf" />
        <Readout label="Char" value={fmt(y.char?.value, 3)} unit="kg/kg daf" />
        <Readout label="Heat demand" value={e.total_kw ? fmt(e.total_kw.value, 2) : "—"} unit="kW" sub={e.total_kw ? undefined : "needs product data"} tone="cyan" />
        <Readout label="Outside fitted range" value={fmt(100 * r.conversion_outside_fitted, 1)} unit="% of conversion" />
      </div>

      <Panel code="PYR-G" title="Yields and temperature over time">
        <Chart option={yieldsOverTimeOption(r)} height={280} label="Yields and temperature over time" />
      </Panel>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="PYR-M" title="Mass balance">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="label border-b border-border">
                <th className="px-3 py-2 text-left font-normal">Stream out</th>
                <th className="px-3 py-2 text-right font-normal">kg/h</th>
              </tr>
            </thead>
            <tbody>
              {FLOW_ORDER.filter((k) => r.flows_kg_h[k]).map((k) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 text-text-secondary">{PRODUCT_LABEL[k]}</td>
                  <QCell q={r.flows_kg_h[k]} />
                </tr>
              ))}
              <tr className="label">
                <td className="px-3 py-2">Residual (in − out)</td>
                <td className="num px-3 py-2 text-right">{r.mass_balance_residual_kg_h.toExponential(1)}</td>
              </tr>
            </tbody>
          </table>
        </Panel>

        <Panel code="PYR-E" title="Energy balance (reference 25 °C)">
          <table className="w-full text-[12.5px]">
            <tbody>
              {energyRows.map((row) => (
                <tr key={row.label} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 text-text-secondary">
                    {row.label} <span className="text-[10.5px] text-text-secondary/60">{row.unit}</span>
                  </td>
                  <QCell q={row.q} digits={2} />
                </tr>
              ))}
              <tr className="border-b border-border last:border-0">
                <td className="px-3 py-2 text-text-secondary">
                  Reaction heat per kg converted <span className="text-[10.5px] text-text-secondary/60">MJ/kg</span>
                </td>
                <QCell q={e.reaction_25c_mj_per_kg_converted} />
              </tr>
              <tr>
                <td className="px-3 py-2 text-text-secondary">
                  Gas HHV (from composition) <span className="text-[10.5px] text-text-secondary/60">MJ/kg</span>
                </td>
                <QCell q={e.gas_hhv_mj_kg} />
              </tr>
            </tbody>
          </table>
          {e.missing.length > 0 ? (
            <p className="mt-3 text-[12px] text-warn">
              Energy balance incomplete — needs: {e.missing.join(", ")}. Nothing is estimated to fill the gaps.
            </p>
          ) : (
            <p className="mt-3 text-[11.5px] text-text-secondary">Positive values are heat the reactor must supply.</p>
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel code="PYR-Q" title="Validity and warnings">
          {r.warnings.length === 0 ? (
            <EmptyState title="No warnings">Final temperature inside the fitted range of the kinetics.</EmptyState>
          ) : (
            <ul className="flex flex-col gap-2 text-[12.5px]">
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
        <Panel code="PYR-K" title="Kinetic source">
          <p className="text-[12px] text-text-secondary">
            {r.kinetics.label}. {r.kinetics.material}. Fitted {r.kinetics.fitted_range_c[0]}–{r.kinetics.fitted_range_c[1]} °C;
            refused above {r.kinetics.kinetic_control_below_c} °C.
          </p>
          <table className="mt-3 w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                <th className="px-2 py-1.5 text-left font-normal">Reaction</th>
                <th className="px-2 py-1.5 text-right font-normal">A as printed</th>
                <th className="px-2 py-1.5 text-right font-normal">A (1/s)</th>
                <th className="px-2 py-1.5 text-right font-normal">E (kJ/mol)</th>
              </tr>
            </thead>
            <tbody>
              {r.kinetics.reactions.map((k) => (
                <tr key={k.product} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5 text-text-secondary">wood → {k.product}</td>
                  <td className="num px-2 py-1.5 text-right">
                    {k.a_printed.toExponential(3)} {k.a_unit_printed}
                  </td>
                  <td className="num px-2 py-1.5 text-right">{k.a_per_s.toExponential(3)}</td>
                  <td className="num px-2 py-1.5 text-right">
                    {k.e_kj_mol} ± {k.e_ci90_kj_mol}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-secondary">
            {r.kinetics.citation} — {r.kinetics.location}. ± is the source's 90 % confidence interval of E.
          </p>
        </Panel>
      </div>
    </div>
  );
}
