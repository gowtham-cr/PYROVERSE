import type { AuditOut, UnitBalanceOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { ELEMENT_LABEL, KIND_LABEL, NOTE_LABEL, sci } from "./calcModel";

const ELEMENTS = ["C", "H", "O", "N", "S", "ash"];

function PassBadge({ ok, yes = "Pass", no = "Fail" }: { ok: boolean; yes?: string; no?: string }) {
  return <Badge tone={ok ? "accent" : "error"}>{ok ? yes : no}</Badge>;
}

function NA({ title }: { title?: string | null }) {
  return (
    <span className="text-text-secondary" title={title ?? undefined}>
      n/a
    </span>
  );
}

/** Per-element in/out table of one balance, or the reason it is not checkable. */
export function ElementTable({ b }: { b: UnitBalanceOut }) {
  if (!b.elements) return <p className="text-[12px] text-text-secondary">{b.element_note}</p>;
  return (
    <table className="w-full text-[12px]">
      <thead>
        <tr className="label border-b border-border">
          {["Element", "In (kg/h)", "Out (kg/h)", "Residual"].map((h) => (
            <th key={h} className="px-2 py-1.5 text-left font-normal">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {b.elements.map((r) => (
          <tr key={r.element} className="border-b border-border last:border-0">
            <td className="px-2 py-1.5">{ELEMENT_LABEL[r.element] ?? r.element}</td>
            <td className="num px-2 py-1.5">{fmt(r.in_kg_h, 4)}</td>
            <td className="num px-2 py-1.5">{fmt(r.out_kg_h, 4)}</td>
            <td className="num px-2 py-1.5">{sci(r.residual)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Implied({ b }: { b: UnitBalanceOut }) {
  const imp = b.implied!;
  const mass = Object.values(imp.components).reduce((a, v) => a + v, 0);
  return (
    <div className="flex flex-col gap-2" data-testid={`implied-${b.id}`}>
      <p className="text-[12px] text-text-secondary">
        {b.id === "overall" ? "Process boundary" : `${b.id} ${b.name}`}: combined element flows of{" "}
        <span className="text-text-primary">{Object.keys(imp.components).join(" + ")}</span> ({fmt(mass, 3)} kg/h) on the {imp.side} side,
        derived by balance (not measured).
      </p>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="label border-b border-border">
            {ELEMENTS.map((e) => (
              <th key={e} className="px-2 py-1.5 text-left font-normal">
                {ELEMENT_LABEL[e]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {ELEMENTS.map((e) => {
              const v = imp.flows_kg_h[e] ?? 0;
              return (
                <td key={e} className={`num px-2 py-1.5 ${imp.negative.includes(e) ? "text-error" : ""}`}>
                  {fmt(v, 4)} <span className="text-text-secondary">kg/h</span>
                  {mass > 0 && <div className="text-[11px] text-text-secondary">{fmt((100 * v) / mass, 2)} wt%</div>}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
      {imp.negative.length > 0 && (
        <p className="text-[12px] text-error">
          Negative implied {imp.negative.join(", ")}: the entered product data are inconsistent with the feed analysis.
        </p>
      )}
    </div>
  );
}

/** Results of a balance audit of one saved run (M5). */
export function AuditResults({ a }: { a: AuditOut }) {
  const o = a.overall;
  const implied = [...a.units, o].filter((b) => b.implied);
  const noteKeys = Object.keys(NOTE_LABEL).filter((k) => (a.notes[k] ?? []).length > 0);
  return (
    <div className="flex flex-col gap-5" data-testid="audit-results">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Run" value={<span className="text-[15px]">{a.run_name}</span>} sub={`${KIND_LABEL[a.run_kind] ?? a.run_kind} · route ${a.route} · feed ${a.feed_name}`} />
        <Readout label="Mass residual" value={sci(o.mass_residual)} unit="relative" sub={o.closure_kg_h ? `analysis closure ${fmt(o.closure_kg_h, 4)} kg/h` : undefined} />
        <Readout label="Worst element residual" value={o.element_residual === null ? "n/a" : sci(o.element_residual)} unit={o.element_residual === null ? undefined : "relative"} sub={o.element_residual === null ? "unknown product compositions" : undefined} />
        <Readout label="Energy residual" value={sci(o.energy_residual)} unit="relative" sub={o.energy_residual === null ? "energy incomplete" : `E_ref ${fmt(a.reference_energy_kw, 2)} kW`} />
        <Readout label="Closure checks" value={<PassBadge ok={a.checks_passed} />} sub={`mass ≤ ${a.tolerances.mass_relative}, energy ≤ ${a.tolerances.energy_relative}`} />
        <Readout
          label="Stored run reproduced"
          value={<PassBadge ok={a.reproduced} yes="Yes" no="No" />}
          sub={a.run_code_version === a.code_version ? `code ${a.code_version}` : `stored ${a.run_code_version ?? "—"}, now ${a.code_version}`}
        />
      </div>
      {a.basis_note && <p className="text-[12px] text-warn">{a.basis_note}</p>}
      {!a.consistent && (
        <p role="alert" className="text-[12px] text-error">
          Element balance by difference is negative: the entered product data are inconsistent with the feed analysis.
        </p>
      )}

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="ENG-EB" title="Element balance — process boundary">
          <ElementTable b={o} />
        </Panel>
        <Panel code="ENG-UB" title="Unit balances">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Unit", "Mass", "Elements", "Energy", "Check"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.units.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-2 py-1.5">
                    <span className="num text-accent">{u.id}</span> <span className="text-text-secondary">{u.name}</span>
                  </td>
                  <td className="num px-2 py-1.5">{sci(u.mass_residual)}</td>
                  <td className="num px-2 py-1.5">{u.element_residual === null ? <NA title={u.element_note} /> : sci(u.element_residual)}</td>
                  <td className="num px-2 py-1.5">{u.energy_residual === null ? <NA title={u.energy_note} /> : sci(u.energy_residual)}</td>
                  <td className="px-2 py-1.5">
                    <PassBadge ok={u.passed} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-secondary">Relative residuals. n/a: not checkable with the available data (hover for the reason).</p>
        </Panel>
      </div>

      <Panel code="ENG-EA" title="Energy account per unit (kW)">
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Unit", "E in", "Q (unit model)", "Adjustments", "E out", "Residual", "Basis of Q"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...a.units, o].map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-2 py-1.5">
                    <span className="num text-accent">{u.id === "overall" ? "Σ" : u.id}</span> <span className="text-text-secondary">{u.name}</span>
                  </td>
                  <td className="num px-2 py-1.5">{u.energy_in_kw === null ? "—" : fmt(u.energy_in_kw, 3)}</td>
                  <td className="num px-2 py-1.5">{u.heat_kw === null ? "—" : fmt(u.heat_kw, 3)}</td>
                  <td className="px-2 py-1.5 text-text-secondary">
                    {u.adjustments.length === 0 ? "—" : u.adjustments.map((x) => <div key={x.label}>{`${fmt(x.kw, 4)} · ${x.label}`}</div>)}
                  </td>
                  <td className="num px-2 py-1.5">{u.energy_out_kw === null ? "—" : fmt(u.energy_out_kw, 3)}</td>
                  <td className="num px-2 py-1.5">{u.energy_residual === null ? <NA title={u.energy_note} /> : sci(u.energy_residual)}</td>
                  <td className="px-2 py-1.5 text-[11.5px] text-text-secondary">{u.energy_residual === null ? u.energy_note : u.heat_note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {implied.length > 0 && (
        <Panel code="ENG-BD" title="Element flows by difference (derived, not measured)">
          <div className="flex flex-col gap-5">
            {implied.map((b) => (
              <Implied key={b.id} b={b} />
            ))}
          </div>
        </Panel>
      )}

      <Panel code="ENG-ST" title="Streams recomputed by the engine">
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Stream", "T (°C)", "Mass (kg/h)", "Energy (kW)", "Chemical / sensible", "Elements", "Gas: LHV · dew point", "vs model"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.streams.map((s) => (
                <tr key={s.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-2 py-1.5">
                    <span className="num text-accent">{s.id}</span> <span className="text-text-secondary">{s.name}</span>
                  </td>
                  <td className="num px-2 py-1.5">{fmt(s.temperature_c, 1)}</td>
                  <td className="num px-2 py-1.5">{fmt(s.mass_kg_h, 3)}</td>
                  <td className="num px-2 py-1.5">{s.energy_kw === null ? <span className="text-warn">{s.energy_missing.length} missing</span> : fmt(s.energy_kw, 3)}</td>
                  <td className="num px-2 py-1.5 whitespace-nowrap text-text-secondary">{s.chemical_kw === null ? "—" : `${fmt(s.chemical_kw, 2)} / ${s.sensible_kw === null ? "—" : fmt(s.sensible_kw, 2)}`}</td>
                  <td className="px-2 py-1.5 text-text-secondary">
                    {Object.keys(s.unresolved_kg_h).length === 0 ? "known" : <span className="text-warn">unknown: {Object.keys(s.unresolved_kg_h).join(", ")}</span>}
                  </td>
                  <td className="num px-2 py-1.5 text-text-secondary">
                    {s.gas ? `${fmt(s.gas.lhv_mj_nm3_dry, 3)} MJ/Nm³ · ${s.gas.dew_point_c === null ? (s.gas.dew_point_note ?? "—") : `${fmt(s.gas.dew_point_c, 1)} °C`}` : "—"}
                  </td>
                  <td className="num px-2 py-1.5 whitespace-nowrap" title="|engine − model| / E_ref">
                    {s.cross_check === null ? (s.cross_check_agrees ? "—" : <span className="text-error">mismatch</span>) : <span className={s.cross_check_agrees ? "" : "text-error"}>{sci(s.cross_check)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-text-secondary">
          Energy relative to combustion products at 25 °C. "vs model": difference from the energy the producing model reported, relative to E_ref (limit {a.tolerances.cross_check_relative}).
        </p>
      </Panel>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="ENG-RP" title="Reproduction of the stored run">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border">
                {["Quantity", "Stored", "Recomputed", "Rel. difference", ""].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.reproduction.map((r) => (
                <tr key={r.quantity} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5 text-text-secondary">{r.quantity}</td>
                  <td className="num px-2 py-1.5">{r.stored === null ? "—" : fmt(r.stored, 6)}</td>
                  <td className="num px-2 py-1.5">{r.recomputed === null ? "—" : fmt(r.recomputed, 6)}</td>
                  <td className="num px-2 py-1.5">{sci(r.difference)}</td>
                  <td className="px-2 py-1.5">
                    <PassBadge ok={r.passed} yes="✓" no="✗" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel code="ENG-PW" title="Property warnings">
          {noteKeys.length === 0 ? (
            <EmptyState title="No property warnings">Every property is known and calculated.</EmptyState>
          ) : (
            <div className="flex flex-col gap-3">
              {noteKeys.map((k) => (
                <div key={k}>
                  <p className="label mb-1">{NOTE_LABEL[k]}</p>
                  <ul className={`flex flex-col gap-0.5 text-[11.5px] ${k === "missing" ? "text-warn" : "text-text-secondary"}`}>
                    {a.notes[k]!.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          <ul className="mt-3 list-disc pl-5 text-[11.5px] text-text-secondary">
            {a.assumptions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
