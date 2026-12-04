import { useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { Pause, Play, RotateCcw } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api, type TwinTimeline, type TwinWhatIfOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Segmented, SelectField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { AUDITABLE_KINDS, KIND_LABEL } from "../calc/calcModel";
import { shortId } from "../history/RunTable";
import type { Selection } from "./PlantScene";
import { type CameraPreset, ReactorScene, ZONES, type ZoneKey } from "./ReactorScene";
import { TwinAnalysis } from "./TwinAnalysis";
import { INFERNO, PLAYBACK_SPEEDS, sampleTimeline, STREAM_COLOR } from "./twinModel";
import { isWhatIf, type TwinState } from "./whatIfModel";

const PlantScene = lazy(() => import("./PlantScene").then((m) => ({ default: m.PlantScene })));

const ZONE_TEXT: Record<ZoneKey, string> = {
  drying: "Incoming biomass loses its moisture as it is heated by the gas and solids below.",
  pyrolysis: "Dried biomass decomposes thermally, releasing volatiles (gas and tar vapours) and leaving char.",
  oxidation: "The gasifying agent enters through the throat nozzles; part of the volatiles and char burn, supplying heat for the other zones.",
  reduction: "Hot char reacts with CO₂ and H₂O (Boudouard and water–gas reactions) to form CO and H₂. Gas leaves below the grate.",
};
const FRACTION_LABEL: Record<string, string> = { wood: "Unconverted (wood)", gas: "Gas", tar: "Tar", char: "Char" };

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
        className={`relative h-4 w-8 rounded-full border transition-[border-color,background-color,box-shadow] duration-(--duration-fast) hover:border-accent-2 ${checked ? "border-accent bg-accent/30 shadow-[0_0_10px_-3px_var(--color-accent)]" : "border-border-strong/60 bg-inset"}`}
      >
        <span className={`absolute top-0.5 size-2.5 rounded-full transition-all duration-(--duration-fast) ${checked ? "left-[18px] bg-accent-strong" : "left-0.5 bg-text-secondary"}`} />
      </button>
    </label>
  );
}

function RunPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const runs = useQuery({
    queryKey: ["runs", "auditable"],
    queryFn: async () => (await api.allRuns()).filter((r) => (AUDITABLE_KINDS as readonly string[]).includes(r.kind)),
    retry: false,
  });
  return (
    <SelectField
      label="Saved run shown in the twin"
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: runs.isPending ? "Loading…" : "None: conceptual gasifier only" },
        ...(runs.data ?? []).map((r) => ({ value: r.id, label: `${r.name} · ${KIND_LABEL[r.kind] ?? r.kind} · ${shortId(r.id)}` })),
      ]}
    />
  );
}

/** The stand-alone conceptual gasifier (no run selected): unchanged from the first version of the page. */
function ConceptualView() {
  const [cutaway, setCutaway] = useState(true);
  const [labels, setLabels] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [preset, setPreset] = useState<CameraPreset>("iso");
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<ZoneKey | null>(null);
  const zone = ZONES.find((z) => z.key === selected);
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_320px]">
      <section className="panel relative h-[620px] overflow-hidden">
        <ReactorScene cutaway={cutaway} showLabels={labels} autoRotate={autoRotate} preset={preset} presetNonce={nonce} selected={selected} onSelect={setSelected} />
        <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5">
          <Badge tone="warn">Conceptual geometry · not to scale</Badge>
          <Badge>No simulation data · zone colours are identities, not temperatures</Badge>
        </div>
        <div className="glass absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-3 px-3 py-2">
          <span className="text-[11px] text-text-secondary">Select a saved run to drive the twin with its computed results.</span>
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
      </div>
    </div>
  );
}

