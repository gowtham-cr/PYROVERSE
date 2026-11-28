import { Play } from "lucide-react";
import { useMemo, useState } from "react";
import { ReactorSchematic } from "../../components/ReactorSchematic";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { UnavailableAction } from "../../components/ui/Button";
import { NumberField, RangeField, Segmented, SelectField } from "../../components/ui/Fields";
import { PageHeader, Panel } from "../../components/ui/Panel";
import { FeedstockSelect } from "../process/FeedstockSelect";
import { ModelPlan } from "../process/ModelPlan";
import { type Rule, validateAll } from "../process/validate";

type Agent = "air" | "oxygen" | "steam" | "air_steam";
type TMode = "specified" | "adiabatic";
type Key = "er" | "sb" | "t" | "p" | "feed";

const usesOxidant = (a: Agent) => a !== "steam";
const usesSteam = (a: Agent) => a === "steam" || a === "air_steam";

export function GasificationPage() {
  const [feedRun, setFeedRun] = useState("");
  const [agent, setAgent] = useState<Agent>("air");
  const [tMode, setTMode] = useState<TMode>("specified");
  const [v, setV] = useState<Record<Key, string>>({ er: "0.3", sb: "0.5", t: "800", p: "101.325", feed: "" });
  const set = (k: Key) => (x: string) => setV((s) => ({ ...s, [k]: x }));

  const rules = useMemo(() => {
    const r: Partial<Record<Key, Rule>> = {
      p: { label: "Pressure", required: true, gt: 0, unit: "kPa" },
      feed: { label: "Feed rate", gt: 0, unit: "kg/h" },
    };
    if (usesOxidant(agent)) r.er = { label: "Equivalence ratio", required: true, gt: 0 };
    if (usesSteam(agent)) r.sb = { label: "Steam-to-biomass ratio", required: true, gt: 0, unit: "kg/kg" };
    if (tMode === "specified") r.t = { label: "Temperature", required: true, gt: -273.15, unit: "°C" };
    return r;
  }, [agent, tMode]);
  const errors = useMemo(() => validateAll(v, rules), [v, rules]);
  // ER = 1 is the stoichiometric ratio for complete combustion (definition of ER).
  const erWarning = usesOxidant(agent) && !errors.er && Number(v.er) >= 1 ? "ER ≥ 1 supplies at least the stoichiometric oxidant: this is combustion, not gasification." : null;

  return (
    <div>
      <PageHeader
        code="GAS-04 · M4"
        title="Gasification simulation"
        description="Configure the downdraft gasifier. The equilibrium engine (Cantera 3.2) has passed its verification against NIST-JANAF; the gasification model itself is built once its Model Specification is approved."
        status={<ModuleStatusBadge status="partial" milestone="M4" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="GAS-IN" title="Feed and reactor">
            <div className="grid gap-4 md:grid-cols-2">
              <FeedstockSelect value={feedRun} onChange={setFeedRun} />
              <SelectField
                label="Gasifier type"
                value="downdraft"
                onChange={() => undefined}
                options={[
                  { value: "downdraft", label: "Downdraft fixed bed" },
                  { value: "updraft", label: "Updraft fixed bed (later phase)", disabled: true },
                  { value: "fluidized", label: "Fluidized bed (future extension)", disabled: true },
                ]}
              />
              <NumberField label="Biomass feed rate" unit="kg/h" value={v.feed} onChange={set("feed")} error={errors.feed} />
              <NumberField label="Pressure (absolute)" unit="kPa" value={v.p} onChange={set("p")} error={errors.p} />
            </div>
          </Panel>
          <Panel code="GAS-OP" title="Gasifying agent and conditions">
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <Segmented
                  label="Gasifying agent"
                  value={agent}
                  onChange={setAgent}
                  options={[
                    { value: "air", label: "Air" },
                    { value: "oxygen", label: "Oxygen" },
                    { value: "steam", label: "Steam" },
                    { value: "air_steam", label: "Air + steam" },
                  ]}
                />
              </div>
              {usesOxidant(agent) && (
                <RangeField
                  label="Equivalence ratio (ER)"
                  unit="—"
                  value={v.er}
                  onChange={set("er")}
                  min={0.05}
                  max={1}
                  step={0.01}
                  error={errors.er}
                  hint={erWarning ? <span className="text-warn">{erWarning}</span> : "Oxidant supplied / stoichiometric oxidant"}
                />
              )}
              {usesSteam(agent) && (
                <RangeField label="Steam-to-biomass ratio" unit="kg/kg" value={v.sb} onChange={set("sb")} min={0} max={3} step={0.05} error={errors.sb} />
              )}
              <Segmented
                label="Temperature"
                value={tMode}
                onChange={setTMode}
                options={[
                  { value: "specified", label: "Specified" },
                  { value: "adiabatic", label: "Adiabatic" },
                ]}
              />
              {tMode === "specified" ? (
                <RangeField label="Reactor temperature" unit="°C" value={v.t} onChange={set("t")} min={500} max={1300} step={5} error={errors.t} />
              ) : (
                <p className="self-end text-[11.5px] text-text-secondary">Temperature will be calculated from the energy balance.</p>
              )}
            </div>
            <p className="mt-4 text-[11px] text-text-secondary">
              Slider limits are interface ranges only. Gas composition will be reported with explicit basis (dry/wet, N₂ included or
              free) and fraction type (mol, mass).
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
                  <Badge>Conceptual</Badge> The 0-D equilibrium model will not resolve zones; the 1-D zone model will.
                </li>
              </ul>
            </div>
          </Panel>
        </div>
        <div className="flex flex-col gap-5">
          <Panel code="GAS-RUN" title="Simulation">
            <UnavailableAction
              label="Run equilibrium"
              icon={<Play className="size-3.5" />}
              reason="The gasification model is not implemented yet (M4). It is built after its Model Specification is approved."
            />
          </Panel>
          <ModelPlan
            code="GAS-M"
            items={[
              { label: "Equilibrium engine", detail: "Cantera 3.2 verified against NIST-JANAF on Windows and Linux.", state: "done" },
              { label: "0-D equilibrium model", detail: "Gibbs minimization with solid carbon; stoichiometric cross-check.", state: "pending" },
              { label: "1-D downdraft zone model", detail: "Drying, pyrolysis, oxidation and reduction kinetics along the bed.", state: "planned" },
              { label: "Experimental validation", detail: "Independent downdraft data (candidate: Jayah et al. 2003).", state: "planned" },
            ]}
            footer="Outputs planned: H₂, CO, CH₄, CO₂, syngas yield, heating value, carbon conversion, cold gas efficiency, residual char, mass and energy balances. Tar: not estimated by equilibrium."
          />
        </div>
      </div>
    </div>
  );
}
