import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api, type FieldErrors } from "../../api/client";
import { Detail } from "../../components/Detail";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, RangeField, Segmented, TextField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { shortId } from "../history/RunTable";
import { RunLinks } from "../history/RunLinks";
import { FeedstockSelect } from "../process/FeedstockSelect";
import { toKelvin } from "../process/validate";
import { buildRequest, EMPTY_FORM, GAS_SPECIES, type GasSpecies, type PyrolysisForm } from "./model";
import { PyrolysisResults } from "./PyrolysisResults";

type NumKey = Exclude<keyof PyrolysisForm, "name" | "feed_run_id" | "feed_rate_basis" | "gas">;

export function PyrolysisPage() {
  const [params] = useSearchParams();
  const initialFeed = params.get("feed") ?? "";
  const [form, setForm] = useState<PyrolysisForm>(() => ({ ...EMPTY_FORM, feed_run_id: initialFeed }));
  useEffect(() => {
    if (initialFeed) setForm((f) => (f.feed_run_id === initialFeed ? f : { ...f, feed_run_id: initialFeed }));
  }, [initialFeed]);
  const qc = useQueryClient();
  const set = (k: NumKey | "name") => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const setGas = (s: GasSpecies) => (v: string) => setForm((f) => ({ ...f, gas: { ...f.gas, [s]: v } }));

  const built = useMemo(() => buildRequest(form), [form]);
  const sim = useMutation({ mutationFn: api.simulatePyrolysis });
  const save = useMutation({
    mutationFn: api.savePyrolysisRun,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });

  const serverErrors: FieldErrors = sim.error instanceof ApiError ? sim.error.fieldErrors : {};
  const errors: FieldErrors = { ...serverErrors, ...(built.ok ? {} : built.errors) };
  const e = (k: string) => errors[k] ?? null;
  const result = sim.data;
  const stale = !!result && (!built.ok || JSON.stringify(built.request) !== JSON.stringify(sim.variables));

  const tf = Number(form.tf_c);
  const ramp = built.ok ? (tf - Number(form.t0_c)) / Number(form.heating_rate_k_min) : null;
  const total = ramp !== null ? ramp + Number(form.hold_min) : null;

  return (
    <div>
      <PageHeader
        code="PYR-03 · M2"
        title="Pyrolysis simulation"
        description="Primary wood pyrolysis kinetics (Thurner, Mann & Beck 1980: three parallel first-order reactions to gas, tar and char) along a heating ramp and hold, with mass balance and an energy balance from measured product data. Valid for final temperatures 300–450 °C; fitted 325–385 °C."
        status={<ModuleStatusBadge status="live" milestone="M2" />}
      />
      <Detail tag="explanation">
        <div className="panel mb-5 border-accent-2/35 bg-accent-2/5 px-4 py-3 text-[12px] leading-relaxed text-text-secondary">
          <strong className="text-text-primary">Student guide — How pyrolysis temperature &amp; heating rate work:</strong>{" "}
          Pyrolysis thermally decomposes biomass without oxygen into three products: non-condensable gas, bio-oil (tar),
          and solid biochar. Lower temperatures and slower heating favour char; moderate temperatures (350–450 °C) and
          faster ramps increase tar and gas yields.
        </div>
      </Detail>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="PYR-IN" title="Feed and operation">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <FeedstockSelect value={form.feed_run_id} onChange={(v) => setForm((f) => ({ ...f, feed_run_id: v }))} />
                {e("feed_run_id") && <span className="text-[11.5px] text-error">{e("feed_run_id")}</span>}
              </div>
              <TextField label="Run name" value={form.name} onChange={set("name")} placeholder="Pyrolysis run" />
              <NumberField label="Feed rate" unit={`kg/h ${form.feed_rate_basis}`} value={form.feed_rate_kg_h} onChange={set("feed_rate_kg_h")} error={e("feed_rate_kg_h")} />
              <Segmented
                label="Feed rate basis"
                value={form.feed_rate_basis}
                onChange={(v) => setForm((f) => ({ ...f, feed_rate_basis: v }))}
                options={[
                  { value: "ar", label: "As-received" },
                  { value: "db", label: "Dry" },
                ]}
              />
              <NumberField label="Particle size" unit="mm" value={form.particle_size_mm} onChange={set("particle_size_mm")} error={e("particle_size_mm")} hint="Kinetic control established below 2 mm" />
              <NumberField label="Pressure (absolute)" unit="kPa" value={form.pressure_kpa} onChange={set("pressure_kpa")} error={e("pressure_kpa")} hint="Kinetics measured at atmospheric pressure" />
            </div>
            {e("feed_rate_basis") && <p className="mt-3 text-[11.5px] text-error">{e("feed_rate_basis")}</p>}
          </Panel>
          <Panel code="PYR-OP" title="Temperature programme">
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <RangeField label="Initial temperature" unit="°C" value={form.t0_c} onChange={set("t0_c")} min={0} max={200} step={1} error={e("t0_c")} />
              <RangeField label="Final temperature" unit="°C" value={form.tf_c} onChange={set("tf_c")} min={300} max={450} step={5} error={e("tf_c")} />
              <RangeField label="Heating rate" unit="K/min" value={form.heating_rate_k_min} onChange={set("heating_rate_k_min")} min={1} max={100} step={1} error={e("heating_rate_k_min")} />
              <RangeField label="Hold time at final T" unit="min" value={form.hold_min} onChange={set("hold_min")} min={0} max={240} step={1} error={e("hold_min")} />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-5 md:grid-cols-4">
              <Readout label="Final temperature" value={Number.isFinite(tf) && !e("tf_c") ? fmt(toKelvin(tf), 2) : "—"} unit="K" />
              <Readout label="Ramp duration" value={fmt(ramp, 1)} unit="min" sub="(T_f − T_0) / β" />
              <Readout label="Solid residence" value={fmt(total, 1)} unit="min" sub="ramp + hold" />
              <Readout label="Heating rate" value={built.ok ? fmt(Number(form.heating_rate_k_min) / 60, 3) : "—"} unit="K/s" />
            </div>
          </Panel>
          <Panel code="PYR-P" title="Measured product data (optional, for the energy balance)">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {GAS_SPECIES.map((s) => (
                <NumberField key={s} label={`Gas ${s}`} unit="mol%" value={form.gas[s]} onChange={setGas(s)} placeholder="—" />
              ))}
            </div>
            {e("gas_composition_mol_pct") && <p className="mt-2 text-[11.5px] text-error">{e("gas_composition_mol_pct")}</p>}
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <NumberField label="Char HHV" unit="MJ/kg daf char" value={form.char_hhv_mj_kg} onChange={set("char_hhv_mj_kg")} error={e("char_hhv_mj_kg")} />
              <NumberField label="Tar HHV" unit="MJ/kg condensate" value={form.tar_hhv_mj_kg} onChange={set("tar_hhv_mj_kg")} error={e("tar_hhv_mj_kg")} />
              <NumberField label="Solid residue c_p" unit="kJ/(kg K)" value={form.solid_cp_kj_kg_k} onChange={set("solid_cp_kj_kg_k")} error={e("solid_cp_kj_kg_k")} hint="Mean, 25 °C to final T" />
              <NumberField label="Tar enthalpy rise" unit="MJ/kg" value={form.tar_enthalpy_rise_mj_kg} onChange={set("tar_enthalpy_rise_mj_kg")} error={e("tar_enthalpy_rise_mj_kg")} hint="Liquid at 25 °C to vapour at T" />
            </div>
            <p className="mt-3 text-[11px] leading-snug text-text-secondary">
              Gas: dry, N₂-free mol%, summing to 100. These are measured properties of your products; PYROVERSE does not
              estimate them. Without them the energy balance shows what is missing.
            </p>
          </Panel>
        </div>
        <div className="flex flex-col gap-5 xl:sticky xl:top-0">
          <Panel code="PYR-RUN" title="Simulation">
            <div className="flex flex-col gap-3">
              <Button
                variant="primary"
                icon={<Play className="size-3.5" />}
                loading={sim.isPending}
                disabled={!built.ok}
                onClick={() => built.ok && sim.mutate(built.request)}
              >
                {sim.isPending ? "Simulating…" : "Run simulation"}
              </Button>
              <Button
                variant="ghost"
                icon={<Save className="size-3.5" />}
                loading={save.isPending}
                disabled={!result || stale || !built.ok}
                onClick={() => built.ok && save.mutate(built.request)}
              >
                Save run
              </Button>
              <p aria-live="polite" className="text-[12px]">
                {!built.ok ? (
                  <span className="text-text-secondary">Complete the highlighted inputs.</span>
                ) : sim.isError ? (
                  <span className="text-error">{sim.error.message}</span>
                ) : stale ? (
                  <span className="text-text-secondary">Inputs changed: run the simulation again.</span>
                ) : result ? (
                  <span className="text-accent">Calculated by backend</span>
                ) : (
                  <span className="text-text-secondary">Ready to run.</span>
                )}
              </p>
              {save.isSuccess && (
                <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-ok/35 bg-ok/[0.07] px-3 py-2 text-[12px]">
                  <Badge tone="ok">Saved</Badge>
                  Run <span className="num text-accent-2">{shortId(save.data.id)}</span>, code {save.data.code_version}.
                  <RunLinks id={save.data.id} kind="pyrolysis" arrow className="ml-auto" />
                </div>
              )}
              {save.isError && <p className="text-[12px] text-error">Save failed: {save.error.message}</p>}
            </div>
          </Panel>
        </div>
      </div>
      <div className={`mt-5 transition-opacity ${stale ? "opacity-45" : ""}`}>
        {result ? (
          <PyrolysisResults r={result} />
        ) : (
          <Panel code="PYR-R" title="Results">
            <EmptyState title="No results yet">Select a characterized feedstock and run the simulation.</EmptyState>
          </Panel>
        )}
      </div>
    </div>
  );
}
