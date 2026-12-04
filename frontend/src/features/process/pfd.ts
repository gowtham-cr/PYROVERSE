/**
 * Process flow diagram data shared by the 3D flowsheet and the 2D schematic.
 *
 * Topology follows the sequential-modular solver (flowsheet.engine): the feed stream starts at "Feedstock", route D
 * splits it at M-102, route C cools the char at C-205. Geometry is conceptual, not to scale. Units drawn as ghosts
 * (E-203, T-204, B-401) have no verified model and are part of no v1 route.
 */
import type { FlowsheetOut } from "../../api/client";
import type { Route } from "./flowsheetModel";

export type StreamType = "solid" | "vapour" | "gas" | "liquid" | "heat";

/** Okabe–Ito stream colours (colour-blind safe), shared with the results charts. */
export const STREAM_COLOR: Record<StreamType, string> = {
  solid: "#E69F00",
  vapour: "#CC79A7",
  gas: "#22d3ee",
  liquid: "#56B4E9",
  heat: "#f59e0b",
};

export type UnitShape = "hopper" | "splitter" | "kiln" | "cyclone" | "screw" | "exchanger" | "tank" | "combustor" | "gasifier";

export interface PfdUnit {
  id: string;
  name: string;
  module?: string;
  modelled: boolean;
  inlets: { name: string; type: StreamType; from: string }[];
  outlets: { name: string; type: StreamType; to: string }[];
  /** 3D placement on the ground plane and the drawn equipment shape. */
  at: { x: number; z: number; shape: UnitShape; labelY: number };
  /** Box in the 2D schematic (viewBox 840 × 350). */
  svg: { x: number; y: number; w: number };
}

export const UNITS: PfdUnit[] = [
  {
    id: "F-101", name: "Biomass feeder", modelled: true,
    inlets: [{ name: "Biomass", type: "solid", from: "Feedstock (characterization run)" }],
    outlets: [{ name: "Biomass", type: "solid", to: "R-201 (routes B, C), R-301 (route A) or M-102 (route D)" }],
    at: { x: -9.5, z: 0, shape: "hopper", labelY: 3.0 }, svg: { x: 20, y: 150, w: 110 },
  },
  {
    id: "M-102", name: "Feed splitter", module: "M3", modelled: true,
    inlets: [{ name: "Biomass", type: "solid", from: "F-101" }],
    outlets: [{ name: "Feed to gasifier", type: "solid", to: "R-301" }, { name: "Feed to pyrolyzer", type: "solid", to: "R-201" }],
    at: { x: -6.5, z: 0, shape: "splitter", labelY: 1.95 }, svg: { x: 180, y: 250, w: 110 },
  },
  {
    id: "R-201", name: "Pyrolyzer", module: "M2", modelled: true,
    inlets: [{ name: "Biomass", type: "solid", from: "F-101 or M-102" }, { name: "Process heat", type: "heat", from: "External (heat duty)" }],
    outlets: [{ name: "Char + vapours + gas", type: "vapour", to: "S-202" }],
    at: { x: -3, z: -3, shape: "kiln", labelY: 2.35 }, svg: { x: 180, y: 150, w: 110 },
  },
  {
    id: "S-202", name: "Char/vapour separator", modelled: true,
    inlets: [{ name: "Char + vapours + gas", type: "vapour", from: "R-201" }],
    outlets: [{ name: "Char", type: "solid", to: "C-205 (route C) or char collection" }, { name: "Vapours + gas", type: "vapour", to: "Vapour and gas collection" }],
    at: { x: 1, z: -3, shape: "cyclone", labelY: 3.85 }, svg: { x: 340, y: 150, w: 130 },
  },
  {
    id: "C-205", name: "Char transfer and cooling", module: "M3", modelled: true,
    inlets: [{ name: "Char", type: "solid", from: "S-202" }],
    outlets: [{ name: "Char to gasifier (25 °C)", type: "solid", to: "R-301" }],
    at: { x: 1, z: 0.8, shape: "screw", labelY: 1.35 }, svg: { x: 350, y: 228, w: 150 },
  },
  {
    id: "E-203", name: "Condenser", modelled: false,
    inlets: [{ name: "Vapours + gas", type: "vapour", from: "S-202" }],
    outlets: [{ name: "Bio-oil", type: "liquid", to: "T-204" }, { name: "Non-condensable gas", type: "gas", to: "B-401" }],
    at: { x: 4.6, z: -5, shape: "exchanger", labelY: 2.2 }, svg: { x: 520, y: 60, w: 110 },
  },
  {
    id: "T-204", name: "Bio-oil collector", modelled: false,
    inlets: [{ name: "Bio-oil", type: "liquid", from: "E-203" }], outlets: [],
    at: { x: 8.6, z: -6.4, shape: "tank", labelY: 2.55 }, svg: { x: 690, y: 20, w: 120 },
  },
  {
    id: "B-401", name: "Combustor / heat recovery", modelled: false,
    inlets: [{ name: "Non-condensable gas", type: "gas", from: "E-203" }, { name: "Combustion air", type: "gas", from: "Ambient" }],
    outlets: [{ name: "Process heat", type: "heat", to: "R-201" }, { name: "Flue gas", type: "gas", to: "Stack" }],
    at: { x: 8.6, z: -2.6, shape: "combustor", labelY: 3.3 }, svg: { x: 680, y: 110, w: 150 },
  },
  {
    id: "R-301", name: "Downdraft gasifier", module: "M4", modelled: true,
    inlets: [{ name: "Biomass (A, D) or char (C)", type: "solid", from: "F-101, M-102 or C-205" }, { name: "Gasifying agent", type: "gas", from: "Air / O₂ / steam supply" }],
    outlets: [{ name: "Syngas", type: "gas", to: "Product gas" }, { name: "Ash + residual char", type: "solid", to: "Solid residue" }],
    at: { x: 5, z: 3, shape: "gasifier", labelY: 4.45 }, svg: { x: 560, y: 250, w: 130 },
  },
];

