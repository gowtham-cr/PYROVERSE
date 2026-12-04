/**
 * 2D schematic of the process flow diagram: the same units, routes and values as the 3D view, drawn as glass blocks
 * with animated flow lines. Used where WebGL is unavailable and on request. Scroll to zoom, drag to pan.
 */
import { type KeyboardEvent, memo, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { FlowsheetOut } from "../../api/client";
import { fmt } from "../../components/ui/Readout";
import { type Route, ROUTE_UNITS } from "./flowsheetModel";
import { EDGES_2D, type PfdTarget, pipeById, pipeStream, STREAM_COLOR, unitAriaLabel, UNITS, type ViewCommand } from "./pfd";

/** Drawing area (the unit boxes and edges of pfd.ts use 0–840 × 0–350) with a margin for labels. */
const VB = { x: -20, y: -24, w: 880, h: 398 };
const K_MIN = 0.6;
const K_MAX = 4;
const BOX_H = 44;

type View = { k: number; x: number; y: number };
const HOME: View = { k: 1, x: 0, y: 0 };

export interface FlowsheetSchematicProps {
  route: Route;
  values: FlowsheetOut | null;
  selected: PfdTarget | null;
  hovered: PfdTarget | null;
  animate: boolean;
  streamLabels: boolean;
  command: ViewCommand | null;
  onSelect: (t: PfdTarget) => void;
  onHover: (t: PfdTarget | null) => void;
}

const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));

