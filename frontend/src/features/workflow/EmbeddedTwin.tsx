import { useQuery } from "@tanstack/react-query";
import { ExternalLink, RotateCcw } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import {
  plantState,
  type Selection,
  type ViewCommand,
  VIEW_PRESETS,
  type ViewPreset,
} from "../twin/plant/plantModel";
import { TwinSceneBoundary } from "../twin/TwinSceneBoundary";

const PlantScene = lazy(() => import("../twin/PlantScene").then((m) => ({ default: m.PlantScene })));

export function EmbeddedTwin({ runId }: { runId: string | null }) {
  const twin = useQuery({
    queryKey: ["twin", runId],
    queryFn: () => api.twin(runId!),
    enabled: !!runId,
    retry: false,
  });

  const [labels, setLabels] = useState(true);
  const [cutaway, setCutaway] = useState(true);
  const [animate, setAnimate] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [command, setCommand] = useState<ViewCommand | null>(null);
  const [seq, setSeq] = useState(0);

  const send = (preset: ViewPreset) => {
    const next = seq + 1;
    setSeq(next);
    setCommand({ nonce: next, type: "preset", preset });
  };

  const units = useMemo(() => twin.data?.units ?? [], [twin.data]);
  const plant = useMemo(() => plantState(units, twin.data?.streams ?? null, "all"), [units, twin.data]);

  if (!runId) {
    return (
      <Panel code="WFL-M6" title="M6 — 3D Digital Twin">
        <EmptyState title="No 3D Digital Twin run available">
          A completed pyrolysis, gasification, or flowsheet simulation is required to drive the 3D plant visualization.
        </EmptyState>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Panel
        code="WFL-M6"
        title="M6 — Interactive 3D Biomass Plant Digital Twin"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {twin.data && (
              <Badge tone={twin.data.checks_passed ? "ok" : "warn"}>
                Route {twin.data.route} · {twin.data.checks_passed ? "M5 balances closed" : "Review balances"}
              </Badge>
            )}
            <Link
              to={`/twin?run=${encodeURIComponent(runId)}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-2.5 text-[11.5px] font-medium hover:border-accent-2 hover:text-accent-2"
            >
              Open full 3D workspace <ExternalLink className="size-3" />
            </Link>
          </div>
        }
      >
        <p className="mb-3 text-[12px] text-text-secondary">
          Driven solely by saved simulation results from this workflow (units coloured by computed temperature; particle
          density proportional to computed stream mass flow). No simulated live telemetry is fabricated.
        </p>

        {twin.isPending && <p className="py-8 text-center text-[13px] text-text-secondary">Loading 3D plant state…</p>}
        {twin.isError && <p className="text-[12.5px] text-error">Could not load Digital Twin state: {twin.error.message}</p>}

        {twin.data && (
          <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
            <div className="relative h-[460px] overflow-hidden rounded-md border border-border bg-inset" data-testid="workflow-twin-scene">
              <TwinSceneBoundary fallbackTitle="3D plant preview unavailable without WebGL">
                <Suspense fallback={<div className="label p-6">Loading 3D plant…</div>}>
                  <PlantScene
                    units={units}
                    streams={twin.data.streams}
                    preview="all"
                    scale={twin.data.temperature_scale_c}
                    playbackTemperature={{}}
                    showLabels={labels}
                    showZones={false}
                    cutaway={cutaway}
                    animate={animate}
                    autoRotate={false}
                    quality="balanced"
                    command={command}
                    selection={selection}
                    onSelect={setSelection}
                  />
                </Suspense>
              </TwinSceneBoundary>
              <div className="glass absolute top-2.5 right-2.5 flex flex-wrap items-center gap-1 px-1.5 py-1">
                {VIEW_PRESETS.slice(0, 4).map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    onClick={() => send(v.value as ViewPreset)}
                    className="rounded px-1.5 py-0.5 text-[11px] text-text-secondary hover:bg-raised hover:text-text-primary"
                  >
                    {v.label}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Reset camera"
                  onClick={() => send(VIEW_PRESETS[0]!.value as ViewPreset)}
                  className="rounded p-1 text-text-secondary hover:bg-raised hover:text-text-primary"
                >
                  <RotateCcw className="size-3" />
                </button>
              </div>
              <div className="glass absolute bottom-2.5 left-2.5 flex flex-wrap gap-2 px-2.5 py-1.5 text-[11px]">
                <Button size="sm" variant={labels ? "secondary" : "ghost"} onClick={() => setLabels((v) => !v)}>
                  Labels: {labels ? "On" : "Off"}
                </Button>
                <Button size="sm" variant={cutaway ? "secondary" : "ghost"} onClick={() => setCutaway((v) => !v)}>
                  Cutaway: {cutaway ? "On" : "Off"}
                </Button>
                <Button size="sm" variant={animate ? "secondary" : "ghost"} onClick={() => setAnimate((v) => !v)}>
                  Flow: {animate ? "On" : "Off"}
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="rounded-md border border-border bg-inset/70 p-3">
                <div className="label mb-2">Modelled equipment readouts</div>
                <div className="flex flex-col gap-2 text-[12px]">
                  {units.map((u) => (
                    <div key={u.id} className="rounded border border-border/70 bg-panel/70 px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-text-primary">
                          <span className="num text-accent">{u.id}</span> {u.name}
                        </span>
                        <Badge tone={u.passed ? "ok" : "warn"}>{u.passed ? "Closed" : "Check"}</Badge>
                      </div>
                      <div className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-text-secondary">
                        <span>T: {u.temperature_c !== null ? `${fmt(u.temperature_c, 1)} °C` : "—"}</span>
                        <span>Q: {u.heat_kw !== null ? `${fmt(u.heat_kw, 2)} kW` : "—"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-md border border-border bg-inset/70 p-3">
                <div className="label mb-2">Plant stream outputs ({twin.data.streams.length})</div>
                <ul className="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto text-[11.5px]">
                  {twin.data.streams.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 border-b border-border/40 pb-1 last:border-0">
                      <span className="truncate text-text-secondary">
                        <span className="num text-accent-2">{s.id}</span> {s.name}
                      </span>
                      <span className="num whitespace-nowrap text-text-primary">
                        {fmt(s.mass_kg_h, 1)} kg/h · {fmt(s.temperature_c, 0)} °C
                      </span>
                    </li>
                  ))}
                </ul>
                {plant.unmatched.length > 0 && (
                  <p className="mt-2 text-[11px] text-text-secondary">Unmapped 3D segments: {plant.unmatched.join(", ")}</p>
                )}
              </div>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
