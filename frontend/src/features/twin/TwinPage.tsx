import { useQuery } from "@tanstack/react-query";
import type { EChartsCoreOption } from "echarts/core";
import { Crosshair, Pause, Play, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api, type TwinTimeline, type TwinWhatIfOut } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { CHART_CHROME } from "../../charts/chrome";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge, Dot, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Segmented, SelectField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { AUDITABLE_KINDS, KIND_LABEL } from "../calc/calcModel";
import { shortId } from "../history/RunTable";
import { ROUTE_LABEL } from "../process/flowsheetModel";
import {
  EQUIPMENT,
  type Equipment,
  equipmentById,
  type EquipmentState,
  equipmentForNode,
  plantState,
  type PlantState,
  type PlantStream,
  ROUTE_TEXT,
  type RoutePreview,
  selectedEquipmentId,
  type Selection,
  streamsAt,
  type ViewCommand,
  type ViewPreset,
  VIEW_PRESETS,
  type ZoneKey,
} from "./plant/plantModel";
import type { Quality } from "./PlantScene";
import { ZONES } from "./ReactorScene";
import { TwinAnalysis } from "./TwinAnalysis";
import { TwinSceneBoundary } from "./TwinSceneBoundary";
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

const STATE_BADGE: Record<EquipmentState, { tone: Tone; text: string }> = {
  modelled: { tone: "ok", text: "Computed unit" },
  boundary: { tone: "cyan", text: "Flowsheet boundary · computed streams" },
  passthrough: { tone: "warn", text: "Not modelled · stream passes unchanged" },
  placeholder: { tone: "warn", text: "Not modelled · no computed stream" },
  idle: { tone: "neutral", text: "No simulation data" },
  inactive: { tone: "neutral", text: "Not in this route" },
};

/** Simulation status shown over the plant. */
export interface SimStatus {
  tone: Tone | "loading";
  title: string;
  detail?: string;
}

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
        { value: "", label: runs.isPending ? "Loading…" : "None: plant layout without data" },
        ...(runs.data ?? []).map((r) => ({ value: r.id, label: `${r.name} · ${KIND_LABEL[r.kind] ?? r.kind} · ${shortId(r.id)}` })),
      ]}
    />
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

/** Pressure the model was run at, for the units whose model takes one (an input of the run, not a result). */
function specifiedPressure(twin: TwinState | null, unitId: string): number | null {
  const r = twin?.request;
  if (!r) return null;
  if (unitId === "R-201") return r.pyrolysis_pressure_kpa ?? null;
  if (unitId === "R-301") return r.gasifier?.pressure_kpa ?? null;
  return null;
}

