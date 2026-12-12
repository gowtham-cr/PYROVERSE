/**
 * Display mappings of the Digital Twin (M6, MSD docs/methodology/digital-twin.md §5): temperature → colour, stream
 * colours, and linear interpolation of the stored M2 time series. No physics. Plant layout and particle density are in
 * plant/plantModel.ts (§11).
 */
import type { TwinTimeline } from "../../api/client";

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
