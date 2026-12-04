/**
 * Process flow diagram workspace (PFD-01): the 3D glass flowsheet, or the 2D schematic where WebGL is unavailable or
 * on request, with view tools, a status line for the unit or line under the pointer, the legend and the docked
 * equipment inspector.
 */
import { PanelRightClose, PanelRightOpen, Pause, Play, RotateCcw, Tags, ZoomIn, ZoomOut } from "lucide-react";
import { Component, type ErrorInfo, lazy, type ReactNode, Suspense, useCallback, useMemo, useState } from "react";
import type { FlowsheetOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { rovingKeyDown } from "../../components/ui/roving";
import { type Route, ROUTE_LABEL, ROUTE_UNITS } from "./flowsheetModel";
import { FlowsheetSchematic } from "./FlowsheetSchematic";
import { type PfdTarget, pipeById, pipeInRoute, pipeStream, STREAM_COLOR, unitById, unitResult, type ViewCommand, type ViewPreset, type ViewRequest } from "./pfd";
import { PfdInspector } from "./PfdInspector";
import { hasWebGL, prefersReducedMotion } from "./webgl";

// three.js is large: the 3D view loads only when it is shown.
const FlowsheetScene = lazy(() => import("./FlowsheetScene").then((m) => ({ default: m.FlowsheetScene })));

type Mode = "3d" | "2d";
const MODES: { value: Mode; label: string; disabled?: boolean }[] = [
  { value: "3d", label: "3D" },
  { value: "2d", label: "2D" },
];
const PRESETS: { value: ViewPreset; label: string }[] = [
  { value: "iso", label: "Iso" },
  { value: "plan", label: "Plan" },
  { value: "elevation", label: "Elevation" },
];

/** Falls back to the 2D schematic if the 3D view fails at runtime (e.g. the GPU refuses a WebGL context). */
class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("3D process diagram failed; showing the schematic instead.", error, info.componentStack);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function ToolButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-text-secondary transition-colors duration-(--duration-fast) hover:bg-accent/15 hover:text-text-primary active:translate-y-px aria-pressed:bg-accent/20 aria-pressed:text-accent-strong"
    >
      {children}
    </button>
  );
}

function Group({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="group" aria-label={label} className="glass pointer-events-auto flex items-center gap-0.5 p-0.5">
      {children}
    </div>
  );
}