function Inspector({
  twin,
  plant,
  selection,
  onSelect,
  playbackT,
}: {
  twin: TwinState | null;
  plant: PlantState;
  selection: Selection;
  onSelect: (s: Selection) => void;
  playbackT: number | null;
}) {
  const unit = selection?.kind === "unit" ? twin?.units.find((u) => u.id === selection.id) : undefined;
  const stream = selection?.kind === "stream" ? twin?.streams.find((s) => s.id === selection.id) : undefined;
  const streamLink = (id: string) => {
    const s = twin?.streams.find((x) => x.id === id);
    return (
      <button key={id} type="button" className="text-left hover:text-accent-2" onClick={() => onSelect({ kind: "stream", id })}>
        <span className="num text-accent">{id}</span> {s ? `${fmt(s.mass_kg_h, 2)} kg/h · ${fmt(s.temperature_c, 0)} °C` : ""}
      </button>
    );
  };
  if (unit) {
    const eq = equipmentForNode(unit.id);
    const p = specifiedPressure(twin, unit.id);
    return (
      <div className="flex flex-col gap-2" data-testid="twin-inspector">
        <div className="flex items-center gap-2">
          <span className="num text-accent">{unit.id}</span>
          <span className="text-[14px] font-medium">{unit.name}</span>
        </div>
        <Badge>Conceptual 0-D unit · drawn uniformly</Badge>
        {eq?.drawnAs && <p className="text-[11.5px] text-text-secondary">{eq.drawnAs}</p>}
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-text-secondary">Outlet temperature</dt>
          <dd className="num">{unit.temperature_c === null ? "—" : `${fmt(unit.temperature_c, 1)} °C`}</dd>
          {unit.id === "R-201" && playbackT !== null && (
            <>
              <dt className="text-text-secondary">Playback temperature</dt>
              <dd className="num text-accent-2">{fmt(playbackT, 1)} °C</dd>
            </>
          )}
          <dt className="text-text-secondary">Pressure (specified input)</dt>
          <dd className="num">{p === null ? "not modelled" : `${fmt(p, 3)} kPa`}</dd>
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
  if (selection?.kind === "zone") {
    const zone = ZONES.find((z) => z.key === selection.id);
    if (zone) {
      return (
        <div className="flex flex-col gap-2" data-testid="twin-inspector">
          <div className="flex items-center gap-2">
            <span className="size-2.5" style={{ background: zone.color }} aria-hidden />
            <span className="text-[14px] font-medium">{zone.label} zone of R-301</span>
          </div>
          <Badge tone="warn">Conceptual outline · not simulated</Badge>
          <p className="text-[12.5px] leading-relaxed text-text-secondary">{ZONE_TEXT[zone.key]}</p>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
            <dt className="label">Temperature</dt>
            <dd className="text-text-secondary">not simulated (0-D equilibrium has no zones)</dd>
            <dt className="label">Composition</dt>
            <dd className="text-text-secondary">not simulated</dd>
            <dt className="label">Boundaries</dt>
            <dd className="text-text-secondary">conceptual</dd>
          </dl>
        </div>
      );
    }
  }
  const eq = selection?.kind === "equipment" ? equipmentById(selection.id) : undefined;
  if (eq) return <EquipmentInspector eq={eq} twin={twin} plant={plant} onSelect={onSelect} />;
  return <p className="text-[12.5px] text-text-secondary">Select equipment, a line or a gasifier zone in the 3D view, or in the equipment list.</p>;
}

function StreamRows({ title, streams, onSelect }: { title: string; streams: PlantStream[]; onSelect: (s: Selection) => void }) {
  if (streams.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5 text-[12px]">
      <span className="label">{title}</span>
      {streams.map((x) =>
        x.data ? (
          <button key={x.id} type="button" className="text-left hover:text-accent-2" onClick={() => onSelect({ kind: "stream", id: x.id })}>
            <span className="num text-accent">{x.id}</span> {x.data.name} · <span className="num">{fmt(x.data.mass_kg_h, 2)} kg/h · {fmt(x.data.temperature_c, 0)} °C</span>
          </button>
        ) : (
          <span key={x.id} className="text-text-secondary">
            {x.source} → {x.target} · no computed values
          </span>
        ),
      )}
    </div>
  );
}

function EquipmentInspector({ eq, twin, plant, onSelect }: { eq: Equipment; twin: TwinState | null; plant: PlantState; onSelect: (s: Selection) => void }) {
  const state = plant.equipment[eq.id] ?? "inactive";
  const badge = STATE_BADGE[state];
  const { inlets, outlets, through } = streamsAt(plant, eq);
  const g = twin?.request?.gasifier;
  return (
    <div className="flex flex-col gap-2" data-testid="twin-inspector">
      <div className="flex items-center gap-2">
        <span className="num text-accent">{eq.id}</span>
        <span className="text-[14px] font-medium">{eq.name}</span>
      </div>
      <Badge tone={badge.tone}>{badge.text}</Badge>
      <p className="text-[12px] leading-relaxed text-text-secondary">{eq.role}</p>
      {state === "inactive" && (
        <p className="text-[12px] text-text-secondary">
          {twin ? `Route ${twin.route} does not use this equipment.` : "The previewed route does not use this equipment."}
          {eq.id === "M-102" && twin && twin.route !== "D" ? " The feed passes this position without splitting." : ""}
        </p>
      )}
      {state === "idle" && <p className="text-[12px] text-text-secondary">No simulation data. Select a saved run to see computed flows and temperatures.</p>}
      {twin && state !== "inactive" && (
        <>
          {eq.id === "F-101" && (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-text-secondary">Feedstock</dt>
              <dd className="text-right">{twin.feed_name}</dd>
              {twin.request && (
                <>
                  <dt className="text-text-secondary">Feed rate (input)</dt>
                  <dd className="num">
                    {fmt(twin.request.feed_rate_kg_h, 2)} kg/h {twin.request.feed_rate_basis ?? "ar"}
                  </dd>
                </>
              )}
            </dl>
          )}
          {eq.id === "K-301" && g && (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-text-secondary">Agent (input)</dt>
              <dd>{g.agent.replace("_", " + ")}</dd>
              {g.equivalence_ratio !== null && g.equivalence_ratio !== undefined && (
                <>
                  <dt className="text-text-secondary">Equivalence ratio (input)</dt>
                  <dd className="num">{fmt(g.equivalence_ratio, 3)}</dd>
                </>
              )}
              {g.steam_to_biomass !== null && g.steam_to_biomass !== undefined && (
                <>
                  <dt className="text-text-secondary">Steam-to-biomass (input)</dt>
                  <dd className="num">{fmt(g.steam_to_biomass, 3)} kg/kg dry</dd>
                </>
              )}
              <dt className="text-text-secondary">Pressure (input)</dt>
              <dd className="num">{fmt(g.pressure_kpa ?? 101.325, 3)} kPa</dd>
            </dl>
          )}
          <StreamRows title="In" streams={inlets} onSelect={onSelect} />
          <StreamRows title="Out" streams={outlets} onSelect={onSelect} />
          <StreamRows title={eq.kind === "placeholder" ? "Related computed stream" : "Passing through (unchanged)"} streams={through} onSelect={onSelect} />
          {[...through, ...inlets].slice(0, 1).map((x) =>
            x.data && Object.keys(x.data.components_kg_h).length > 0 ? (
              <dl key={x.id} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[12px]">
                <dt className="label col-span-2 mt-1">Composition of {x.id} (computed)</dt>
                {Object.entries(x.data.components_kg_h).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-text-secondary">{k}</dt>
                    <dd className="num">{fmt(v, 3)} kg/h</dd>
                  </div>
                ))}
              </dl>
            ) : null,
          )}
        </>
      )}
    </div>
  );
}

