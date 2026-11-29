import type { OperationOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { ElementTable } from "./AuditResults";
import { sci } from "./calcModel";

const METHOD_NAME: Record<string, string> = { nasa: "NASA Glenn", gri: "GRI-Mech 3.0" };

/** Results of a mixer or heater/cooler calculation on streams of saved runs (M5). */
export function OperationResults({ r }: { r: OperationOut }) {
  const out = r.outlet;
  const g = out.gas!;
  const species = Object.keys(g.y_wet).sort((a, b) => (g.y_wet[b] ?? 0) - (g.y_wet[a] ?? 0));
  const b = r.balance;
  return (
    <div className="flex flex-col gap-5" data-testid="operation-results">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Operation" value={<span className="text-[15px]">{r.label}</span>} sub={`${r.inlets.length} inlet stream${r.inlets.length > 1 ? "s" : ""}`} />
        <Readout label="Outlet temperature" value={fmt(out.temperature_c, 2)} unit="°C" tone="accent" sub={`${fmt(out.pressure_kpa, 3)} kPa`} />
        <Readout label="Heat duty Q" value={fmt(r.heat_kw, 3)} unit="kW" tone="cyan" sub={r.heat_kw < 0 ? "removed from the gas" : r.heat_kw > 0 ? "supplied to the gas" : "adiabatic"} />
        <Readout label="Outlet flow" value={fmt(out.mass_kg_h, 3)} unit="kg/h" sub={`${fmt(g.nm3_h_dry, 2)} Nm³/h dry`} />
        <Readout label="Water dew point" value={g.dew_point_c === null ? "—" : fmt(g.dew_point_c, 2)} unit={g.dew_point_c === null ? undefined : "°C"} sub={g.dew_point_note ?? "IAPWS SR1-86 vapour pressure"} />
        <Readout
          label="Closure checks"
          value={<Badge tone={r.checks_passed ? "accent" : "error"}>{r.checks_passed ? "Pass" : "Fail"}</Badge>}
          sub={`mass ${sci(b.mass_residual)}, energy ${sci(b.energy_residual)}`}
        />
      </div>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="ENG-OC" title="Outlet composition">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Species", "Wet (mol%)", "Dry (mol%)"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {species.map((s) => (
                <tr key={s} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{s}</td>
                  <td className="num px-2 py-1.5">{fmt(100 * (g.y_wet[s] ?? 0), 3)}</td>
                  <td className="num px-2 py-1.5">{s === "H2O" ? "—" : fmt(100 * (g.y_dry[s] ?? 0), 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-text-secondary">
            Dry gas: LHV {fmt(g.lhv_mj_nm3_dry, 3)} MJ/Nm³, HHV {fmt(g.hhv_mj_nm3_dry, 3)} MJ/Nm³ (0 °C, 101.325 kPa).
          </p>
        </Panel>
        <Panel code="ENG-OE" title="Inlets and outlet (energy relative to combustion products at 25 °C)">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Stream", "T (°C)", "Mass (kg/h)", "Energy (kW)", "Dew point (°C)"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...r.inlets, out].map((s) => (
                <tr key={s.id} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">
                    <span className="num text-accent">{s.id}</span> <span className="text-text-secondary">{s.name}</span>
                  </td>
                  <td className="num px-2 py-1.5">{fmt(s.temperature_c, 2)}</td>
                  <td className="num px-2 py-1.5">{fmt(s.mass_kg_h, 3)}</td>
                  <td className="num px-2 py-1.5">{fmt(s.energy_kw, 3)}</td>
                  <td className="num px-2 py-1.5">{s.gas?.dew_point_c === null || s.gas?.dew_point_c === undefined ? "—" : fmt(s.gas.dew_point_c, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-text-secondary">
            Σ E_in {fmt(b.energy_in_kw, 3)} kW + Q {fmt(r.heat_kw, 3)} kW = E_out {fmt(b.energy_out_kw, 3)} kW (residual {sci(b.energy_residual)}).
          </p>
        </Panel>
      </div>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="ENG-OB" title="Element balance of the operation">
          <ElementTable b={b} />
        </Panel>
        <Panel code="ENG-OW" title="Warnings and assumptions">
          <ul className="flex flex-col gap-1.5 text-[12px]">
            {r.warnings.map((w) => (
              <li key={w} className="flex gap-2 text-warn">
                <span aria-hidden>▲</span>
                {w}
              </li>
            ))}
          </ul>
          {r.method_differences.length > 0 && (
            <p className="mt-2 text-[12px] text-text-secondary">
              Property-method differences:{" "}
              {r.method_differences.map((d) => `${d.stream} (${METHOD_NAME[d.method] ?? d.method} → NASA) ${fmt(d.difference_kw, 6)} kW`).join("; ")}
            </p>
          )}
          <ul className="mt-3 list-disc pl-5 text-[11.5px] text-text-secondary">
            {r.assumptions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
