import { Pause, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Segmented } from "../../components/ui/Fields";
import { PageHeader, Panel } from "../../components/ui/Panel";
import { type CameraPreset, ReactorScene, ZONES, type ZoneKey } from "./ReactorScene";

const ZONE_TEXT: Record<ZoneKey, string> = {
  drying: "Incoming biomass loses its moisture as it is heated by the gas and solids below.",
  pyrolysis: "Dried biomass decomposes thermally, releasing volatiles (gas and tar vapours) and leaving char.",
  oxidation: "The gasifying agent enters through the throat nozzles; part of the volatiles and char burn, supplying heat for the other zones.",
  reduction: "Hot char reacts with CO₂ and H₂O (Boudouard and water–gas reactions) to form CO and H₂. Gas leaves below the grate.",
};

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1 text-[12.5px]">
      <span className="text-text-secondary">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-4 w-8 rounded-xs border transition-colors duration-(--duration-fast) hover:border-accent-2 ${checked ? "border-accent bg-accent/30" : "border-border-strong/60 bg-inset"}`}
      >
        <span className={`absolute top-0.5 size-2.5 rounded-xs transition-all duration-(--duration-fast) ${checked ? "left-[18px] bg-accent" : "left-0.5 bg-text-secondary"}`} />
      </button>
    </label>
  );
}

export function TwinPage() {
  const [cutaway, setCutaway] = useState(true);
  const [labels, setLabels] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [preset, setPreset] = useState<CameraPreset>("iso");
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<ZoneKey | null>(null);
  const zone = ZONES.find((z) => z.key === selected);

  return (
    <div>
      <PageHeader
        code="DTW-06 · M6"
        title="Digital Twin — downdraft gasifier"
        description="Interactive 3D reactor. In this version the geometry and zones are conceptual: there are no simulation results to drive temperature fields or particle flows yet, so none are shown."
        status={<ModuleStatusBadge status="partial" milestone="M6" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_320px]">
        <section className="panel relative h-[620px] overflow-hidden">
          <ReactorScene cutaway={cutaway} showLabels={labels} autoRotate={autoRotate} preset={preset} presetNonce={nonce} selected={selected} onSelect={setSelected} />
          <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5">
            <Badge tone="warn">Conceptual geometry · not to scale</Badge>
            <Badge>No simulation data · zone colours are identities, not temperatures</Badge>
          </div>
          <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-3 rounded-sm border border-border bg-panel/85 px-3 py-2 backdrop-blur">
            <Button size="sm" variant="secondary" disabled icon={<Play className="size-3" />} title="Playback needs a simulation timeline (M4/M6)">
              Play
            </Button>
            <Button size="sm" variant="secondary" disabled icon={<Pause className="size-3" />} title="Playback needs a simulation timeline (M4/M6)">
              Pause
            </Button>
            <div className="num flex items-center gap-2 text-[11px] text-text-secondary">
              <span>Speed</span>
              <select disabled aria-label="Playback speed" className="h-6 rounded-sm border border-border bg-inset px-1 text-[11px] opacity-50">
                <option>1×</option>
              </select>
            </div>
            <span className="text-[11px] text-text-secondary">Playback is disabled until a gasification run produces a timeline.</span>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              icon={<RotateCcw className="size-3" />}
              onClick={() => {
                setPreset("iso");
                setNonce((n) => n + 1);
                setSelected(null);
                setAutoRotate(false);
              }}
            >
              Reset view
            </Button>
          </div>
        </section>
        <div className="flex flex-col gap-5">
          <Panel code="DTW-CAM" title="View">
            <div className="flex flex-col gap-3">
              <Segmented
                label="Camera"
                value={preset}
                onChange={(p) => {
                  setPreset(p);
                  setNonce((n) => n + 1);
                }}
                options={[
                  { value: "iso", label: "Iso" },
                  { value: "front", label: "Front" },
                  { value: "section", label: "Section" },
                  { value: "top", label: "Top" },
                ]}
              />
              <Toggle label="Cutaway section" checked={cutaway} onChange={setCutaway} />
              <Toggle label="Zone labels" checked={labels} onChange={setLabels} />
              <Toggle label="Auto-rotate" checked={autoRotate} onChange={setAutoRotate} />
              <p className="text-[11px] text-text-secondary">Drag to orbit, right-drag to pan, scroll to zoom. Click a zone to inspect it.</p>
            </div>
          </Panel>
          <Panel code="DTW-INS" title="Inspector">
            {zone ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="size-2.5" style={{ background: zone.color }} aria-hidden />
                  <span className="text-[14px] font-medium">{zone.label} zone</span>
                </div>
                <p className="text-[12.5px] leading-relaxed text-text-secondary">{ZONE_TEXT[zone.key]}</p>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
                  <dt className="label">Temperature</dt>
                  <dd className="text-text-secondary">not simulated</dd>
                  <dt className="label">Composition</dt>
                  <dd className="text-text-secondary">not simulated</dd>
                  <dt className="label">Boundaries</dt>
                  <dd className="text-text-secondary">conceptual</dd>
                </dl>
              </div>
            ) : (
              <p className="text-[12.5px] text-text-secondary">Select a zone in the 3D view or its label.</p>
            )}
          </Panel>
          <Panel code="DTW-PLAN" title="What will drive this view">
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] text-text-secondary">
              <li>Zone boundaries and axial temperature profile from the 1-D zone model (M4).</li>
              <li>Solid and gas velocities for synchronized particle flow.</li>
              <li>Geometry from the scale-up module.</li>
              <li>Each element badged as simulated spatial result or conceptual representation.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
