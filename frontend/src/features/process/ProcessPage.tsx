import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, Save } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ApiError, api, type FieldErrors } from "../../api/client";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField, TextField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import type { Agent, TMode } from "../gasification/model";
import { shortId } from "../history/RunTable";
import { FeedstockSelect } from "./FeedstockSelect";
import { FlowsheetResults } from "./FlowsheetResults";
import { buildRequest, EMPTY_FORM, type FlowsheetForm, GAS_SPECIES, type Route, ROUTE_LABEL, ROUTE_UNITS, usesGasifier, usesPyrolysis } from "./flowsheetModel";

type StreamType = "solid" | "vapour" | "gas" | "liquid" | "heat";

const STREAM_COLOR: Record<StreamType, string> = {
  solid: "#E69F00",
  vapour: "#CC79A7",
  gas: "#22d3ee",
  liquid: "#56B4E9",
  heat: "#f59e0b",
};

interface Unit {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  module?: string;
  modelled: boolean;
  inlets: { name: string; type: StreamType; from: string }[];
  outlets: { name: string; type: StreamType; to: string }[];
}

const UNITS: Unit[] = [
  { id: "F-101", name: "Biomass feeder", x: 20, y: 150, w: 110, modelled: true, inlets: [{ name: "Biomass", type: "solid", from: "Feedstock (characterization run)" }], outlets: [{ name: "Biomass", type: "solid", to: "R-201 / R-301" }] },
  {
    id: "R-201", name: "Pyrolyzer", x: 180, y: 150, w: 110, module: "M2", modelled: true,
    inlets: [{ name: "Biomass", type: "solid", from: "F-101" }, { name: "Process heat", type: "heat", from: "External (heat duty)" }],
    outlets: [{ name: "Char + vapours + gas", type: "vapour", to: "S-202" }],
  },
  {
    id: "S-202", name: "Char/vapour separator", x: 340, y: 150, w: 130, modelled: true,
    inlets: [{ name: "Char + vapours + gas", type: "vapour", from: "R-201" }],
    outlets: [{ name: "Char", type: "solid", to: "R-301 (route C) or char collection" }, { name: "Vapours + gas", type: "vapour", to: "Vapour and gas collection" }],
  },
  {
    id: "E-203", name: "Condenser", x: 520, y: 60, w: 110, modelled: false,
    inlets: [{ name: "Vapours + gas", type: "vapour", from: "S-202" }],
    outlets: [{ name: "Bio-oil", type: "liquid", to: "T-204" }, { name: "Non-condensable gas", type: "gas", to: "B-401" }],
  },
  { id: "T-204", name: "Bio-oil collector", x: 690, y: 20, w: 120, modelled: false, inlets: [{ name: "Bio-oil", type: "liquid", from: "E-203" }], outlets: [] },
  {
    id: "B-401", name: "Combustor / heat recovery", x: 680, y: 110, w: 150, modelled: false,
    inlets: [{ name: "Non-condensable gas", type: "gas", from: "E-203" }, { name: "Combustion air", type: "gas", from: "Ambient" }],
    outlets: [{ name: "Process heat", type: "heat", to: "R-201" }, { name: "Flue gas", type: "gas", to: "Stack" }],
  },
  {
    id: "R-301", name: "Downdraft gasifier", x: 520, y: 250, w: 130, module: "M4", modelled: true,
    inlets: [{ name: "Biomass (A, D) or char (C)", type: "solid", from: "F-101 / S-202" }, { name: "Gasifying agent", type: "gas", from: "Air / O₂ / steam supply" }],
    outlets: [{ name: "Syngas", type: "gas", to: "Product gas" }, { name: "Ash + residual char", type: "solid", to: "Solid residue" }],
  },
];