export const FlowsheetSchematic = memo(function FlowsheetSchematic(p: FlowsheetSchematicProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>(HOME);
  const [panning, setPanning] = useState(false);
  const pan = useRef<{ id: number; x: number; y: number } | null>(null);
  const inRoute = new Set(ROUTE_UNITS[p.route]);

  /** Client pixels → drawing units (the SVG letterboxes the viewBox: xMidYMid meet). */
  const toDrawing = (clientX: number, clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    const s = Math.min(r.width / VB.w, r.height / VB.h) || 1;
    return { x: VB.x + (clientX - r.left - (r.width - VB.w * s) / 2) / s, y: VB.y + (clientY - r.top - (r.height - VB.h * s) / 2) / s, s };
  };
  const zoomAt = (factor: number, px: number, py: number) =>
    setView((v) => {
      const k = clampK(v.k * factor);
      const f = k / v.k;
      return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
    });

  // React only to requests made while this view is shown, not to one left over from the other view.
  const seen = useRef(p.command);
  useEffect(() => {
    const c = p.command;
    if (!c || c === seen.current) return;
    seen.current = c;
    const cx = VB.x + VB.w / 2;
    const cy = VB.y + VB.h / 2;
    if (c.type === "zoomIn") zoomAt(1.35, cx, cy);
    else if (c.type === "zoomOut") zoomAt(1 / 1.35, cx, cy);
    else if (c.type === "reset" || c.type === "preset") setView(HOME);
    else if (c.type === "focus") {
      const u = UNITS.find((x) => x.id === c.id);
      if (u) setView({ k: 2, x: cx - 2 * (u.svg.x + u.svg.w / 2), y: cy - 2 * (u.svg.y + BOX_H / 2) });
    }
  }, [p.command]);

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = toDrawing(e.clientX, e.clientY);
      setView((v) => {
        const k = clampK(v.k * Math.exp(-e.deltaY * 0.0015));
        const f = k / v.k;
        return { k, x: d.x - (d.x - v.x) * f, y: d.y - (d.y - v.y) * f };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("[data-unit],[data-pipe]")) return;
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    setPanning(true);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const s = pan.current;
    if (!s || s.id !== e.pointerId) return;
    const { s: scale } = toDrawing(e.clientX, e.clientY);
    const dx = (e.clientX - s.x) / scale;
    const dy = (e.clientY - s.y) / scale;
    pan.current = { ...s, x: e.clientX, y: e.clientY };
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const endPan = () => {
    pan.current = null;
    setPanning(false);
  };

  const isSel = (kind: PfdTarget["kind"], id: string) => p.selected?.kind === kind && p.selected.id === id;
  const isHov = (kind: PfdTarget["kind"], id: string) => p.hovered?.kind === kind && p.hovered.id === id;
  const activate = (e: KeyboardEvent, t: PfdTarget) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      p.onSelect(t);
    }
  };

  return (
    <svg
      ref={svg}
      viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`}
      className={`absolute inset-0 size-full touch-none select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
      role="group"
      aria-label="Process flow diagram, schematic view"
      data-testid="pfd-2d"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
    >
      <defs>
        <linearGradient id="pfd-glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.24" />
          <stop offset="0.45" stopColor="var(--color-accent)" stopOpacity="0.07" />
          <stop offset="1" stopColor="var(--color-accent-2)" stopOpacity="0.1" />
        </linearGradient>
        <linearGradient id="pfd-glass-dim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-border-strong)" stopOpacity="0.16" />
          <stop offset="1" stopColor="var(--color-border-strong)" stopOpacity="0.03" />
        </linearGradient>
        <linearGradient id="pfd-sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.5" stopColor="white" stopOpacity="0.55" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <filter id="pfd-glow" x="-30%" y="-60%" width="160%" height="220%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
        {Object.entries(STREAM_COLOR).map(([t, c]) => (
          <marker key={t} id={`pfd-a-${t}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" fill={c} />
          </marker>
        ))}
      </defs>

      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        {EDGES_2D.map((ed) => {
          const pipe = pipeById(ed.pipe);
          const active = ed.routes.includes(p.route);
          const hi = isSel("pipe", ed.pipe) || isHov("pipe", ed.pipe);
          const color = STREAM_COLOR[ed.type];
          const s = active && pipe ? pipeStream(p.values, pipe) : undefined;
          const target: PfdTarget = { kind: "pipe", id: ed.pipe };
          return (
            <g
              key={ed.pipe}
              data-pipe={ed.pipe}
              opacity={active ? 1 : 0.3}
              className="cursor-pointer"
              onPointerEnter={() => p.onHover(target)}
              onPointerLeave={() => p.onHover(null)}
              onClick={() => p.onSelect(target)}
            >
              {active && <path d={ed.d} fill="none" stroke={color} strokeOpacity={hi ? 0.45 : 0.18} strokeWidth={hi ? 8 : 6} strokeLinecap="round" filter="url(#pfd-glow)" />}
              <path
                d={ed.d}
                fill="none"
                stroke={color}
                strokeWidth={hi ? 2.2 : 1.5}
                strokeOpacity={active ? 0.9 : 0.7}
                strokeDasharray={ed.routes.length === 0 ? "5 4" : undefined}
                markerEnd={`url(#pfd-a-${ed.type})`}
              />
              {active && p.animate && <path d={ed.d} fill="none" stroke="white" strokeOpacity={0.7} strokeWidth={1.2} strokeLinecap="round" className="flow-dash" style={{ strokeDasharray: "2 10" }} />}
              <path d={ed.d} fill="none" stroke="transparent" strokeWidth={12} />
              {p.streamLabels && ed.label && (
                <text x={ed.lx} y={ed.ly} fontSize="9.5" fill={color} className="num">
                  {ed.label}
                  {s && <tspan fill="var(--color-text-primary)">{` · ${fmt(s.mass_kg_h, 1)} kg/h`}</tspan>}
                </text>
              )}
            </g>
          );
        })}

        {UNITS.map((u) => {
          const on = inRoute.has(u.id);
          const sel = isSel("unit", u.id);
          const hov = isHov("unit", u.id);
          const target: PfdTarget = { kind: "unit", id: u.id };
          const { x, y, w } = u.svg;
          return (
            <g
              key={u.id}
              data-unit={u.id}
              role="button"
              tabIndex={0}
              aria-pressed={sel}
              aria-label={unitAriaLabel(u, on)}
              onClick={() => p.onSelect(target)}
              onDoubleClick={() => setView({ k: 2, x: VB.x + VB.w / 2 - 2 * (x + w / 2), y: VB.y + VB.h / 2 - 2 * (y + BOX_H / 2) })}
              onKeyDown={(e) => activate(e, target)}
              onPointerEnter={() => p.onHover(target)}
              onPointerLeave={() => p.onHover(null)}
              onFocus={() => p.onHover(target)}
              onBlur={() => p.onHover(null)}
              className="group cursor-pointer outline-none"
              opacity={on || sel ? 1 : 0.45}
            >
              {(sel || hov) && <rect x={x - 2} y={y - 2} width={w + 4} height={BOX_H + 4} rx={8} fill="none" stroke={sel ? "var(--color-accent-2)" : "var(--color-accent)"} strokeWidth={3} opacity={0.6} filter="url(#pfd-glow)" />}
              <rect
                x={x}
                y={y}
                width={w}
                height={BOX_H}
                rx={6}
                fill={on && u.modelled ? "url(#pfd-glass)" : "url(#pfd-glass-dim)"}
                stroke={sel ? "var(--color-accent-2)" : on ? "var(--color-accent)" : "var(--color-border-strong)"}
                strokeOpacity={sel ? 1 : on ? 0.75 : 0.6}
                strokeWidth={sel ? 1.5 : 1}
                strokeDasharray={u.modelled ? undefined : "4 3"}
              />
              <rect x={x + 8} y={y + 0.5} width={w - 16} height={1} fill="url(#pfd-sheen)" opacity={on ? 0.8 : 0.35} />
              <rect x={x - 3} y={y - 3} width={w + 6} height={BOX_H + 6} rx={8} fill="none" stroke="var(--color-accent-2)" strokeWidth={1} className="opacity-0 group-focus-visible:opacity-100" />
              <text x={x + 8} y={y + 16} fontSize="10" className="num" fill={on ? "var(--color-accent)" : "var(--color-text-secondary)"}>
                {u.id}
              </text>
              <text x={x + 8} y={y + 32} fontSize="11" fill="var(--color-text-primary)">
                {u.name}
              </text>
              <text x={x + w - 6} y={y + 16} fontSize={u.modelled ? 9 : 8} textAnchor="end" className="num" fill="var(--color-text-secondary)">
                {u.modelled ? (u.module ?? "") : "not modelled"}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
});