function ColourBar({ scale }: { scale: readonly [number, number] }) {
  const ticks = [scale[0], 300, 600, 900, scale[1]];
  return (
    <div className="glass pointer-events-none flex flex-col gap-1 px-2.5 py-2" aria-label="Temperature colour scale">
      <span className="label">Unit temperature (°C)</span>
      <div className="h-2.5 w-52" style={{ background: `linear-gradient(to right, ${INFERNO.join(", ")})` }} />
      <div className="num relative h-3 w-52 text-[10px] text-text-secondary">
        {ticks.map((t) => (
          <span key={t} className="absolute -translate-x-1/2" style={{ left: `${((t - scale[0]) / (scale[1] - scale[0])) * 100}%` }}>
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

function timelineOption(tl: TwinTimeline, t: number): EChartsCoreOption {
  return {
    tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? v.toFixed(2) : String(v)) },
    legend: { top: 0, textStyle: { color: CHART_CHROME.text, fontSize: 11 } },
    grid: { left: 48, right: 56, top: 30, bottom: 36 },
    xAxis: { type: "value", name: "Residence time (min)", nameLocation: "middle", nameGap: 24, min: 0, max: tl.t_min[tl.t_min.length - 1] },
    yAxis: [
      { type: "value", name: "% of daf feed", min: 0, max: 100 },
      { type: "value", name: "°C", position: "right", splitLine: { show: false } },
    ],
    series: [
      ...Object.entries(tl.fractions).map(([k, v], i) => ({
        type: "line",
        name: FRACTION_LABEL[k] ?? k,
        showSymbol: false,
        data: tl.t_min.map((x, j) => [x, 100 * v[j]!]),
        ...(i === 0 ? { markLine: { silent: true, symbol: "none", lineStyle: { color: "#22d3ee", width: 1.5 }, label: { show: false }, data: [{ xAxis: t }] } } : {}),
      })),
      { type: "line", name: "Temperature", yAxisIndex: 1, showSymbol: false, color: CHART_CHROME.strong, lineStyle: { type: "dashed", color: CHART_CHROME.strong }, data: tl.t_min.map((x, j) => [x, tl.temperature_c[j]!]) },
    ],
  };
}

function Inspector({ twin, selection, onSelect, playbackT }: { twin: TwinState; selection: Selection; onSelect: (s: Selection) => void; playbackT: number | null }) {
  const unit = selection?.kind === "unit" ? twin.units.find((u) => u.id === selection.id) : undefined;
  const stream = selection?.kind === "stream" ? twin.streams.find((s) => s.id === selection.id) : undefined;
  const streamLink = (id: string) => {
    const s = twin.streams.find((x) => x.id === id);
    return (
      <button key={id} type="button" className="text-left hover:text-accent-2" onClick={() => onSelect({ kind: "stream", id })}>
        <span className="num text-accent">{id}</span> {s ? `${fmt(s.mass_kg_h, 2)} kg/h · ${fmt(s.temperature_c, 0)} °C` : ""}
      </button>
    );
  };
  if (unit) {
    return (
      <div className="flex flex-col gap-2" data-testid="twin-inspector">
        <div className="flex items-center gap-2">
          <span className="num text-accent">{unit.id}</span>
          <span className="text-[14px] font-medium">{unit.name}</span>
        </div>
        <Badge>Conceptual 0-D unit · drawn uniformly</Badge>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-text-secondary">Outlet temperature</dt>
          <dd className="num">{unit.temperature_c === null ? "—" : `${fmt(unit.temperature_c, 1)} °C`}</dd>
          {unit.id === "R-201" && playbackT !== null && (
            <>
              <dt className="text-text-secondary">Playback temperature</dt>
              <dd className="num text-accent-2">{fmt(playbackT, 1)} °C</dd>
            </>
          )}
          <dt className="text-text-secondary">Heat supplied</dt>
          <dd className="num">{unit.heat_kw === null ? "unknown" : `${fmt(unit.heat_kw, 3)} kW`}</dd>
          {unit.metrics.map((m) => (
            <div key={m.label} className="contents">
              <dt className="text-text-secondary">{m.label}</dt>
              <dd className="num">{m.text ?? (m.value === null || m.value === undefined ? "—" : `${fmt(m.value, 3)} ${m.unit}`)}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-text-secondary">
          <Badge tone={unit.passed ? "ok" : "error"}>{unit.passed ? "Balances close" : "Balance fails"}</Badge>
          mass {unit.mass_residual.toExponential(1)} · elements {unit.element_residual === null ? "n/a" : unit.element_residual.toExponential(1)} · energy{" "}
          {unit.energy_residual === null ? "n/a" : unit.energy_residual.toExponential(1)}
        </div>
        <div className="mt-1 flex flex-col gap-0.5 text-[12px]">
          <span className="label">Inlets</span>
          {unit.inlets.map(streamLink)}
          <span className="label mt-1">Outlets</span>
          {unit.outlets.map(streamLink)}
        </div>
      </div>
    );
  }
  if (stream) {
    return (
      <div className="flex flex-col gap-2" data-testid="twin-inspector">
        <div className="flex items-center gap-2">
          <span className="size-2.5" style={{ background: STREAM_COLOR[stream.kind] }} aria-hidden />
          <span className="num text-accent">{stream.id}</span>
          <span className="text-[14px] font-medium">{stream.name}</span>
        </div>
        <p className="text-[12px] text-text-secondary">
          {stream.source} → {stream.target} · {stream.kind}
        </p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-text-secondary">Mass flow</dt>
          <dd className="num">{fmt(stream.mass_kg_h, 3)} kg/h</dd>
          <dt className="text-text-secondary">Temperature</dt>
          <dd className="num">{fmt(stream.temperature_c, 1)} °C</dd>
          <dt className="text-text-secondary">Energy (HHV + sensible)</dt>
          <dd className="num">{stream.energy_kw === null ? "unknown" : `${fmt(stream.energy_kw, 2)} kW`}</dd>
          {Object.entries(stream.components_kg_h).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-text-secondary">{k}</dt>
              <dd className="num">{fmt(v, 3)} kg/h</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return <p className="text-[12.5px] text-text-secondary">Select a unit or a line in the 3D view, or in the equipment list.</p>;
}

function PlantTwin({ twin }: { twin: TwinState }) {
  const stateKey = isWhatIf(twin) ? `what-if:${JSON.stringify(twin.request)}` : twin.run_id;
  const tl = twin.timeline;
  const tEnd = tl ? tl.t_min[tl.t_min.length - 1]! : 0;
  const [t, setT] = useState(tEnd);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(300);
  const [labels, setLabels] = useState(true);
  const [zones, setZones] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [selection, setSelection] = useState<Selection>(null);
  const last = useRef<number | null>(null);

  useEffect(() => {
    setT(tEnd);
    setPlaying(false);
    setSelection(null);
  }, [stateKey, tEnd]);

  // Model time advanced by the loop itself, so frames that arrive before React re-renders lose no time.
  const tRef = useRef(t);
  if (!playing) tRef.current = t;
  useEffect(() => {
    if (!playing || !tl) return;
    let raf = 0;
    const step = (now: number) => {
      const dt = last.current === null ? 0 : (now - last.current) / 1000;
      last.current = now;
      const next = Math.min(tEnd, tRef.current + (dt * speed) / 60); // model minutes per real second = speed / 60
      tRef.current = next;
      setT(next);
      if (next >= tEnd) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      last.current = null;
    };
  }, [playing, speed, tl, tEnd]);

  const sample = tl ? sampleTimeline(tl, t) : null;
  const playbackT = sample?.temperature_c;
  const playbackTemperature = useMemo(() => {
    const m: Record<string, number> = {};
    if (playbackT !== undefined) m["R-201"] = playbackT;
    return m;
  }, [playbackT]);
  const chartT = Math.round(t * 2) / 2;
  const option = useMemo(() => (tl ? timelineOption(tl, chartT) : null), [tl, chartT]);

  return (
    <>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_320px]">
        <section className="panel relative h-[620px] overflow-hidden" data-testid="plant-twin">
          <Suspense fallback={<div className="label p-6">Loading 3D view…</div>}>
            <PlantScene
              units={twin.units}
              streams={twin.streams}
              scale={twin.temperature_scale_c}
              playbackTemperature={playbackTemperature}
              showLabels={labels}
              showZones={zones}
              autoRotate={autoRotate}
              resetNonce={nonce}
              selection={selection}
              onSelect={setSelection}
            />
          </Suspense>
          <div className="pointer-events-none absolute top-3 left-3 flex max-w-[60%] flex-col items-start gap-1.5">
            {twin.representation.map((r) => (
              <Badge key={r.badge} tone={r.element === "Geometry" ? "warn" : "neutral"} title={r.text}>
                {r.badge}
              </Badge>
            ))}
          </div>
          <div className="absolute top-3 right-3">
            <ColourBar scale={twin.temperature_scale_c} />
          </div>
          <div className="glass absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-3 px-3 py-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!tl || playing}
              icon={<Play className="size-3" />}
              onClick={() => {
                if (t >= tEnd) setT(0);
                setPlaying(true);
              }}
            >
              Play
            </Button>
            <Button size="sm" variant="secondary" disabled={!tl || !playing} icon={<Pause className="size-3" />} onClick={() => setPlaying(false)}>
              Pause
            </Button>
            <label className="num flex items-center gap-2 text-[11px] text-text-secondary">
              Speed
              <select
                aria-label="Playback speed"
                disabled={!tl}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="h-6 rounded-md border border-border-strong/50 bg-inset/80 px-1 text-[11px] disabled:opacity-50"
              >
                {PLAYBACK_SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}× model time
                  </option>
                ))}
              </select>
            </label>
            {tl && sample ? (
              <>
                <input
                  type="range"
                  aria-label="Playback time"
                  min={0}
                  max={tEnd}
                  step={0.1}
                  value={t}
                  onChange={(e) => {
                    setPlaying(false);
                    setT(Number(e.target.value));
                  }}
                  className="min-w-40 flex-1 accent-[var(--color-accent-2)]"
                />
                <span className="num text-[11px] text-text-primary" aria-live="off">
                  R-201 · t {fmt(sample.t, 1)} / {fmt(tEnd, 1)} min · {fmt(sample.temperature_c, 1)} °C · converted {fmt(100 * (1 - (sample.fractions.wood ?? 0)), 1)} %
                </span>
              </>
            ) : (
              <span className="text-[11px] text-text-secondary">{twin.timeline_note}</span>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              icon={<RotateCcw className="size-3" />}
              onClick={() => {
                setNonce((n) => n + 1);
                setSelection(null);
                setAutoRotate(false);
              }}
            >
              Reset view
            </Button>
          </div>
        </section>
        <div className="flex flex-col gap-5">
          <Panel code="DTW-CAM" title="View">
            <div className="flex flex-col gap-1">
              <Toggle label="Labels" checked={labels} onChange={setLabels} />
              <Toggle label="Gasifier zones (conceptual)" checked={zones} onChange={setZones} />
              <Toggle label="Auto-rotate" checked={autoRotate} onChange={setAutoRotate} />
              <p className="mt-1 text-[11px] text-text-secondary">Drag to orbit, right-drag to pan, scroll to zoom. Click a unit or line to inspect it.</p>
            </div>
          </Panel>
          <Panel code="DTW-INS" title="Inspector">
            <Inspector twin={twin} selection={selection} onSelect={setSelection} playbackT={sample ? sample.temperature_c : null} />
          </Panel>
          <Panel code="DTW-EQ" title="Equipment and lines">
            <ul className="flex flex-col gap-0.5 text-[12px]" aria-label="Equipment and lines">
              {twin.units.map((u) => (
                <li key={u.id}>
                  <button type="button" className={`text-left hover:text-accent-2 ${selection?.id === u.id ? "text-accent-2" : ""}`} onClick={() => setSelection({ kind: "unit", id: u.id })}>
                    <span className="num text-accent">{u.id}</span> {u.name}
                  </button>
                </li>
              ))}
              {twin.streams.map((s) => (
                <li key={s.id}>
                  <button type="button" className={`text-left text-text-secondary hover:text-accent-2 ${selection?.id === s.id ? "text-accent-2" : ""}`} onClick={() => setSelection({ kind: "stream", id: s.id })}>
                    <span className="num">{s.id}</span> {s.name}
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <div className="mt-5 grid gap-5 2xl:grid-cols-[1fr_380px]">
        <Panel code="DTW-PB" title="Pyrolyzer R-201 playback (computed M2 time series)">
          {tl && option ? (
            <>
              <Chart option={option} height={280} label="Pyrolysis time series" />
              <p className="mt-2 text-[11.5px] text-text-secondary">
                {tl.note} Nearest computed point: t = {fmt(sample!.nearestT, 2)} min. Source: {tl.source}.{" "}
                {tl.consistent ? "Final state equals the flowsheet's pyrolyzer products." : "Final state differs from the flowsheet's pyrolyzer products."}
              </p>
            </>
          ) : (
            <EmptyState title="No computed time series">{twin.timeline_note}</EmptyState>
          )}
        </Panel>
        <Panel code="DTW-RUN" title={isWhatIf(twin) ? "What-if state" : "Run state"}>
          {isWhatIf(twin) ? (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[12px]">
              <dt className="text-text-secondary">Source</dt>
              <dd>
                <Badge tone="warn">Unsaved what-if · not stored</Badge>
              </dd>
              <dt className="text-text-secondary">Route</dt>
              <dd>{twin.route}</dd>
              <dt className="text-text-secondary">Feed</dt>
              <dd className="text-right">{twin.feed_name}</dd>
              <dt className="text-text-secondary">Closure checks (M5)</dt>
              <dd>
                <Badge tone={twin.checks_passed ? "ok" : "error"}>{twin.checks_passed ? "Pass" : "Fail"}</Badge>
              </dd>
              <dt className="text-text-secondary">Code</dt>
              <dd className="num">{twin.code_version}</dd>
            </dl>
          ) : (
            <>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[12px]">
                <dt className="text-text-secondary">Run</dt>
                <dd className="text-right">{twin.run_name}</dd>
                <dt className="text-text-secondary">Kind · route</dt>
                <dd>
                  {KIND_LABEL[twin.run_kind] ?? twin.run_kind} · {twin.route}
                </dd>
                <dt className="text-text-secondary">Feed</dt>
                <dd className="text-right">{twin.feed_name}</dd>
                <dt className="text-text-secondary">Stored outputs reproduced</dt>
                <dd>
                  <Badge tone={twin.reproduced ? "ok" : "error"}>{twin.reproduced ? "Yes" : "No"}</Badge>
                </dd>
                <dt className="text-text-secondary">Closure checks (M5)</dt>
                <dd>
                  <Badge tone={twin.checks_passed ? "ok" : "error"}>{twin.checks_passed ? "Pass" : "Fail"}</Badge>
                </dd>
                <dt className="text-text-secondary">Code</dt>
                <dd className="num">{twin.run_code_version === twin.code_version ? twin.code_version : `${twin.run_code_version ?? "—"} → ${twin.code_version}`}</dd>
              </dl>
              {twin.basis_note && <p className="mt-2 text-[11.5px] text-warn">{twin.basis_note}</p>}
            </>
          )}
          <ul className="mt-3 list-disc pl-5 text-[11.5px] text-text-secondary">
            {twin.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}

export function TwinPage() {
  // The selected run lives in the URL (?run=<id>), so other pages can open a run in the twin.
  const [params, setParams] = useSearchParams();
  const runId = params.get("run") ?? "";
  const setRunId = (id: string) => setParams(id ? { run: id } : {}, { replace: true });
  const twin = useQuery({ queryKey: ["twin", runId], queryFn: () => api.twin(runId), enabled: !!runId, retry: false });
  // An unsaved what-if state replaces the shown state until the user returns to the saved run (D-DT-9).
  const [whatIf, setWhatIf] = useState<TwinWhatIfOut | null>(null);
  useEffect(() => setWhatIf(null), [runId]);
  const shown = whatIf ?? twin.data;
  return (
    <div>
      <PageHeader
        code="DTW-06 · M6"
        title="Digital Twin"
        description="Simulation-driven virtual twin: a saved run shown in 3D from its computed results — units at their computed temperatures, particle density following computed mass flows, and playback of the pyrolyzer's computed time series. Change operating parameters to see an unsaved what-if state, sweep one variable, and check the G1 objectives. Geometry is conceptual; nothing is measured, live or computed in the browser."
        status={<ModuleStatusBadge status="live" milestone="M6" />}
      />
      <div className="mb-5 grid items-end gap-4 md:grid-cols-[minmax(0,560px)_1fr]">
        <RunPicker value={runId} onChange={setRunId} />
        <p aria-live="polite" className="text-[12px]">
          {!runId ? (
            <span className="text-text-secondary">No run selected: the conceptual gasifier is shown without data.</span>
          ) : twin.isPending ? (
            <span className="text-text-secondary">Recomputing the run…</span>
          ) : twin.isError ? (
            <span className="text-error">{twin.error.message}</span>
          ) : (
            whatIf ? (
              <span className="text-warn">Unsaved what-if state: solved by the models, not stored, not a measurement</span>
            ) : (
              <span className="text-accent">Twin state from the backend</span>
            )
          )}
        </p>
      </div>
      {!runId ? (
        <ConceptualView />
      ) : twin.data && shown ? (
        <>
          <PlantTwin twin={shown} />
          <TwinAnalysis saved={twin.data} whatIf={whatIf} onWhatIf={setWhatIf} />
        </>
      ) : (
        <Panel code="DTW-LD" title="Digital Twin">
          <EmptyState title={twin.isError ? "Twin not available" : "Recomputing the run…"}>
            {twin.isError ? twin.error.message : "The run is re-solved from its stored inputs and audited before it is shown."}
          </EmptyState>
        </Panel>
      )}
    </div>
  );
}