function Readout({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    <div className="flex flex-col">
      <span className="label">{label}</span>
      <span className="num text-[15px] leading-tight font-medium text-text-primary">
        {value}
        {unit && <span className="ml-1 text-[11px] text-text-secondary">{unit}</span>}
      </span>
      {note && <span className="text-[10px] text-text-secondary">{note}</span>}
    </div>
  );
}

/** Information panel over the 3D view for the selected element: the key computed values, or why there are none. */
function SelectedCard({ twin, plant, selection, playbackT, onClose }: { twin: TwinState | null; plant: PlantState; selection: Selection; playbackT: number | null; onClose: () => void }) {
  if (!selection) return null;
  let tag = "";
  let title = "";
  let badge: { tone: Tone; text: string } | null = null;
  let body: ReactNode = null;
  if (selection.kind === "unit") {
    const u = twin?.units.find((x) => x.id === selection.id);
    if (!u) return null;
    const eq = equipmentForNode(u.id);
    const t = u.id === "R-201" && playbackT !== null ? playbackT : u.temperature_c;
    const p = specifiedPressure(twin, u.id);
    const inMass = u.inlets.reduce((a, id) => a + (twin?.streams.find((s) => s.id === id)?.mass_kg_h ?? 0), 0);
    tag = u.id;
    title = eq?.name ?? u.name;
    badge = { tone: u.passed ? "ok" : "error", text: u.passed ? "Computed · balances close" : "Computed · balance fails" };
    body = (
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Readout label={u.id === "R-201" && playbackT !== null ? "Temperature (playback)" : "Outlet temperature"} value={t === null ? "—" : fmt(t, 1)} unit="°C" />
        <Readout label="Pressure" value={p === null ? "—" : fmt(p, 1)} unit={p === null ? undefined : "kPa"} note={p === null ? "not modelled" : "specified input"} />
        <Readout label="Heat supplied" value={u.heat_kw === null ? "unknown" : fmt(u.heat_kw, 2)} unit={u.heat_kw === null ? undefined : "kW"} />
        <Readout label="Inlet flow (total)" value={fmt(inMass, 2)} unit="kg/h" />
      </div>
    );
  } else if (selection.kind === "stream") {
    const s = twin?.streams.find((x) => x.id === selection.id);
    if (!s) return null;
    tag = s.id;
    title = s.name;
    badge = { tone: "cyan", text: `${s.kind} · ${s.source} → ${s.target}` };
    body = (
      <div className="grid grid-cols-3 gap-x-4">
        <Readout label="Mass flow" value={fmt(s.mass_kg_h, 2)} unit="kg/h" />
        <Readout label="Temperature" value={fmt(s.temperature_c, 0)} unit="°C" />
        <Readout label="Energy" value={s.energy_kw === null ? "unknown" : fmt(s.energy_kw, 1)} unit={s.energy_kw === null ? undefined : "kW"} />
      </div>
    );
  } else if (selection.kind === "zone") {
    const z = ZONES.find((x) => x.key === selection.id);
    if (!z) return null;
    tag = "R-301";
    title = `${z.label} zone`;
    badge = { tone: "warn", text: "Conceptual outline · not simulated" };
    body = <p className="text-[11.5px] text-text-secondary">The 0-D equilibrium model has no zones: no temperature or composition is computed for this zone.</p>;
  } else {
    const eq = equipmentById(selection.id);
    if (!eq) return null;
    const state = plant.equipment[eq.id] ?? "inactive";
    const { inlets, outlets, through } = streamsAt(plant, eq);
    const main = [...through, ...inlets, ...outlets].find((x) => x.data);
    tag = eq.id;
    title = eq.name;
    badge = STATE_BADGE[state];
    body =
      main?.data && state !== "inactive" ? (
        <div className="grid grid-cols-3 gap-x-4">
          <Readout label={`${main.id} flow`} value={fmt(main.data.mass_kg_h, 2)} unit="kg/h" />
          <Readout label="Temperature" value={fmt(main.data.temperature_c, 0)} unit="°C" />
          <Readout label="Pressure" value="—" note="not modelled" />
        </div>
      ) : (
        <p className="text-[11.5px] text-text-secondary">
          {state === "inactive" ? "Not part of this route." : state === "idle" ? "No simulation data: select a saved run." : "No computed stream reaches this equipment."}
        </p>
      );
  }
  return (
    <div className="glass absolute bottom-[58px] left-3 w-[330px] px-3 py-2.5" data-testid="twin-selected-card">
      <div className="mb-1.5 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="num text-[12px] font-medium text-accent">{tag}</span>
            <span className="truncate text-[13px] font-medium">{title}</span>
          </div>
          {badge && (
            <div className="mt-1">
              <Badge tone={badge.tone}>{badge.text}</Badge>
            </div>
          )}
        </div>
        <button type="button" aria-label="Close information panel" onClick={onClose} className="rounded-sm p-0.5 text-text-secondary hover:text-text-primary">
          <X className="size-3.5" />
        </button>
      </div>
      {body}
    </div>
  );
}

