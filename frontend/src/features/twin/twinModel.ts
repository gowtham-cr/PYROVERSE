/**
 * Display mappings of the Digital Twin v1 (M6, MSD docs/methodology/digital-twin.md §5). No physics: temperature →
 * colour, mass flow → particle count, layout by flow order, and linear interpolation of the stored M2 time series.
 */
import type { TwinStream, TwinTimeline, TwinUnit } from "../../api/client";

/** matplotlib "inferno" restricted to 0.2–1.0 (indices 51 … 255 of _cm_listed.py), so 25 °C stays visible. */
export const INFERNO = ["#420a68", "#6c186e", "#932667", "#bc3754", "#dd513a", "#f3761b", "#fca50a", "#f6d746", "#fcffa4"];
export const NO_TEMPERATURE = "#64748b";

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function temperatureColor(t: number | null | undefined, [lo, hi]: readonly [number, number]): string {
  if (t === null || t === undefined || !Number.isFinite(t)) return NO_TEMPERATURE;
  const x = Math.min(1, Math.max(0, (t - lo) / (hi - lo))) * (INFERNO.length - 1);
  const i = Math.min(INFERNO.length - 2, Math.floor(x));
  const f = x - i;
  const a = hex(INFERNO[i]!);
  const b = hex(INFERNO[i + 1]!);
  return `#${a.map((v, k) => Math.round(v + (b[k]! - v) * f).toString(16).padStart(2, "0")).join("")}`;
}

export const STREAM_COLOR: Record<string, string> = { solid: "#E69F00", vapour: "#CC79A7", gas: "#22d3ee", liquid: "#56B4E9" };
export const MAX_PARTICLES = 28;

/** Particle count per stream ∝ its mass flow relative to the largest flow (at least 1 for any flow). */
export function particleCounts(streams: TwinStream[]): Record<string, number> {
  const max = Math.max(...streams.map((s) => s.mass_kg_h), 0);
  return Object.fromEntries(streams.map((s) => [s.id, s.mass_kg_h > 0 && max > 0 ? Math.max(1, Math.round((MAX_PARTICLES * s.mass_kg_h) / max)) : 0]));
}

export type NodeKind = TwinUnit["kind"] | "source" | "sink";
export interface PlantNode {
  id: string;
  label: string;
  kind: NodeKind | string;
  unit?: TwinUnit;
  x: number;
  z: number;
}

/** Nodes (units and boundary ends) placed in columns by flow order, rows spread within a column. */
export function layout(units: TwinUnit[], streams: TwinStream[], spacing = 3.4): PlantNode[] {
  const unitById = new Map(units.map((u) => [u.id, u]));
  const ids = new Set<string>();
  for (const s of streams) ids.add(s.source).add(s.target);
  const preds = new Map<string, string[]>([...ids].map((i) => [i, []]));
  for (const s of streams) preds.get(s.target)!.push(s.source);
  const depth = new Map<string, number>();
  const d = (id: string, seen = new Set<string>()): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const p = preds.get(id) ?? [];
    const v = p.length === 0 ? 0 : Math.max(...p.map((x) => d(x, seen))) + 1;
    depth.set(id, v);
    return v;
  };
  for (const id of ids) d(id);
  // Sources that only feed one unit sit one column before it (e.g. the gasifying agent).
  for (const s of streams) if ((preds.get(s.source) ?? []).length === 0 && !unitById.has(s.source)) depth.set(s.source, Math.max(0, d(s.target) - 1));
  const columns = new Map<number, string[]>();
  for (const id of [...ids].sort()) {
    const c = depth.get(id)!;
    columns.set(c, [...(columns.get(c) ?? []), id]);
  }
  const maxCol = Math.max(...columns.keys());
  const nodes: PlantNode[] = [];
  for (const [c, members] of columns) {
    members.forEach((id, i) => {
      const u = unitById.get(id);
      const isSource = !u && (preds.get(id) ?? []).length === 0;
      nodes.push({
        id,
        label: u ? `${u.id} ${u.name}` : id,
        kind: u ? u.kind : isSource ? "source" : "sink",
        unit: u,
        x: (c - maxCol / 2) * spacing,
        z: (i - (members.length - 1) / 2) * 4.2,
      });
    });
  }
  return nodes;
}

/** Linear interpolation of the stored M2 time series at t (min), for display between computed points. */
export function sampleTimeline(tl: TwinTimeline, t: number) {
  const ts = tl.t_min;
  const tc = Math.min(ts[ts.length - 1]!, Math.max(ts[0]!, t));
  let lo = 0;
  let hi = ts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ts[mid]! <= tc) lo = mid;
    else hi = mid;
  }
  const f = ts[hi] === ts[lo] ? 0 : (tc - ts[lo]!) / (ts[hi]! - ts[lo]!);
  const lerp = (a: number[]) => a[lo]! + (a[hi]! - a[lo]!) * f;
  const nearest = f < 0.5 ? lo : hi;
  return {
    t: tc,
    temperature_c: lerp(tl.temperature_c),
    fractions: Object.fromEntries(Object.entries(tl.fractions).map(([k, v]) => [k, lerp(v)])) as Record<string, number>,
    nearestIndex: nearest,
    nearestT: ts[nearest]!,
  };
}

export const PLAYBACK_SPEEDS = [60, 300, 1200] as const;