const EDGES: { d: string; type: StreamType; label?: string; lx?: number; ly?: number }[] = [
  { d: "M130 172 H180", type: "solid" },
  { d: "M290 172 H340", type: "vapour" },
  { d: "M405 150 V82 H520", type: "vapour", label: "vapours + gas", lx: 412, ly: 76 },
  { d: "M405 194 V272 H520", type: "solid", label: "char", lx: 412, ly: 266 },
  { d: "M630 70 H660 V42 H690", type: "liquid", label: "bio-oil", lx: 636, ly: 36 },
  { d: "M630 94 H660 V132 H680", type: "gas", label: "NCG", lx: 636, ly: 126 },
  { d: "M755 154 V210 H235 V194", type: "heat", label: "process heat (heat integration not modelled yet)", lx: 300, ly: 222 },
  { d: "M650 272 H770", type: "gas", label: "syngas", lx: 690, ly: 266 },
  { d: "M585 294 V330", type: "solid", label: "ash", lx: 592, ly: 326 },
  { d: "M480 300 H520", type: "gas", label: "agent", lx: 470, ly: 318 },
];

type TextKey = Exclude<keyof FlowsheetForm, "route" | "feed_rate_basis" | "gas" | "agent" | "temperature_mode">;

export function ProcessPage() {
  const [form, setForm] = useState<FlowsheetForm>(EMPTY_FORM);
  const [sel, setSel] = useState<string>("R-301");
  const qc = useQueryClient();
  const set = (k: TextKey) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const unit = UNITS.find((u) => u.id === sel)!;
  const active = new Set(ROUTE_UNITS[form.route]);

  const built = useMemo(() => buildRequest(form), [form]);
  const solve = useMutation({ mutationFn: api.solveFlowsheet });
  const save = useMutation({
    mutationFn: api.saveFlowsheetRun,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });
  const serverErrors: FieldErrors = solve.error instanceof ApiError ? solve.error.fieldErrors : {};
  const errors: FieldErrors = { ...serverErrors, ...(built.ok ? {} : built.errors) };
  const e = (k: string) => errors[k] ?? null;
  const result = solve.data;
  const stale = !!result && (!built.ok || JSON.stringify(built.request) !== JSON.stringify(solve.variables));
  const r = form.route;

  return (
    <div>
      <PageHeader
        code="PRC-02 · M3"
        title="Integrated process configuration"
        description="Template routes over the verified unit models: feed (M1), pyrolyzer (M2), ideal separator and equilibrium gasifier (M4). Streams pass from unit to unit; every unit and the whole flowsheet are checked for mass, element and energy closure."
        status={<ModuleStatusBadge status="live" milestone="M3" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="PFD-01" title="Process flow diagram" actions={<Badge>{ROUTE_LABEL[r]}</Badge>}>
            <svg viewBox="0 0 840 350" className="w-full" role="group" aria-label="Process flow diagram">
              <defs>
                {Object.entries(STREAM_COLOR).map(([t, c]) => (
                  <marker key={t} id={`a-${t}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                    <path d="M0,0 L8,4 L0,8 z" fill={c} />
                  </marker>
                ))}
              </defs>
              {EDGES.map((ed, i) => (
                <g key={i} opacity={0.75}>
                  <path d={ed.d} fill="none" stroke={STREAM_COLOR[ed.type]} strokeWidth="1.4" strokeDasharray={ed.type === "heat" ? "5 4" : undefined} markerEnd={`url(#a-${ed.type})`} />
                  {ed.label && (
                    <text x={ed.lx} y={ed.ly} fontSize="9.5" fill={STREAM_COLOR[ed.type]} className="num">
                      {ed.label}
                    </text>
                  )}
                </g>
              ))}
              {UNITS.map((u) => {
                const isSel = u.id === sel;
                const inRoute = active.has(u.id);
                return (
                  <g
                    key={u.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSel}
                    aria-label={`${u.id} ${u.name}${inRoute ? ", in the selected route" : ""}${u.modelled ? "" : ", not modelled"}`}
                    onClick={() => setSel(u.id)}
                    onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && setSel(u.id)}
                    className="cursor-pointer outline-none"
                    opacity={inRoute ? 1 : 0.4}
                  >
                    <rect x={u.x} y={u.y} width={u.w} height="44" rx="2" fill={isSel ? "#111a29" : "#0a101b"} stroke={isSel ? "var(--color-accent)" : inRoute ? "#94a3b8" : "#64748b"} strokeOpacity={isSel ? 1 : 0.7} strokeDasharray={u.modelled ? undefined : "4 3"} />
                    <text x={u.x + 8} y={u.y + 16} fontSize="10" className="num" fill="var(--color-accent)">
                      {u.id}
                    </text>
                    <text x={u.x + 8} y={u.y + 32} fontSize="11" fill="#e8eef6">
                      {u.name}
                    </text>
                    <text x={u.x + u.w - 6} y={u.y + 16} fontSize="9" textAnchor="end" className="num" fill="#94a3b8">
                      {u.modelled ? u.module ?? "" : "not modelled"}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="mt-3 flex flex-wrap gap-4 border-t border-border pt-3 text-[11px] text-text-secondary">
              {Object.entries(STREAM_COLOR).map(([t, c]) => (
                <span key={t} className="flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-5" style={{ background: c }} />
                  {t}
                </span>
              ))}
              <span>Dimmed: not in the selected route · dashed outline: no verified model yet</span>
            </div>
          </Panel>

          <Panel code="PRC-IN" title="Route and feed">
            <div className="grid gap-4 md:grid-cols-2">
              <SelectField label="Route" value={r} onChange={(v) => setForm((f) => ({ ...f, route: v as Route }))} options={(Object.keys(ROUTE_LABEL) as Route[]).map((k) => ({ value: k, label: ROUTE_LABEL[k] }))} />
              <TextField label="Run name" value={form.name} onChange={set("name")} placeholder={`Flowsheet route ${r}`} />
              <div className="flex flex-col gap-1">
                <FeedstockSelect value={form.feed_run_id} onChange={(v) => setForm((f) => ({ ...f, feed_run_id: v }))} />
                {e("feed_run_id") && <span className="text-[11.5px] text-error">{e("feed_run_id")}</span>}
              </div>
              <NumberField label="Feed rate" unit={`kg/h ${form.feed_rate_basis}`} value={form.feed_rate_kg_h} onChange={set("feed_rate_kg_h")} error={e("feed_rate_kg_h")} />
              <Segmented label="Feed rate basis" value={form.feed_rate_basis} onChange={(v) => setForm((f) => ({ ...f, feed_rate_basis: v }))} options={[{ value: "ar", label: "As-received" }, { value: "db", label: "Dry" }]} />
              {r === "D" && <NumberField label="Fraction to gasifier" unit="—" value={form.split_to_gasifier} onChange={set("split_to_gasifier")} error={e("split_to_gasifier")} />}
            </div>
            {e("feed_rate_basis") && <p className="mt-2 text-[11.5px] text-error">{e("feed_rate_basis")}</p>}
          </Panel>

          {usesPyrolysis(r) && (
            <Panel code="PRC-PY" title="Pyrolyzer R-201 (M2) and product data">
              <div className="grid gap-3 md:grid-cols-4">
                <NumberField label="Initial temperature" unit="°C" value={form.t0_c} onChange={set("t0_c")} error={e("t0_c")} />
                <NumberField label="Final temperature" unit="°C" value={form.tf_c} onChange={set("tf_c")} error={e("tf_c")} hint="300–450 °C (M2)" />
                <NumberField label="Heating rate" unit="K/min" value={form.heating_rate_k_min} onChange={set("heating_rate_k_min")} error={e("heating_rate_k_min")} />
                <NumberField label="Hold time" unit="min" value={form.hold_min} onChange={set("hold_min")} error={e("hold_min")} />
                {GAS_SPECIES.map((s) => (
                  <NumberField key={s} label={`Pyrolysis gas ${s}`} unit="mol%" value={form.gas[s]} onChange={(v) => setForm((f) => ({ ...f, gas: { ...f.gas, [s]: v } }))} placeholder="—" />
                ))}
                <NumberField label="Char HHV" unit="MJ/kg daf" value={form.char_hhv_mj_kg} onChange={set("char_hhv_mj_kg")} error={e("char_hhv_mj_kg")} hint={r === "C" ? "Required for route C" : "Measured, optional"} />
                <NumberField label="Tar HHV" unit="MJ/kg" value={form.tar_hhv_mj_kg} onChange={set("tar_hhv_mj_kg")} error={e("tar_hhv_mj_kg")} />
                <NumberField label="Solid c_p" unit="kJ/(kg K)" value={form.solid_cp_kj_kg_k} onChange={set("solid_cp_kj_kg_k")} error={e("solid_cp_kj_kg_k")} />
                <NumberField label="Tar enthalpy rise" unit="MJ/kg" value={form.tar_enthalpy_rise_mj_kg} onChange={set("tar_enthalpy_rise_mj_kg")} error={e("tar_enthalpy_rise_mj_kg")} />
              </div>
              {e("gas_composition_mol_pct") && <p className="mt-2 text-[11.5px] text-error">{e("gas_composition_mol_pct")}</p>}
              <p className="mt-3 text-[11px] text-text-secondary">Measured product data are optional; without them the energy balance lists what is missing. Nothing is estimated.</p>
            </Panel>
          )}

          {r === "C" && (
            <Panel code="PRC-CH" title="Measured char composition (route C, D-FS-1)">
              <div className="grid gap-3 md:grid-cols-4">
                <NumberField label="Char carbon" unit="wt% daf" value={form.char_c} onChange={set("char_c")} error={e("char_c")} />
                <NumberField label="Char hydrogen" unit="wt% daf" value={form.char_h} onChange={set("char_h")} error={e("char_h")} />
                <NumberField label="Char nitrogen" unit="wt% daf" value={form.char_n} onChange={set("char_n")} error={e("char_n")} />
                <NumberField label="Char sulfur" unit="wt% daf" value={form.char_s} onChange={set("char_s")} error={e("char_s")} />
              </div>
              {e("char") && <p className="mt-2 text-[11.5px] text-error">{e("char")}</p>}
              <p className="mt-3 text-[11px] text-text-secondary">Oxygen by difference. The M2 model does not predict char composition, so route C needs a measured analysis.</p>
            </Panel>
          )}

          {usesGasifier(r) && (
            <Panel code="PRC-GA" title="Gasifier R-301 (M4 equilibrium)">
              <div className="grid gap-3 md:grid-cols-3">
                <Segmented<Agent> label="Agent" value={form.agent} onChange={(v) => setForm((f) => ({ ...f, agent: v }))} options={[{ value: "air", label: "Air" }, { value: "oxygen", label: "O₂" }, { value: "steam", label: "Steam" }, { value: "air_steam", label: "Air + steam" }]} />
                <Segmented<TMode> label="Temperature" value={form.temperature_mode} onChange={(v) => setForm((f) => ({ ...f, temperature_mode: v }))} options={[{ value: "specified", label: "Specified" }, { value: "adiabatic", label: "Adiabatic" }]} />
                {form.temperature_mode === "specified" && <NumberField label="Gasifier temperature" unit="°C" value={form.temperature_c} onChange={set("temperature_c")} error={e("temperature_c")} hint="600–1200 °C (M4)" />}
                {form.agent !== "steam" && <NumberField label="Equivalence ratio" unit="—" value={form.equivalence_ratio} onChange={set("equivalence_ratio")} error={e("equivalence_ratio")} />}
                {(form.agent === "steam" || form.agent === "air_steam") && <NumberField label="Steam-to-biomass ratio" unit="kg/kg dry" value={form.steam_to_biomass} onChange={set("steam_to_biomass")} error={e("steam_to_biomass")} />}
                <NumberField label="Gasifier pressure" unit="kPa" value={form.gasifier_pressure_kpa} onChange={set("gasifier_pressure_kpa")} error={e("gasifier_pressure_kpa") ?? e("pressure_kpa")} />
              </div>
              {e("temperature_mode") && <p className="mt-2 text-[11.5px] text-error">{e("temperature_mode")}</p>}
            </Panel>
          )}
        </div>

        <div className="flex flex-col gap-5 xl:sticky xl:top-0">
          <Panel code="PRC-RUN" title="Solve flowsheet">
            <div className="flex flex-col gap-3">
              <Button variant="primary" icon={<Play className="size-3.5" />} loading={solve.isPending} disabled={!built.ok} onClick={() => built.ok && solve.mutate(built.request)}>
                {solve.isPending ? "Solving…" : "Solve flowsheet"}
              </Button>
              <Button variant="ghost" icon={<Save className="size-3.5" />} loading={save.isPending} disabled={!result || stale || !built.ok} onClick={() => built.ok && save.mutate(built.request)}>
                Save run
              </Button>
              <p aria-live="polite" className="text-[12px]">
                {!built.ok ? (
                  <span className="text-text-secondary">{built.errors.feed_run_id ?? "Complete the highlighted inputs."}</span>
                ) : solve.isError ? (
                  <span className="text-error">{solve.error.message}</span>
                ) : stale ? (
                  <span className="text-text-secondary">Inputs changed: solve again.</span>
                ) : result ? (
                  <span className="text-accent">Calculated by backend</span>
                ) : (
                  <span className="text-text-secondary">Ready to solve.</span>
                )}
              </p>
              {save.isSuccess && (
                <div role="status" className="flex flex-wrap items-center gap-2 border border-accent/40 bg-accent/10 px-3 py-2 text-[12px]">
                  <Badge tone="accent">Saved</Badge>
                  Run <span className="num text-accent-2">{shortId(save.data.id)}</span>, code {save.data.code_version}.
                  <Link to={`/reports?run=${save.data.id}`} className="label ml-auto hover:!text-accent-2">
                    Open report →
                  </Link>
                </div>
              )}
              {save.isError && <p className="text-[12px] text-error">Save failed: {save.error.message}</p>}
            </div>
          </Panel>
          <Panel code={unit.id} title={unit.name}>
            {!unit.modelled && <p className="mb-3 text-[12px] text-warn">No verified model yet: not part of any v1 route.</p>}
            <h3 className="label mb-2">Inlets</h3>
            <ul className="mb-4 flex flex-col gap-1.5 text-[12.5px]">
              {unit.inlets.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-4" style={{ background: STREAM_COLOR[s.type] }} />
                  <span className="flex-1">{s.name}</span>
                  <span className="num text-[11px] text-text-secondary">from {s.from}</span>
                </li>
              ))}
            </ul>
            <h3 className="label mb-2">Outlets</h3>
            <ul className="flex flex-col gap-1.5 text-[12.5px]">
              {unit.outlets.length === 0 && <li className="text-text-secondary">Product collection (terminal unit)</li>}
              {unit.outlets.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-4" style={{ background: STREAM_COLOR[s.type] }} />
                  <span className="flex-1">{s.name}</span>
                  <span className="num text-[11px] text-text-secondary">to {s.to}</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
      <div className={`mt-5 transition-opacity ${stale ? "opacity-45" : ""}`}>
        {result ? (
          <FlowsheetResults r={result} />
        ) : (
          <Panel code="PRC-R" title="Results">
            <EmptyState title="No results yet">Choose a route, select a characterized feedstock and solve.</EmptyState>
          </Panel>
        )}
      </div>
    </div>
  );
}