function StatusCard({ status, twin, preview, badges }: { status: SimStatus; twin: TwinState | null; preview: RoutePreview; badges: { badge: string; text: string; warn: boolean }[] }) {
  const route = twin ? `Route ${twin.route} · ${twin.description}` : preview === "all" ? "All template routes outlined (A–D)" : `Route ${ROUTE_TEXT[preview]} (outline only)`;
  const rules = badges.filter((b) => !b.warn);
  return (
    <div className="glass absolute top-3 left-3 flex w-[300px] flex-col gap-0.5 px-3 py-2" data-testid="twin-status">
      <span className="label">Simulation status</span>
      <span className="flex items-center gap-2 text-[13px] font-medium">
        <Dot tone={status.tone} />
        {status.title}
      </span>
      {status.detail && (
        <span className="truncate text-[11px] text-text-secondary" title={status.detail}>
          {status.detail}
        </span>
      )}
      <span className="truncate text-[11px] text-text-secondary" title={route}>
        {route}
      </span>
      {twin && (
        <span className="truncate text-[11px] text-text-secondary" title={twin.feed_name}>
          Feed: {twin.feed_name}
        </span>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        {badges
          .filter((b) => b.warn)
          .map((b) => (
            <Badge key={b.badge} tone="warn" title={b.text}>
              {b.badge}
            </Badge>
          ))}
      </div>
      {rules.length > 0 && (
        <details className="mt-0.5">
          <summary className="cursor-pointer text-[11px] text-accent hover:text-accent-2">Display rules ({rules.length})</summary>
          <div className="mt-1.5 flex flex-col items-start gap-1">
            {rules.map((b) => (
              <Badge key={b.badge} title={b.text}>
                {b.badge}
              </Badge>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function ToolButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-transparent px-1.5 text-[11.5px] text-text-secondary transition-colors duration-(--duration-fast) enabled:hover:border-accent/50 enabled:hover:text-text-primary disabled:opacity-40"
    >
      {children}
    </button>
  );
}

const CONCEPT_BADGES = [
  { badge: "Conceptual geometry · not to scale", text: "No scale-up model exists yet (D-6): shapes and sizes carry no meaning.", warn: true },
  { badge: "Flow pulses show direction only", text: "Without a run there are no computed rates; particles appear only for computed streams.", warn: false },
];

function PlantTwin({ twin, status }: { twin: TwinState | null; status: SimStatus }) {
  const stateKey = twin ? (isWhatIf(twin) ? `what-if:${JSON.stringify(twin.request)}` : twin.run_id) : "none";
  const tl = twin?.timeline ?? null;
  const tEnd = tl ? tl.t_min[tl.t_min.length - 1]! : 0;
  const [t, setT] = useState(tEnd);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(300);
  const [labels, setLabels] = useState(true);
  const [zones, setZones] = useState(false);
  const [cutaway, setCutaway] = useState(true);
  const [animate, setAnimate] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [quality, setQuality] = useState<Quality>("high");
  const [preview, setPreview] = useState<RoutePreview>("all");
  const [command, setCommand] = useState<ViewCommand | null>(null);
  const nonce = useRef(0);
  const send = (c: ViewCommand extends infer C ? (C extends unknown ? Omit<C, "nonce"> : never) : never) => setCommand({ ...c, nonce: ++nonce.current } as ViewCommand);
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
  const units = useMemo(() => twin?.units ?? [], [twin]);
  const plant = useMemo(() => plantState(units, twin?.streams ?? null, preview), [units, twin, preview]);
  const badges = twin ? twin.representation.map((r) => ({ badge: r.badge, text: r.text, warn: r.element === "Geometry" })) : CONCEPT_BADGES;
  const selEq = selectedEquipmentId(selection);
  const pick = (e: Equipment) => setSelection(plant.equipment[e.id] === "modelled" ? { kind: "unit", id: e.node! } : { kind: "equipment", id: e.id });

  return (
    <>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_320px]">
        <section className="panel relative h-[680px] overflow-hidden" data-testid="plant-twin">
          <TwinSceneBoundary>
            <Suspense fallback={<div className="label p-6">Loading 3D plant…</div>}>
              <PlantScene
                units={units}
                streams={twin?.streams ?? null}
                preview={preview}
                scale={twin?.temperature_scale_c ?? [25, 1200]}
                playbackTemperature={playbackTemperature}
                showLabels={labels}
                showZones={zones}
                cutaway={cutaway}
                animate={animate}
                autoRotate={autoRotate}
                quality={quality}
                command={command}
                selection={selection}
                onSelect={setSelection}
              />
            </Suspense>
          </TwinSceneBoundary>
          <StatusCard status={status} twin={twin} preview={preview} badges={badges} />
          <div className="absolute top-3 right-3 flex flex-col items-end gap-2">
            <div className="glass flex flex-wrap items-center gap-0.5 px-1 py-1" role="toolbar" aria-label="Camera">
              {VIEW_PRESETS.map((v) => (
                <ToolButton key={v.value} label={`${v.label} view`} onClick={() => send({ type: "preset", preset: v.value as ViewPreset })}>
                  {v.label}
                </ToolButton>
              ))}
              <span className="mx-0.5 h-4 w-px bg-border-strong/50" aria-hidden />
              <ToolButton label="Zoom in" onClick={() => send({ type: "zoomIn" })}>
                <ZoomIn className="size-3.5" />
              </ToolButton>
              <ToolButton label="Zoom out" onClick={() => send({ type: "zoomOut" })}>
                <ZoomOut className="size-3.5" />
              </ToolButton>
              <ToolButton label="Focus selected equipment" disabled={!selEq} onClick={() => selEq && send({ type: "focus", id: selEq })}>
                <Crosshair className="size-3.5" />
              </ToolButton>
              <ToolButton
                label="Reset camera"
                onClick={() => {
                  send({ type: "reset" });
                  setAutoRotate(false);
                }}
              >
                <RotateCcw className="size-3.5" />
              </ToolButton>
            </div>
            {twin && <ColourBar scale={twin.temperature_scale_c} />}
          </div>
          <SelectedCard twin={twin} plant={plant} selection={selection} playbackT={sample ? sample.temperature_c : null} onClose={() => setSelection(null)} />
          <div className="glass absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-3 px-3 py-2">
            {twin ? (
              <>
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
              </>
            ) : (
              <span className="text-[11px] text-text-secondary">
                No simulation data: equipment is shown without temperatures and lines without flows. Select a saved run to drive the plant with its computed results.
              </span>
            )}
          </div>
        </section>
        <div className="flex flex-col gap-5">
          <Panel code="DTW-CAM" title="View">
            <div className="flex flex-col gap-1">
              {!twin && (
                <div className="mb-2">
                  <Segmented<RoutePreview>
                    label="Route outline (no data)"
                    value={preview}
                    onChange={(r) => {
                      setPreview(r);
                      setSelection(null);
                    }}
                    options={[
                      { value: "all", label: "All" },
                      ...(["A", "B", "C", "D"] as const).map((r) => ({ value: r, label: r })),
                    ]}
                  />
                  <p className="mt-1 text-[11px] text-text-secondary">{preview === "all" ? "Every line of the four template routes." : ROUTE_LABEL[preview]}</p>
                </div>
              )}
              <Toggle label="Labels" checked={labels} onChange={setLabels} />
              <Toggle label="Cutaway walls" checked={cutaway} onChange={setCutaway} />
              <Toggle label="Flow animation" checked={animate} onChange={setAnimate} />
              <Toggle label="Gasifier zones (conceptual)" checked={zones} onChange={setZones} />
              <Toggle label="Auto-rotate" checked={autoRotate} onChange={setAutoRotate} />
              <Toggle label="Shadows and full resolution" checked={quality === "high"} onChange={(v) => setQuality(v ? "high" : "balanced")} />
              <p className="mt-1 text-[11px] text-text-secondary">
                Drag to orbit, right-drag to pan, scroll to zoom. Click equipment or a line to inspect it; double-click to focus. Turn off shadows on slow graphics.
              </p>
              <div className="mt-2 flex flex-col gap-1 border-t border-border/60 pt-2 text-[11px] text-text-secondary">
                <span className="label">Legend</span>
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {(["solid", "vapour", "gas"] as const).map((k) => (
                    <span key={k} className="flex items-center gap-1">
                      <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: STREAM_COLOR[k] }} />
                      {k}
                    </span>
                  ))}
                </span>
                <span>Solid label border: computed unit or flowsheet boundary. Dashed: equipment without a model.</span>
                <span>Particle density ∝ computed mass flow; speed has no meaning.</span>
              </div>
            </div>
          </Panel>
          <Panel code="DTW-INS" title="Inspector">
            <Inspector twin={twin} plant={plant} selection={selection} onSelect={setSelection} playbackT={sample ? sample.temperature_c : null} />
          </Panel>
          <Panel code="DTW-EQ" title="Equipment and lines">
            <ul className="flex flex-col gap-0.5 text-[12px]" aria-label="Equipment and lines">
              {EQUIPMENT.map((e) => {
                const st = plant.equipment[e.id] ?? "inactive";
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={`flex items-center gap-1.5 text-left hover:text-accent-2 ${selEq === e.id ? "text-accent-2" : st === "inactive" ? "text-text-secondary/70" : ""}`}
                      onClick={() => pick(e)}
                    >
                      <span className="num text-accent">{e.id}</span> {e.name}
                      {(st === "passthrough" || st === "placeholder") && <span className="text-[10px] text-text-secondary">· not modelled</span>}
                      {st === "inactive" && <span className="text-[10px] text-text-secondary">· not in route</span>}
                    </button>
                  </li>
                );
              })}
              {(twin?.streams ?? []).map((s) => (
                <li key={s.id}>
                  <button type="button" className={`text-left text-text-secondary hover:text-accent-2 ${selection?.id === s.id ? "text-accent-2" : ""}`} onClick={() => setSelection({ kind: "stream", id: s.id })}>
                    <span className="num">{s.id}</span> {s.name}
                  </button>
                </li>
              ))}
            </ul>
            {plant.unmatched.length > 0 && <p className="mt-2 text-[11px] text-warn">Not drawn (no plant position for their end points): {plant.unmatched.join(", ")}.</p>}
          </Panel>
        </div>
      </div>

      {twin && (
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
      )}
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
  const shown = runId ? (whatIf ?? twin.data ?? null) : null;
  const status: SimStatus = !runId
    ? { tone: "neutral", title: "No simulation data", detail: "Plant layout only: select a saved run to drive it with computed results." }
    : twin.isPending
      ? { tone: "loading", title: "Recomputing the run…", detail: "Re-solved from its stored inputs and audited (M5) before it is shown." }
      : twin.isError
        ? { tone: "error", title: "Twin not available", detail: twin.error.message }
        : whatIf
          ? { tone: "warn", title: "Unsaved what-if state", detail: `Solved by the models, not stored, not a measurement · closure ${whatIf.checks_passed ? "passes" : "fails"}` }
          : {
              tone: twin.data?.checks_passed ? "ok" : "error",
              title: twin.data?.checks_passed ? "Computed state · checks pass" : "Computed state · checks fail",
              detail: twin.data ? `${twin.data.run_name} · reproduced ${twin.data.reproduced ? "yes" : "no"} · no live data` : undefined,
            };
  return (
    <div>
      <PageHeader
        code="DTW-06 · M6"
        title="Digital Twin"
        description="Simulation-driven virtual twin of a biomass pyrolysis and gasification plant: a saved run shown in 3D from its computed results — reactors at their computed temperatures, particle density following computed mass flows, and playback of the pyrolyzer's computed time series. Change operating parameters to see an unsaved what-if state, sweep one variable, and check the G1 objectives. Geometry is conceptual; nothing is measured, live or computed in the browser."
        status={<ModuleStatusBadge status="live" milestone="M6" />}
      />
      <div className="mb-5 grid items-end gap-4 md:grid-cols-[minmax(0,560px)_1fr]">
        <RunPicker value={runId} onChange={setRunId} />
        <p aria-live="polite" className="text-[12px]">
          {!runId ? (
            <span className="text-text-secondary">No run selected: the plant is shown without data.</span>
          ) : twin.isPending ? (
            <span className="text-text-secondary">Recomputing the run…</span>
          ) : twin.isError ? (
            <span className="text-error">{twin.error.message}</span>
          ) : whatIf ? (
            <span className="text-warn">Unsaved what-if state: solved by the models, not stored, not a measurement</span>
          ) : (
            <span className="text-accent">Twin state from the backend</span>
          )}
        </p>
      </div>
      <PlantTwin twin={shown} status={status} />
      {runId && twin.data && <TwinAnalysis saved={twin.data} whatIf={whatIf} onWhatIf={setWhatIf} />}
    </div>
  );
}