function ModeSwitch({ value, onChange, webgl }: { value: Mode; onChange: (m: Mode) => void; webgl: boolean }) {
  const options = MODES.map((m) => (m.value === "3d" && !webgl ? { ...m, disabled: true } : m));
  return (
    <div role="radiogroup" aria-label="Diagram view" className="glass pointer-events-auto flex gap-0.5 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          disabled={o.disabled}
          title={o.disabled ? "3D view needs WebGL, which this browser does not provide" : `${o.label} view`}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => rovingKeyDown(e, options, value, onChange, "radio")}
          className={`num h-7 min-w-9 rounded-md px-2 text-[11.5px] font-medium transition-colors duration-(--duration-fast) disabled:cursor-not-allowed disabled:opacity-40 ${
            value === o.value
              ? "bg-accent/20 text-accent-strong shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_45%,transparent),0_0_12px_-4px_var(--color-accent)]"
              : "text-text-secondary enabled:hover:text-text-primary"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One line on the unit or line under the pointer: identity, route membership and, after a solve, its mass flow. */
function hoverSummary(t: PfdTarget, route: Route, values: FlowsheetOut | null): string | null {
  if (t.kind === "unit") {
    const u = unitById(t.id);
    if (!u) return null;
    const inRoute = ROUTE_UNITS[route].includes(u.id);
    const parts = [`${u.id} ${u.name}`, u.modelled ? (u.module ? `model ${u.module}` : "modelled") : "no verified model", inRoute ? `in route ${route}` : `not in route ${route}`];
    const res = inRoute ? unitResult(values, u.id) : null;
    if (res && res.outlets.length) parts.push(`outlets ${fmt(res.outlets.reduce((a, s) => a + s.mass_kg_h, 0), 2)} kg/h`);
    if (res?.unit && res.unit.heat_kw !== null) parts.push(`heat ${fmt(res.unit.heat_kw, 2)} kW`);
    return parts.join(" · ");
  }
  const p = pipeById(t.id);
  if (!p) return null;
  const active = pipeInRoute(p, route);
  const s = active ? pipeStream(values, p) : undefined;
  const parts = [`${p.label} (${p.type})`, p.routes.length === 0 ? "not modelled" : active ? `in route ${route}` : `not in route ${route}`];
  if (s) parts.push(`${s.id} · ${fmt(s.mass_kg_h, 2)} kg/h · ${fmt(s.temperature_c, 1)} °C`);
  return parts.join(" · ");
}

function Legend() {
  return (
    <div className="glass flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 text-[11px] text-text-secondary">
      {Object.entries(STREAM_COLOR).map(([t, c]) => (
        <span key={t} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-[3px] w-4 rounded-full" style={{ background: c, boxShadow: `0 0 6px ${c}` }} />
          {t}
        </span>
      ))}
      <span className="text-text-secondary/90">dimmed: not in the route · dashed: no verified model</span>
    </div>
  );
}

export interface FlowsheetDiagramProps {
  route: Route;
  /** Last solve; its values are shown only for the route it was solved for. */
  result: FlowsheetOut | undefined;
  stale: boolean;
  selected: PfdTarget;
  onSelect: (t: PfdTarget) => void;
}

export function FlowsheetDiagram({ route, result, stale, selected, onSelect }: FlowsheetDiagramProps) {
  const webgl = useMemo(hasWebGL, []);
  const [mode, setMode] = useState<Mode>(webgl ? "3d" : "2d");
  const [failed, setFailed] = useState(false);
  const [animate, setAnimate] = useState(() => !prefersReducedMotion());
  const [labels, setLabels] = useState(true);
  const [dock, setDock] = useState(true);
  const [hovered, setHovered] = useState<PfdTarget | null>(null);
  const [command, setCommand] = useState<ViewCommand | null>(null);
  const send = useCallback((c: ViewRequest) => setCommand((prev) => ({ ...c, nonce: (prev?.nonce ?? 0) + 1 })), []);
  const values = result && result.route === route ? result : null;
  const show3d = mode === "3d" && webgl && !failed;
  const onHover = useCallback((t: PfdTarget | null) => setHovered(t), []);
  const status = hovered ? hoverSummary(hovered, route, values) : null;

  const viewProps = { route, values, selected, hovered, animate, streamLabels: labels, command, onSelect, onHover };
  return (
    <Panel code="PFD-01" title="Process flow diagram" actions={<Badge>{ROUTE_LABEL[route]}</Badge>} bodyClassName="p-0">
      <div className="flex flex-col overflow-hidden rounded-b-[var(--radius-lg)] lg:h-[clamp(500px,68vh,720px)] lg:flex-row">
        <div className="pfd-viewport relative h-[480px] min-w-0 flex-1 overflow-hidden lg:h-auto">
          {show3d ? (
            <SceneBoundary onError={() => setFailed(true)}>
              <Suspense fallback={<div className="label absolute inset-0 grid place-items-center">Loading 3D view…</div>}>
                <FlowsheetScene {...viewProps} />
              </Suspense>
            </SceneBoundary>
          ) : (
            <FlowsheetSchematic {...viewProps} />
          )}

          <div className="pointer-events-none absolute inset-x-3 top-3 z-50 flex flex-wrap items-start gap-2">
            <ModeSwitch value={show3d ? "3d" : "2d"} onChange={setMode} webgl={webgl && !failed} />
            {show3d && (
              <Group label="Camera">
                {PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => send({ type: "preset", preset: p.value })}
                    className="h-7 rounded-md px-2 text-[11.5px] text-text-secondary transition-colors duration-(--duration-fast) hover:bg-accent/15 hover:text-text-primary active:translate-y-px"
                  >
                    {p.label}
                  </button>
                ))}
              </Group>
            )}
            <Group label="Zoom">
              <ToolButton label="Zoom in" onClick={() => send({ type: "zoomIn" })}>
                <ZoomIn className="size-3.5" />
              </ToolButton>
              <ToolButton label="Zoom out" onClick={() => send({ type: "zoomOut" })}>
                <ZoomOut className="size-3.5" />
              </ToolButton>
              <ToolButton label="Reset view" onClick={() => send({ type: "reset" })}>
                <RotateCcw className="size-3.5" />
              </ToolButton>
            </Group>
            <Group label="Display">
              <ToolButton label="Flow animation" pressed={animate} onClick={() => setAnimate((a) => !a)}>
                {animate ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              </ToolButton>
              <ToolButton label="Stream labels" pressed={labels} onClick={() => setLabels((l) => !l)}>
                <Tags className="size-3.5" />
              </ToolButton>
              <ToolButton label="Equipment inspector" pressed={dock} onClick={() => setDock((d) => !d)}>
                {dock ? <PanelRightClose className="size-3.5" /> : <PanelRightOpen className="size-3.5" />}
              </ToolButton>
            </Group>
            <div className="ml-auto flex flex-wrap justify-end gap-1.5">
              <Badge tone="warn">Conceptual layout · not to scale</Badge>
              {values && <Badge tone={stale ? "warn" : "ok"}>{stale ? "Values from the previous solve" : "Values from the last solve"}</Badge>}
            </div>
          </div>

          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-50 flex flex-wrap items-end justify-between gap-2">
            <Legend />
            <p aria-live="polite" className={`glass max-w-full truncate px-2.5 py-1.5 text-[11px] ${status ? "text-text-primary" : "text-text-secondary"}`} data-testid="pfd-status">
              {status ??
                (show3d
                  ? "Drag to orbit · right-drag to pan · scroll to zoom · double-click a unit to focus · pulses show flow direction only"
                  : "Drag to pan · scroll to zoom · double-click a unit to focus · dashes show flow direction only")}
            </p>
          </div>
          {mode === "3d" && failed && (
            <p role="status" className="absolute bottom-14 left-3 z-50 text-[11.5px] text-warn">
              The 3D view could not start on this device; the schematic is shown instead.
            </p>
          )}
        </div>
        {dock && (
          <aside aria-label="Equipment inspector" className="flex max-h-[560px] min-h-0 shrink-0 flex-col border-t border-accent/15 bg-panel/60 lg:max-h-none lg:w-[340px] lg:border-t-0 lg:border-l">
            <PfdInspector target={selected} route={route} result={result} stale={stale} />
          </aside>
        )}
      </div>
    </Panel>
  );
}