export const unitById = (id: string) => UNITS.find((u) => u.id === id);

/** What each unit does, in the words of its model specification (shown in the equipment inspector). */
export const UNIT_ROLE: Record<string, string> = {
  "F-101": "Meters the characterized feedstock into the process at the set feed rate. Not a solver unit: it passes the feed stream through unchanged.",
  "M-102": "Divides the feed between the gasifier and the pyrolyzer at the set fraction (route D). Splitting conserves every component.",
  "R-201": "Heats the feed along the temperature programme; primary kinetics (Thurner, Mann & Beck 1980) give the char, tar and gas yields. The heat duty needs measured product data.",
  "S-202": "Ideal separator: splits the pyrolyzer products into char and vapours plus gas.",
  "C-205": "Transfers the char to the gasifier and cools it to 25 °C (route C). The heat removed is the sensible heat of the solids.",
  "E-203": "Would condense bio-oil from the pyrolysis vapours. No verified model yet.",
  "T-204": "Would collect the condensed bio-oil. No verified model yet.",
  "B-401": "Would burn the non-condensable gas to supply pyrolyzer heat. Heat integration is not modelled yet.",
  "R-301": "0-D chemical equilibrium (Gibbs minimization with solid carbon, 600–1200 °C) at the specified or adiabatic temperature, with the selected gasifying agent.",
};

/** A diagram element the user selected or points at. */
export type PfdTarget = { kind: "unit" | "pipe"; id: string };

export const pipeById = (id: string) => PIPES.find((p) => p.id === id);
export const pipeInRoute = (p: Pipe, route: Route) => p.routes.includes(route);
export const terminalInRoute = (t: Terminal, route: Route) => t.routes.includes(route);

/** Distance between two points. */
export const dist = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/**
 * Shortens a polyline by `start` at its first point and `end` at its last, walking along the segments, so a pipe
 * drawn through unit centres stops at the vessel walls.
 */
