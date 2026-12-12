import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api, type FieldErrors } from "../../api/client";
import { Detail } from "../../components/Detail";
import { ReactorSchematic } from "../../components/ReactorSchematic";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, RangeField, Segmented, SelectField, TextField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { shortId } from "../history/RunTable";
import { RunLinks } from "../history/RunLinks";
import { FeedstockSelect } from "../process/FeedstockSelect";
import { ModelPlan } from "../process/ModelPlan";
import { GasificationResults } from "./GasificationResults";
import { type Agent, buildRequest, EMPTY_FORM, type GasificationForm, type TMode, usesOxidant, usesSteam } from "./model";

type TextKey = Exclude<keyof GasificationForm, "agent" | "temperature_mode" | "feed_rate_basis">;

export function GasificationPage() {
  const [params] = useSearchParams();
  const initialFeed = params.get("feed") ?? "";
  const [form, setForm] = useState<GasificationForm>(() => ({ ...EMPTY_FORM, feed_run_id: initialFeed }));
  useEffect(() => {
    if (initialFeed) setForm((f) => (f.feed_run_id === initialFeed ? f : { ...f, feed_run_id: initialFeed }));
  }, [initialFeed]);
  const qc = useQueryClient();
  const set = (k: TextKey) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const built = useMemo(() => buildRequest(form), [form]);
  const sim = useMutation({ mutationFn: api.simulateGasification });
  const save = useMutation({
    mutationFn: api.saveGasificationRun,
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
  // ER = 1 is the stoichiometric ratio for complete combustion (definition of ER).
  const erWarning =
    usesOxidant(form.agent) && !e("equivalence_ratio") && Number(form.equivalence_ratio) >= 1
      ? "ER ≥ 1 supplies at least the stoichiometric oxidant: this is combustion, not gasification."
      : null;

  return (
    <div>
      <PageHeader
        code="GAS-04 · M4"
        title="Gasification simulation"
        description="0-D thermodynamic-equilibrium gasification (Gibbs minimization of H₂, CO, CO₂, CH₄, H₂O, N₂, O₂ and solid carbon) for a characterized feed, with gas yield, heating value, carbon conversion, cold gas efficiency and mass and energy balances. Equilibrium is an idealised limit: real gasifiers produce more CH₄, tar and char."
        status={<ModuleStatusBadge status="live" milestone="M4" />}
      />
      <Detail tag="explanation">
        <div className="panel mb-5 border-accent-2/35 bg-accent-2/5 px-4 py-3 text-[12px] leading-relaxed text-text-secondary">
          <strong className="text-text-primary">Student guide — Equivalence ratio (ER) &amp; syngas quality:</strong>{" "}
          Gasification supplies only 20–35 % of the oxygen needed for full combustion (ER = 0.20–0.35). Increasing ER
          raises temperature and carbon conversion, but too much oxygen burns CO and H₂ into CO₂ and H₂O, lowering
          syngas heating value and cold gas efficiency. Adding steam boosts H₂ through the water-gas shift reaction.
        </div>
      </Detail>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="GAS-IN" title="Feed and reactor">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <FeedstockSelect value={form.feed_run_id} onChange={(v) => setForm((f) => ({ ...f, feed_run_id: v }))} />
                {e("feed_run_id") && <span className="text-[11.5px] text-error">{e("feed_run_id")}</span>}
              </div>
              <TextField label="Run name" value={form.name} onChange={set("name")} placeholder="Gasification run" />
              <SelectField
                label="Gasifier type"
                value="downdraft"
                onChange={() => undefined}
                hint="The 0-D equilibrium model does not resolve reactor type or zones."
                options={[
                  { value: "downdraft", label: "Downdraft fixed bed" },
                  { value: "updraft", label: "Updraft fixed bed (later phase)", disabled: true },
                  { value: "fluidized", label: "Fluidized bed (future extension)", disabled: true },
                ]}
              />
              <NumberField label="Pressure (absolute)" unit="kPa" value={form.pressure_kpa} onChange={set("pressure_kpa")} error={e("pressure_kpa")} />
              <NumberField label="Biomass feed rate" unit={`kg/h ${form.feed_rate_basis}`} value={form.feed_rate_kg_h} onChange={set("feed_rate_kg_h")} error={e("feed_rate_kg_h")} hint="Optional; results are also per kg dry fuel" />
              <Segmented
                label="Feed rate basis"
                value={form.feed_rate_basis}
                onChange={(v) => setForm((f) => ({ ...f, feed_rate_basis: v }))}
                options={[
                  { value: "ar", label: "As-received" },
                  { value: "db", label: "Dry" },
                ]}
              />
            </div>
            {e("feed_rate_basis") && <p className="mt-3 text-[11.5px] text-error">{e("feed_rate_basis")}</p>}
          </Panel>
          <Panel code="GAS-OP" title="Gasifying agent and conditions">
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <Segmented<Agent>
                  label="Gasifying agent"
                  value={form.agent}
                  onChange={(v) => setForm((f) => ({ ...f, agent: v }))}
                  options={[
                    { value: "air", label: "Air" },
                    { value: "oxygen", label: "Oxygen" },
                    { value: "steam", label: "Steam" },
                    { value: "air_steam", label: "Air + steam" },
                  ]}
                />
              </div>
              {usesOxidant(form.agent) && (
                <RangeField
                  label="Equivalence ratio (ER)"
                  unit="—"
                  value={form.equivalence_ratio}
                  onChange={set("equivalence_ratio")}
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  error={e("equivalence_ratio")}
                  hint={erWarning ? <span className="text-warn">{erWarning}</span> : "O₂ supplied / O₂ for complete combustion"}
                />
              )}
              {usesSteam(form.agent) && (
                <RangeField label="Steam-to-biomass ratio" unit="kg/kg dry" value={form.steam_to_biomass} onChange={set("steam_to_biomass")} min={0.05} max={3} step={0.05} error={e("steam_to_biomass")} />
              )}
              <Segmented<TMode>
                label="Temperature"
                value={form.temperature_mode}
                onChange={(v) => setForm((f) => ({ ...f, temperature_mode: v }))}
                options={[
                  { value: "specified", label: "Specified" },
                  { value: "adiabatic", label: "Adiabatic" },
                ]}
              />
              {form.temperature_mode === "specified" ? (
                <RangeField label="Reactor temperature" unit="°C" value={form.temperature_c} onChange={set("temperature_c")} min={600} max={1200} step={5} error={e("temperature_c")} />
              ) : (
                <p className="self-end text-[11.5px] text-text-secondary">
                  Temperature from the energy balance with no heat loss (needs the feed HHV).
                  {e("temperature_mode") && <span className="mt-1 block text-error">{e("temperature_mode")}</span>}
                </p>
              )}
              {usesOxidant(form.agent) && (
                <NumberField label={form.agent === "oxygen" ? "Oxygen inlet temperature" : "Air inlet temperature"} unit="°C" value={form.agent_temperature_c} onChange={set("agent_temperature_c")} error={e("agent_temperature_c")} />
              )}
              {usesSteam(form.agent) && (
                <NumberField label="Steam inlet temperature" unit="°C" value={form.steam_temperature_c} onChange={set("steam_temperature_c")} error={e("steam_temperature_c")} />
              )}
              <NumberField label="Ash heat capacity" unit="kJ/(kg K)" value={form.ash_cp_kj_kg_k} onChange={set("ash_cp_kj_kg_k")} error={e("ash_cp_kj_kg_k")} hint="Optional; otherwise ash sensible heat is excluded (stated)" />
            </div>
            <p className="mt-4 text-[11px] text-text-secondary">
              Verified temperature range 600–1200 °C (thermodynamic data within 2 kJ/mol of NIST-JANAF). Slider limits follow it;
              typed values outside it are refused by the model.
            </p>
          </Panel>
          <Panel code="GAS-S" title="Reactor zones (downdraft)">
            <div className="grid items-center gap-4 md:grid-cols-[1fr_1fr]">
              <ReactorSchematic className="h-[280px] w-full" />
              <ul className="flex flex-col gap-2 text-[12px] text-text-secondary">
                <li>
                  <span className="text-zone-drying">Drying</span> — moisture evaporates from the incoming biomass.
                </li>
                <li>
                  <span className="text-zone-pyrolysis">Pyrolysis</span> — volatiles are released, leaving char.
                </li>
                <li>
                  <span className="text-zone-oxidation">Oxidation</span> — part of the fuel burns with the agent supplied at the
                  throat, providing heat.
                </li>
                <li>
                  <span className="text-zone-reduction">Reduction</span> — char reacts with CO₂ and H₂O to form CO and H₂.
                </li>
                <li className="pt-1">
                  <Badge>Conceptual</Badge> The 0-D equilibrium model does not resolve zones; the 1-D zone model will.
                </li>
              </ul>
            </div>
          </Panel>
        </div>
        <div className="flex flex-col gap-5 xl:sticky xl:top-0">
          <Panel code="GAS-RUN" title="Simulation">
            <div className="flex flex-col gap-3">
              <Button variant="primary" icon={<Play className="size-3.5" />} loading={sim.isPending} disabled={!built.ok} onClick={() => built.ok && sim.mutate(built.request)}>
                {sim.isPending ? "Solving…" : "Run equilibrium"}
              </Button>
              <Button variant="ghost" icon={<Save className="size-3.5" />} loading={save.isPending} disabled={!result || stale || !built.ok} onClick={() => built.ok && save.mutate(built.request)}>
                Save run
              </Button>
              <p aria-live="polite" className="text-[12px]">
                {!built.ok ? (
                  <span className="text-text-secondary">{built.errors.feed_run_id ?? "Complete the highlighted inputs."}</span>
                ) : sim.isError ? (
                  <span className="text-error">{sim.error.message}</span>
                ) : stale ? (
                  <span className="text-text-secondary">Inputs changed: run again.</span>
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
                  <RunLinks id={save.data.id} kind="gasification" arrow className="ml-auto" />
                </div>
              )}
              {save.isError && <p className="text-[12px] text-error">Save failed: {save.error.message}</p>}
            </div>
          </Panel>
          <ModelPlan
            code="GAS-M"
            items={[
              { label: "Equilibrium engine", detail: "Cantera 3.2 NASA data verified against NIST-JANAF (ΔrG°, ΔrH° within 2 kJ/mol to 1500 K).", state: "done" },
              { label: "0-D equilibrium model", detail: "Gas + solid carbon; carbon-activity method cross-checked with the multiphase Gibbs solver.", state: "done" },
              { label: "1-D downdraft zone model", detail: "Drying, pyrolysis, oxidation and reduction kinetics along the bed.", state: "planned" },
              { label: "Experimental validation", detail: "Independent downdraft data (candidate: Jayah et al. 2003, decision D-7).", state: "planned" },
            ]}
            footer="Tar, higher hydrocarbons, NH₃ and sulfur species are not modelled by this equilibrium baseline."
          />
        </div>
      </div>
      <div className={`mt-5 transition-opacity ${stale ? "opacity-45" : ""}`}>
        {result ? (
          <GasificationResults r={result} />
        ) : (
          <Panel code="GAS-R" title="Results">
            <EmptyState title="No results yet">Select a characterized feedstock and run the equilibrium.</EmptyState>
          </Panel>
        )}
      </div>
    </div>
  );
}
