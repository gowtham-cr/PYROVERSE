import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api, type FieldErrors } from "../../api/client";
import { Detail } from "../../components/Detail";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField, TextField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import type { Agent, TMode } from "../gasification/model";
import { shortId } from "../history/RunTable";
import { RunLinks } from "../history/RunLinks";
import { FeedstockSelect } from "./FeedstockSelect";
import { FlowsheetDiagram } from "./FlowsheetDiagram";
import { FlowsheetResults } from "./FlowsheetResults";
import { buildRequest, EMPTY_FORM, type FlowsheetForm, GAS_SPECIES, type Route, ROUTE_LABEL, usesGasifier, usesPyrolysis } from "./flowsheetModel";
import type { PfdTarget } from "./pfd";

type TextKey = Exclude<keyof FlowsheetForm, "route" | "feed_rate_basis" | "gas" | "agent" | "temperature_mode">;

export function ProcessPage() {
  const [params] = useSearchParams();
  const initialFeed = params.get("feed") ?? "";
  const [form, setForm] = useState<FlowsheetForm>(() => ({ ...EMPTY_FORM, feed_run_id: initialFeed }));
  useEffect(() => {
    if (initialFeed) setForm((f) => (f.feed_run_id === initialFeed ? f : { ...f, feed_run_id: initialFeed }));
  }, [initialFeed]);
  const [sel, setSel] = useState<PfdTarget>({ kind: "unit", id: "R-301" });
  const qc = useQueryClient();
  const set = (k: TextKey) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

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
      <Detail tag="explanation">
        <div className="panel mb-5 border-accent-2/35 bg-accent-2/5 px-4 py-3 text-[12px] leading-relaxed text-text-secondary">
          <strong className="text-text-primary">Student guide — Process routes &amp; Sankey diagrams:</strong> Process
          routes link individual units into a complete plant: Route A feeds biomass directly to a gasifier, Route B runs
          pyrolysis alone, Route C gasifies pyrolysis char/vapours in series, and Route D splits feedstock in parallel.
          Width of each band in the Sankey diagrams is proportional to mass (kg/h) or energy (kW) flow.
        </div>
      </Detail>
      <FlowsheetDiagram route={r} result={result} stale={stale} selected={sel} onSelect={setSel} />
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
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
                <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-ok/35 bg-ok/[0.07] px-3 py-2 text-[12px]">
                  <Badge tone="ok">Saved</Badge>
                  Run <span className="num text-accent-2">{shortId(save.data.id)}</span>, code {save.data.code_version}.
                  <RunLinks id={save.data.id} kind="flowsheet" arrow className="ml-auto" />
                </div>
              )}
              {save.isError && <p className="text-[12px] text-error">Save failed: {save.error.message}</p>}
            </div>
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