export function trimPolyline(points: readonly V3[], [start, end]: readonly [number, number]): V3[] {
  const walk = (pts: V3[], d: number): V3[] => {
    let rest = d;
    const out = [...pts];
    while (out.length > 1 && rest > 0) {
      const len = dist(out[0]!, out[1]!);
      if (len > rest) {
        const f = rest / len;
        const [a, b] = [out[0]!, out[1]!];
        out[0] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
        return out;
      }
      rest -= len;
      out.shift();
    }
    return out;
  };
  return walk(walk([...points], start).reverse(), end).reverse();
}

/** Midpoint of the longest segment: where a pipe's label sits. */
export function labelAnchor(points: readonly V3[]): V3 {
  let best = 0;
  for (let i = 1; i < points.length - 1; i++) if (dist(points[i]!, points[i + 1]!) > dist(points[best]!, points[best + 1]!)) best = i;
  const [a, b] = [points[best]!, points[best + 1]!];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

/** Accessible name of a unit control; the wording is shared by every view of the diagram. */
export const unitAriaLabel = (u: PfdUnit, inRoute: boolean) =>
  `${u.id} ${u.name}${inRoute ? ", in the selected route" : ""}${u.modelled ? "" : ", not modelled"}`;

/** Flowsheet boundary: where streams enter or leave (solver names). */
export interface Terminal {
  id: string;
  name: string;
  x: number;
  z: number;
  routes: Route[];
}

export const TERMINALS: Terminal[] = [
  { id: "feed", name: "Feedstock", x: -12.6, z: 0, routes: ["A", "B", "C", "D"] },
  { id: "char", name: "Char collection", x: -1.7, z: -1.2, routes: ["B", "D"] },
  { id: "agent", name: "Agent supply", x: 5, z: 6.6, routes: ["A", "C", "D"] },
  { id: "gas", name: "Product gas", x: 9, z: 3, routes: ["A", "C", "D"] },
  { id: "residue", name: "Solid residue", x: 7.6, z: 4.8, routes: ["A", "C", "D"] },
  { id: "stack", name: "Stack", x: 11.4, z: -2.6, routes: [] },
];

export type V3 = readonly [number, number, number];

export interface Pipe {
  id: string;
  type: StreamType;
  label: string;
  /** Routes in which the solver computes this stream; empty for streams of unmodelled units. */
  routes: Route[];
  /** Orthogonal route through the plant (unit centres at nozzle height), corners rounded when drawn. */
  points: V3[];
  /** Distance trimmed from each end so the pipe stops at the vessel wall. */
  trim: readonly [number, number];
  /** Matches the solver stream this pipe carries, to label it with computed values. */
  source?: string;
  target?: string;
}

export const PIPES: Pipe[] = [
  { id: "feed", type: "solid", label: "biomass", routes: ["A", "B", "C", "D"], source: "Feedstock", points: [[-12.6, 0.9, 0], [-9.5, 0.9, 0]], trim: [0.3, 0.55] },
  { id: "f-r201", type: "solid", label: "biomass", routes: ["B", "C"], source: "Feedstock", target: "R-201", points: [[-9.5, 0.9, 0], [-9.5, 0.9, -3.3], [-3, 0.9, -3.3]], trim: [0.55, 1.5] },
  { id: "f-m102", type: "solid", label: "biomass", routes: ["D"], source: "Feedstock", target: "M-102", points: [[-9.5, 0.9, 0], [-6.5, 0.9, 0]], trim: [0.55, 0.36] },
  { id: "m102-r201", type: "solid", label: "feed to pyrolyzer", routes: ["D"], source: "M-102", target: "R-201", points: [[-6.5, 0.9, 0], [-6.5, 0.9, -2.7], [-3, 0.9, -2.7]], trim: [0.36, 1.5] },
  { id: "m102-r301", type: "solid", label: "feed to gasifier", routes: ["D"], source: "M-102", target: "R-301", points: [[-6.5, 0.9, 0], [-6.5, 0.9, 2.6], [3.0, 0.9, 2.6], [3.0, 3.1, 2.6], [5, 3.1, 2.6]], trim: [0.36, 0.72] },
  { id: "f-r301", type: "solid", label: "biomass", routes: ["A"], source: "Feedstock", target: "R-301", points: [[-9.5, 0.9, 0], [-9.5, 0.9, 3.4], [3.4, 0.9, 3.4], [3.4, 3.1, 3.4], [5, 3.1, 3.4]], trim: [0.55, 0.72] },
  { id: "r201-s202", type: "vapour", label: "char + vapours + gas", routes: ["B", "C", "D"], source: "R-201", target: "S-202", points: [[-3, 1.1, -3], [-0.3, 1.1, -3], [-0.3, 2.35, -3], [1, 2.35, -3]], trim: [1.5, 0.55] },
  // The solver ends the vapours at a boundary ("Vapour and gas collection"); it is drawn up to the inlet of the
  // condenser E-203, which has no model yet.
  { id: "s202-vap", type: "vapour", label: "vapours + gas", routes: ["B", "C", "D"], source: "S-202", target: "Vapour and gas collection", points: [[1, 3.2, -3], [1, 3.6, -3], [1, 3.6, -5], [2.5, 3.6, -5], [2.5, 1.2, -5], [4.6, 1.2, -5]], trim: [0, 1.25] },
  { id: "s202-char", type: "solid", label: "char", routes: ["B", "D"], source: "S-202", target: "Char collection", points: [[1, 0.8, -3], [1, 0.42, -3], [1, 0.42, -1.2], [-1.7, 0.42, -1.2]], trim: [0, 0.34] },
  { id: "s202-c205", type: "solid", label: "char", routes: ["C"], source: "S-202", target: "C-205", points: [[1, 0.8, -3], [1, 0.42, -3], [1, 0.42, 0.8]], trim: [0, 0.3] },
  { id: "c205-r301", type: "solid", label: "char, 25 °C", routes: ["C"], source: "C-205", target: "R-301", points: [[1, 0.5, 0.8], [2.4, 0.5, 0.8], [2.4, 3.1, 0.8], [2.4, 3.1, 3], [5, 3.1, 3]], trim: [0.8, 0.78] },
  { id: "agent", type: "gas", label: "agent", routes: ["A", "C", "D"], source: "Agent supply", points: [[5, 1.7, 6.6], [5, 1.7, 3]], trim: [0.3, 0.5] },
  { id: "syngas", type: "gas", label: "syngas", routes: ["A", "C", "D"], source: "R-301", target: "Product gas", points: [[5, 1.2, 3], [9, 1.2, 3]], trim: [0.72, 0.3] },
  { id: "residue", type: "solid", label: "ash + residual char", routes: ["A", "C", "D"], source: "R-301", target: "Solid residue", points: [[5, 0.42, 3], [5, 0.42, 4.8], [7.6, 0.42, 4.8]], trim: [0.3, 0.32] },
  { id: "bio-oil", type: "liquid", label: "bio-oil", routes: [], points: [[4.6, 0.85, -5], [4.6, 0.85, -6.4], [8.6, 0.85, -6.4]], trim: [0.45, 0.62] },
  { id: "ncg", type: "gas", label: "NCG", routes: [], points: [[4.6, 1.2, -5], [7, 1.2, -5], [7, 1.2, -2.6], [8.6, 1.2, -2.6]], trim: [1.25, 0.72] },
  { id: "heat", type: "heat", label: "process heat (heat integration not modelled yet)", routes: [], points: [[8.6, 0.25, -2.6], [8.6, 0.25, -1.7], [-3, 0.25, -1.7], [-3, 1.1, -1.7], [-3, 1.1, -3]], trim: [0.72, 0.62] },
  { id: "flue", type: "gas", label: "flue gas", routes: [], points: [[8.6, 2.6, -2.6], [11.4, 2.6, -2.6]], trim: [0.72, 0.3] },
];

/** 2D schematic edges (viewBox 840 × 350), drawn in the same stream colours. */
/** `pipe` names the 3D pipe carrying the same solver stream, so both views share hover, selection and values. */
export const EDGES_2D: { d: string; type: StreamType; routes: Route[]; pipe: string; label?: string; lx?: number; ly?: number }[] = [
  { d: "M130 172 H180", type: "solid", routes: ["B", "C"], pipe: "f-r201" },
  { d: "M75 194 V272 H180", type: "solid", routes: ["D"], pipe: "f-m102" },
  { d: "M215 250 V194", type: "solid", routes: ["D"], pipe: "m102-r201" },
  { d: "M290 286 H560", type: "solid", routes: ["D"], label: "feed to gasifier", lx: 300, ly: 280, pipe: "m102-r301" },
  { d: "M45 194 V330 H600 V294", type: "solid", routes: ["A"], label: "biomass (route A)", lx: 60, ly: 324, pipe: "f-r301" },
  { d: "M290 172 H340", type: "vapour", routes: ["B", "C", "D"], pipe: "r201-s202" },
  { d: "M405 150 V82 H520", type: "vapour", routes: ["B", "C", "D"], label: "vapours + gas", lx: 412, ly: 76, pipe: "s202-vap" },
  { d: "M470 186 H520", type: "solid", routes: ["B", "D"], label: "char", lx: 476, ly: 180, pipe: "s202-char" },
  { d: "M420 194 V228", type: "solid", routes: ["C"], label: "char", lx: 426, ly: 214, pipe: "s202-c205" },
  { d: "M500 262 H560", type: "solid", routes: ["C"], pipe: "c205-r301" },
  { d: "M630 70 H660 V42 H690", type: "liquid", routes: [], label: "bio-oil", lx: 636, ly: 36, pipe: "bio-oil" },
  { d: "M630 94 H660 V132 H680", type: "gas", routes: [], label: "NCG", lx: 636, ly: 126, pipe: "ncg" },
  { d: "M755 154 V210 H255 V194", type: "heat", routes: [], label: "process heat (heat integration not modelled yet)", lx: 300, ly: 222, pipe: "heat" },
  { d: "M690 272 H800", type: "gas", routes: ["A", "C", "D"], label: "syngas", lx: 720, ly: 266, pipe: "syngas" },
  { d: "M625 294 V330 H660", type: "solid", routes: ["A", "C", "D"], label: "ash", lx: 666, ly: 334, pipe: "residue" },
  { d: "M520 312 H580 V294", type: "gas", routes: ["A", "C", "D"], label: "agent", lx: 524, ly: 306, pipe: "agent" },
];

/** Height at which a terminal's pipe leaves or enters the flowsheet boundary (from the pipe that touches it). */
export function terminalY(t: Terminal): number | undefined {
  for (const p of PIPES) {
    for (const q of [p.points[0]!, p.points[p.points.length - 1]!]) if (q[0] === t.x && q[2] === t.z) return q[1];
  }
  return undefined;
}

/** Camera views of the 3D diagram: isometric, plan (from above) and elevation (from the front). */
export type ViewPreset = "iso" | "plan" | "elevation";
export type ViewRequest = { type: "zoomIn" | "zoomOut" | "reset" } | { type: "preset"; preset: ViewPreset } | { type: "focus"; id: string };
/** One-shot request to the active view; `nonce` makes a repeated request distinct. */
export type ViewCommand = ViewRequest & { nonce: number };

type SolvedStream = FlowsheetOut["streams"][number];
type SolvedUnit = FlowsheetOut["units"][number];

/** The solver stream a pipe carries in this result, if the route computes it. */
export function pipeStream(result: FlowsheetOut | null, pipe: Pipe): SolvedStream | undefined {
  if (!result || !pipe.source) return undefined;
  return result.streams.find((s) => s.source === pipe.source && (pipe.target === undefined || s.target === pipe.target));
}

/** Computed balance and streams of a diagram unit. F-101 is not a solver unit: it passes the feed stream through. */
export function unitResult(result: FlowsheetOut | null, id: string): { unit?: SolvedUnit; inlets: SolvedStream[]; outlets: SolvedStream[] } | null {
  if (!result) return null;
  if (id === "F-101") {
    const feed = result.streams.filter((s) => s.source === "Feedstock");
    return { inlets: feed, outlets: feed };
  }
  const unit = result.units.find((u) => u.id === id);
  if (!unit) return null;
  return {
    unit,
    inlets: result.streams.filter((s) => s.target === id),
    outlets: result.streams.filter((s) => s.source === id),
  };
}
