import type { GasificationOut, QuantityOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { EngineeringResultHeader } from "../../components/EngineeringResultHeader";
import { ProvenanceBadge } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { compositionVsTemperatureOption } from "./charts";
import { SPECIES_LABEL } from "./model";

const SPECIES = ["H2", "CO", "CO2", "CH4", "H2O", "N2", "O2"];
const pct = (q?: QuantityOut | null, d = 2) => (q ? fmt(100 * q.value, d) : "—");

function Row({ label, q, unit, digits = 3, scale = 1 }: { label: string; q?: QuantityOut | null; unit: string; digits?: number; scale?: number }) {
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-2 text-text-secondary">
        {label} <span className="text-[10.5px] text-text-secondary/60">{unit}</span>
      </td>
      <td className="px-3 py-2 text-right">
        {q ? (
          <span className="inline-flex items-center justify-end gap-2">
            <span className="num">{fmt(q.value * scale, digits)}</span>
            <ProvenanceBadge provenance={q.provenance} />
          </span>
        ) : (
          <span className="num text-text-secondary/60">—</span>
        )}
      </td>
    </tr>
  );
}

/** Results of one equilibrium gasification run (used by the workspace and the run report). */
export function GasificationResults({ r }: { r: GasificationOut }) {
  const d = r.composition_dry;
  const b = r.balance;
  return (
    <div className="flex flex-col gap-5" data-testid="gasification-results">
      <EngineeringResultHeader
        modelName="0-D thermodynamic Gibbs equilibrium gasifier"
        modelId={r.model_id}
        modelVersion={r.model_version}
        massClosure={{
          status: Math.abs(b.mass_residual_kg_per_kg) <= 1e-6 ? "pass" : "warn",
          detail: `residual ${b.mass_residual_kg_per_kg.toExponential(1)} kg/kg`,
        }}
        energyClosure={{
          status: r.heat_duty_mj_per_kg ? "pass" : "na",
          detail: r.heat_duty_mj_per_kg ? `Q = ${fmt(r.heat_duty_mj_per_kg.value, 2)} MJ/kg` : "needs feed HHV",
        }}
        warningCount={r.warnings.length}
        equations={[
          "min G(n) = Σ nᵢ · [gᵢ°(T) + R·T·ln(yᵢ · P/P°)]  subject to A·n = b (C, H, O, N)",
          "CGE_LHV = (Y_gas · LHV_gas) / LHV_biomass",
          "X_C = 1 − n_C,solid / n_C,feed",
        ]}
        assumptions={r.assumptions}
        limitations={[
          `Verified NIST-JANAF thermodynamic window: ${r.temperature_limits_c[0]}–${r.temperature_limits_c[1]} °C.`,
          "Equilibrium assumes infinite residence time and complete tar cracking; real gasifiers exhibit higher CH₄ and tar.",
        ]}
        provenanceTypes={["user_input", "engineering_calculation", "estimated_correlation", "experimental"]}
      />
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-4 2xl:grid-cols-8">
        <Readout label="Temperature" value={fmt(r.temperature_c.value, 1)} unit="°C" />
        <Readout label="H₂" value={pct(d.H2, 1)} unit="mol% dry" tone="cyan" />
        <Readout label="CO" value={pct(d.CO, 1)} unit="mol% dry" tone="cyan" />
        <Readout label="CO₂" value={pct(d.CO2, 1)} unit="mol% dry" />
        <Readout label="CH₄" value={pct(d.CH4, 2)} unit="mol% dry" />
        <Readout label="Gas LHV" value={fmt(r.gas_lhv_mj_nm3.value, 2)} unit="MJ/Nm³" />
        <Readout label="Carbon conversion" value={pct(r.carbon_conversion, 1)} unit="%" />
        <Readout label="Cold gas eff. (LHV)" value={r.cold_gas_efficiency_lhv ? pct(r.cold_gas_efficiency_lhv, 1) : "—"} unit="%" sub={r.cold_gas_efficiency_lhv ? undefined : "needs feed HHV"} />
      </div>

      <div className="grid gap-5 2xl:grid-cols-[1fr_1.2fr]">
        <Panel code="GAS-C" title="Equilibrium gas composition">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="label border-b border-border">
                <th className="px-3 py-2 text-left font-normal">Species</th>
                <th className="px-3 py-2 text-right font-normal">Wet mol%</th>
                <th className="px-3 py-2 text-right font-normal">Dry mol%</th>
                <th className="px-3 py-2 text-right font-normal">Dry, N₂-free mol%</th>
              </tr>
            </thead>
            <tbody>
              {SPECIES.map((s) => (
                <tr key={s} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 text-text-secondary">{SPECIES_LABEL[s]}</td>
                  <td className="num px-3 py-2 text-right">{pct(r.composition_wet[s])}</td>
                  <td className="num px-3 py-2 text-right">{pct(r.composition_dry[s])}</td>
                  <td className="num px-3 py-2 text-right">{pct(r.composition_dry_n2_free[s])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-secondary">
            Equilibrium values (<ProvenanceBadge provenance="engineering_calculation" />); tar and minor species are not modelled.
          </p>
        </Panel>
        <Panel code="GAS-G" title="Equilibrium composition versus temperature">
          <Chart option={compositionVsTemperatureOption(r)} height={280} label="Equilibrium composition versus temperature" />
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel code="GAS-P" title="Performance and energy balance">
          <table className="w-full text-[12.5px]">
            <tbody>
              <Row label="Dry gas yield" q={r.gas_yield_dry_nm3_per_kg} unit="Nm³/kg dry fuel" />
              <Row label="Gas LHV (dry)" q={r.gas_lhv_mj_nm3} unit="MJ/Nm³" />
              <Row label="Gas HHV (dry)" q={r.gas_hhv_mj_nm3} unit="MJ/Nm³" />
              <Row label="Char at equilibrium" q={r.char_kg_per_kg} unit="kg/kg dry fuel" digits={4} />
              <Row label="Cold gas efficiency, LHV" q={r.cold_gas_efficiency_lhv} unit="%" digits={1} scale={100} />
              <Row label="Cold gas efficiency, HHV" q={r.cold_gas_efficiency_hhv} unit="%" digits={1} scale={100} />
              <Row label="Heat duty" q={r.heat_duty_mj_per_kg} unit="MJ/kg dry fuel" />
              <Row label="Heat duty" q={r.heat_duty_kw} unit="kW" digits={2} />
            </tbody>
          </table>
          {r.missing.length > 0 && <p className="mt-3 text-[12px] text-warn">Not calculated — needs: {r.missing.join("; ")}.</p>}
          <p className="mt-2 text-[11px] text-text-secondary">Heat duty: positive is heat to supply, negative heat to remove, to hold the temperature.</p>
        </Panel>
        <Panel code="GAS-B" title="Balance and equilibrium checks">
          <table className="w-full text-[12.5px]">
            <tbody>
              {[
                ["Mass in", `${b.mass_in_kg_per_kg.toFixed(6)} kg/kg dry fuel`],
                ["Mass out", `${b.mass_out_kg_per_kg.toFixed(6)} kg/kg dry fuel`],
                ["Mass residual", `${b.mass_residual_kg_per_kg.toExponential(1)} kg/kg`],
                ["Element residual (relative)", b.element_residual.toExponential(1)],
                ["Equilibrium post-check (worst)", `${b.post_check_kj.toExponential(1)} kJ/mol`],
                ["Stoichiometric O₂", `${r.stoichiometric_o2_mol_per_kg.toFixed(2)} mol/kg dry fuel`],
              ].map(([k, v]) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 text-text-secondary">{k}</td>
                  <td className="num px-3 py-2 text-right">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {Object.keys(r.flows).length > 0 && (
            <p className="mt-3 text-[12px] text-text-secondary">
              Flows: {Object.entries(r.flows).map(([k, q]) => `${k.replace(/_/g, " ")} ${fmt(q.value, 2)}`).join(" · ")}
            </p>
          )}
        </Panel>
      </div>

      <Panel code="GAS-Q" title="Validity, warnings and assumptions">
        {r.warnings.length === 0 ? (
          <EmptyState title="No warnings">Within the verified temperature range {r.temperature_limits_c[0]}–{r.temperature_limits_c[1]} °C.</EmptyState>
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
          <li>
            Temperature limits {r.temperature_limits_c[0]}–{r.temperature_limits_c[1]} °C: the range in which the thermodynamic data
            reproduce NIST-JANAF within 2 kJ/mol. No experimental validation is claimed for this model yet.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
