import { Play } from "lucide-react";
import { useMemo, useState } from "react";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { UnavailableAction } from "../../components/ui/Button";
import { NumberField, RangeField, Segmented } from "../../components/ui/Fields";
import { PageHeader, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { FeedstockSelect } from "../process/FeedstockSelect";
import { ModelPlan } from "../process/ModelPlan";
import { toKelvin, validateAll } from "../process/validate";

type Reactor = "fixed_bed" | "fluidized_bed";
type Key = "t0" | "tf" | "beta" | "hold" | "tauV" | "p" | "dp";

const RULES = {
  t0: { label: "Initial temperature", required: true, gt: -273.15, unit: "°C" },
  tf: { label: "Final temperature", required: true, gt: -273.15, unit: "°C" },
  beta: { label: "Heating rate", required: true, gt: 0, unit: "K/min" },
  hold: { label: "Hold time", required: true, ge: 0, unit: "min" },
  tauV: { label: "Vapour residence time", required: true, gt: 0, unit: "s" },
  p: { label: "Pressure", required: true, gt: 0, unit: "kPa" },
  dp: { label: "Particle size", required: true, gt: 0, unit: "mm" },
};

export function PyrolysisPage() {
  const [feed, setFeed] = useState("");
  const [reactor, setReactor] = useState<Reactor>("fixed_bed");
  const [v, setV] = useState<Record<Key, string>>({ t0: "25", tf: "500", beta: "10", hold: "30", tauV: "2", p: "101.325", dp: "1" });
  const set = (k: Key) => (x: string) => setV((s) => ({ ...s, [k]: x }));

  const errors = useMemo(() => {
    const e = validateAll(v, RULES);
    if (!e.tf && !e.t0 && Number(v.tf) <= Number(v.t0)) e.tf = "Must exceed the initial temperature";
    return e;
  }, [v]);
  const valid = Object.keys(errors).length === 0;

  // Pure arithmetic from the inputs (no model): duration of a linear heating ramp.
  const ramp = valid ? (Number(v.tf) - Number(v.t0)) / Number(v.beta) : null;
  const total = ramp !== null ? ramp + Number(v.hold) : null;

  return (
    <div>
      <PageHeader
        code="PYR-03 · M2"
        title="Pyrolysis simulation"
        description="Configure the pyrolysis operating conditions. The kinetic model is not implemented yet: it starts once its Model Specification (scheme, Arrhenius parameter sets, product-distribution model) is approved."
        status={<ModuleStatusBadge status="partial" milestone="M2" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Panel code="PYR-IN" title="Feed and reactor">
            <div className="grid gap-4 md:grid-cols-2">
              <FeedstockSelect value={feed} onChange={setFeed} />
              <Segmented
                label="Reactor type"
                value={reactor}
                onChange={setReactor}
                options={[
                  { value: "fixed_bed", label: "Fixed bed" },
                  { value: "fluidized_bed", label: "Fluidized bed" },
                ]}
              />
              <NumberField label="Particle size" unit="mm" value={v.dp} onChange={set("dp")} error={errors.dp} hint="Used for the thermally-thin check once the model exists" />
              <NumberField label="Pressure (absolute)" unit="kPa" value={v.p} onChange={set("p")} error={errors.p} />
            </div>
          </Panel>
          <Panel code="PYR-OP" title="Temperature programme">
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <RangeField label="Initial temperature" unit="°C" value={v.t0} onChange={set("t0")} min={0} max={200} step={1} error={errors.t0} />
              <RangeField label="Final temperature" unit="°C" value={v.tf} onChange={set("tf")} min={200} max={1000} step={5} error={errors.tf} />
              <RangeField label="Heating rate" unit="K/min" value={v.beta} onChange={set("beta")} min={1} max={1000} step={1} error={errors.beta} />
              <RangeField label="Hold time at final T" unit="min" value={v.hold} onChange={set("hold")} min={0} max={240} step={1} error={errors.hold} />
              <RangeField label="Vapour residence time" unit="s" value={v.tauV} onChange={set("tauV")} min={0.1} max={30} step={0.1} error={errors.tauV} />
            </div>
            <p className="mt-4 text-[11px] text-text-secondary">
              Slider limits are interface ranges only, not model validity limits; any physically admissible value can be typed.
            </p>
          </Panel>
          <Panel code="PYR-D" title="Derived from inputs">
            <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
              <Readout label="Final temperature" value={valid ? fmt(toKelvin(Number(v.tf)), 2) : "—"} unit="K" />
              <Readout label="Ramp duration" value={fmt(ramp, 1)} unit="min" sub="(T_f − T_0) / β" />
              <Readout label="Solid residence" value={fmt(total, 1)} unit="min" sub="ramp + hold" />
              <Readout label="Heating rate" value={valid ? fmt(Number(v.beta) / 60, 3) : "—"} unit="K/s" />
            </div>
            <p className="mt-3 text-[11px] text-text-secondary">Unit conversions and ramp arithmetic only. No yields are shown until the model is implemented.</p>
          </Panel>
        </div>
        <div className="flex flex-col gap-5">
          <Panel code="PYR-RUN" title="Simulation">
            <UnavailableAction
              label="Run pyrolysis"
              icon={<Play className="size-3.5" />}
              reason={
                !feed
                  ? "Select a feedstock. The pyrolysis model is also not implemented yet (M2), pending approval of decision D-4."
                  : "The pyrolysis model is not implemented yet (M2). It is built after its Model Specification is approved (decision D-4)."
              }
            />
          </Panel>
          <ModelPlan
            code="PYR-M"
            items={[
              { label: "Feedstock characterization", detail: "Bases, closure, elemental composition (live).", state: "done" },
              {
                label: "Kinetic scheme",
                detail: "Competitive Shafizadeh–Chin-type scheme with secondary tar cracking; published Arrhenius parameter sets.",
                state: "pending",
              },
              {
                label: "Product distribution",
                detail: "Char, oil and gas composition for elemental and energy closure (candidate: Neves et al. 2011).",
                state: "pending",
              },
              { label: "Mass and energy balances", detail: "Closure checks on every run; heat of pyrolysis from enthalpy balance.", state: "planned" },
              { label: "Literature reproduction and validation", detail: "Against published kinetic curves and independent yield data.", state: "planned" },
            ]}
            footer="Outputs planned: conversion, char / bio-oil / gas yields, vapour production, product composition where supported, energy requirement, mass and energy balance."
          />
        </div>
      </div>
    </div>
  );
}
