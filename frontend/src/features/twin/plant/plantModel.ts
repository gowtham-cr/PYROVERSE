/**
 * Plant layout of the Digital Twin (M6; plant redesign 2026-12-05, D-DT-12): where each piece of equipment stands,
 * the material-flow path of every flowsheet connection, and the mapping of a twin state (units and streams from the
 * backend) onto them.
 *
 * No physics and no values here. Every number shown in the plant comes from the twin state. Equipment without a
 * model (conveyor, feed preparation, dryer, gas cleaning, bio-oil receiver) is marked so, and only passes its
 * computed stream through unchanged. Geometry is conceptual and not to scale (D-DT-3).
 */
import type { TwinStream, TwinUnit } from "../../../api/client";
import type { Route } from "../../process/flowsheetModel";

export type V3 = [number, number, number];

// ---- Equipment -----------------------------------------------------------------------------------------------------

/**
 * unit: a solver unit of the flowsheet (computed outlet temperature, heat duty, closure);
 * boundary: a flowsheet end point (feed, agent supply, product collections), whose streams are computed;
 * auxiliary: plant equipment with no model, through which a computed stream passes unchanged;
 * placeholder: plant equipment with no model and no computed stream (bio-oil receiver).
 */
export type EquipmentKind = "unit" | "boundary" | "auxiliary" | "placeholder";

export type EquipmentShape =
  | "silo"
  | "conveyor"
  | "shredder"
  | "dryer"
  | "splitter"
  | "auger"
  | "cyclone"
  | "coolingScrew"
  | "condenser"
  | "receiver"
  | "charBin"
  | "gasifier"
  | "blower"
  | "ashBin"
  | "scrubber"
  | "holder";

export type AreaId = "feed" | "pyrolysis" | "vapour" | "gasification" | "cleaning";

export interface Equipment {
  id: string;
  name: string;
  kind: EquipmentKind;
  shape: EquipmentShape;
  area: AreaId;
  /** Twin node this equipment stands for: a unit id or a flowsheet boundary name. */
  node?: string;
  /** Auxiliary equipment: the flow segments inside it (active when a computed stream runs through them). */
  hosts?: string[];
  /** Placeholder equipment: the twin node whose presence makes it part of the route. */
  requires?: string;
  /** Plan position (y = 0 is the plant floor). */
  pos: V3;
  /** Height of the tag label above the floor. */
  labelY: number;
  /** Camera focus: centre height and radius of the equipment. */
  focus: { y: number; r: number };
  /** What the equipment does, in the words of the model specification where one exists. */
  role: string;
  /** How a modelled unit is drawn, where the drawing shows more than the model computes. */
  drawnAs?: string;
}

export const EQUIPMENT: Equipment[] = [
  {
    id: "F-101",
    name: "Biomass storage hopper",
    kind: "boundary",
    shape: "silo",
    area: "feed",
    node: "Feedstock",
    pos: [-17, 0, 0],
    labelY: 7.1,
    focus: { y: 3.2, r: 2.6 },
    role: "Holds the characterized feedstock. Flowsheet boundary “Feedstock”: the feed stream starts here at the set feed rate with its as-received composition.",
  },
  {
    id: "CV-101",
    name: "Feeding conveyor",
    kind: "auxiliary",
    shape: "conveyor",
    area: "feed",
    hosts: ["feed.belt"],
    pos: [-14.5, 0, 0],
    labelY: 2.9,
    focus: { y: 1.8, r: 3 },
    role: "Inclined belt conveyor that carries the feed to preparation. Not modelled: the feed stream passes unchanged.",
  },
  {
    id: "FP-101",
    name: "Feed preparation (shredder)",
    kind: "auxiliary",
    shape: "shredder",
    area: "feed",
    hosts: ["feed.prep"],
    pos: [-11.2, 0, 0],
    labelY: 3.4,
    focus: { y: 1.4, r: 1.8 },
    role: "Shredder that sizes the feed. Not modelled: the particle size used by the pyrolysis model is the value entered for the run, not a result of this step.",
  },
  {
    id: "D-101",
    name: "Rotary biomass dryer",
    kind: "auxiliary",
    shape: "dryer",
    area: "feed",
    hosts: ["feed.dryer"],
    pos: [-7, 0, 0],
    labelY: 4.7,
    focus: { y: 1.8, r: 3.2 },
    role: "Rotary drum dryer. Not modelled: the feed reaches the reactors at its as-received moisture, because drying is not part of the verified flowsheet.",
  },
  {
    id: "M-102",
    name: "Feed splitter",
    kind: "unit",
    shape: "splitter",
    area: "feed",
    node: "M-102",
    pos: [-3, 0, 0],
    labelY: 2.5,
    focus: { y: 1, r: 1.3 },
    role: "Divides the feed between the gasifier and the pyrolyzer at the set fraction (route D). Splitting conserves every component.",
    drawnAs: "Drawn as a flap diverter.",
  },
  {
    id: "R-201",
    name: "Auger pyrolysis reactor",
    kind: "unit",
    shape: "auger",
    area: "pyrolysis",
    node: "R-201",
    pos: [0.5, 0, 4.5],
    labelY: 3.3,
    focus: { y: 2, r: 3.4 },
    role: "Heats the feed along the temperature programme; primary kinetics (Thurner, Mann & Beck 1980) give the char, tar and gas yields. The heat duty needs measured product data.",
    drawnAs: "Drawn as an electrically heated auger reactor. The model is 0-D kinetics along the temperature programme, without reactor geometry.",
  },
  {
    id: "S-202",
    name: "Cyclone separator",
    kind: "unit",
    shape: "cyclone",
    area: "pyrolysis",
    node: "S-202",
    pos: [5.5, 0, 4.5],
    labelY: 6.3,
    focus: { y: 3, r: 2.2 },
    role: "Ideal separator: splits the pyrolyzer products into char and vapours plus gas.",
    drawnAs: "Drawn as a cyclone. The model is an ideal (complete) char/vapour split, not a cyclone efficiency model.",
  },
  {
    id: "C-205",
    name: "Char cooling screw",
    kind: "unit",
    shape: "coolingScrew",
    area: "pyrolysis",
    node: "C-205",
    pos: [5.5, 0, 1.8],
    labelY: 2.3,
    focus: { y: 1.2, r: 1.7 },
    role: "Transfers the char to the gasifier and cools it to 25 °C (route C). The heat removed is the sensible heat of the solids.",
    drawnAs: "Drawn as a water-jacketed screw conveyor.",
  },
  {
    id: "E-203",
    name: "Vapour condenser (vapour and gas collection)",
    kind: "boundary",
    shape: "condenser",
    area: "vapour",
    node: "Vapour and gas collection",
    pos: [10, 0, 4.5],
    labelY: 4.9,
    focus: { y: 2.6, r: 2.2 },
    role: "Flowsheet boundary “Vapour and gas collection”. Drawn as a condenser: condensation is not modelled, so the tar, water vapour and pyrolysis gas of the stream are not separated.",
  },
  {
    id: "T-204",
    name: "Bio-oil receiver",
    kind: "placeholder",
    shape: "receiver",
    area: "vapour",
    requires: "Vapour and gas collection",
    pos: [10.9, 0, 6.4],
    labelY: 2.7,
    focus: { y: 1, r: 1.3 },
    role: "Would collect condensed bio-oil. Not modelled: bio-oil is not separated from the vapour stream, so no bio-oil yield or level is computed.",
  },
  {
    id: "T-206",
    name: "Biochar collection bin",
    kind: "boundary",
    shape: "charBin",
    area: "pyrolysis",
    node: "Char collection",
    pos: [5.5, 0, 7],
    labelY: 1.9,
    focus: { y: 0.6, r: 1.3 },
    role: "Flowsheet boundary “Char collection”: receives the separated char with its ash and any unconverted feed.",
  },
  {
    id: "R-301",
    name: "Downdraft gasifier",
    kind: "unit",
    shape: "gasifier",
    area: "gasification",
    node: "R-301",
    pos: [1.5, 0, -4.5],
    labelY: 8.5,
    focus: { y: 3.8, r: 3.4 },
    role: "0-D chemical equilibrium (Gibbs minimization with solid carbon, 600–1200 °C) at the specified or adiabatic temperature, with the selected gasifying agent.",
    drawnAs: "Drawn as a downdraft gasifier. The model is 0-D equilibrium: the interior is drawn uniformly at the equilibrium temperature, and the zones are a conceptual outline without values.",
  },
  {
    id: "K-301",
    name: "Gasifying agent blower",
    kind: "boundary",
    shape: "blower",
    area: "gasification",
    node: "Agent supply",
    pos: [-1.5, 0, -8],
    labelY: 2.4,
    focus: { y: 1, r: 1.4 },
    role: "Flowsheet boundary “Agent supply”: air, oxygen or steam at the rate and temperature of the run's gasifier conditions.",
  },
  {
    id: "T-302",
    name: "Ash and residue bin",
    kind: "boundary",
    shape: "ashBin",
    area: "gasification",
    node: "Solid residue",
    pos: [1.5, 0, -2.5],
    labelY: 1.4,
    focus: { y: 0.4, r: 1 },
    role: "Flowsheet boundary “Solid residue”: receives the ash and any solid carbon left at equilibrium.",
  },
  {
    id: "G-401",
    name: "Gas cleaning (wet scrubber)",
    kind: "auxiliary",
    shape: "scrubber",
    area: "cleaning",
    hosts: ["clean.body"],
    pos: [6.5, 0, -4.5],
    labelY: 6.3,
    focus: { y: 2.8, r: 2.2 },
    role: "Wet scrubber column. Not modelled: the syngas is shown as it leaves the gasifier; cooling, tar and particulate removal are not computed.",
  },
  {
    id: "V-501",
    name: "Syngas holder and outlet",
    kind: "boundary",
    shape: "holder",
    area: "cleaning",
    node: "Product gas",
    pos: [11, 0, -4.5],
    labelY: 4.6,
    focus: { y: 2, r: 2.6 },
    role: "Flowsheet boundary “Product gas”: receives the syngas as computed at the gasifier outlet and passes it to the plant battery limit.",
  },
];

export const equipmentById = (id: string) => EQUIPMENT.find((e) => e.id === id);
/** Equipment that stands for a twin node (unit id or boundary name). */
export const equipmentForNode = (node: string) => EQUIPMENT.find((e) => e.node === node);

export const AREAS: { id: AreaId; label: string; center: [number, number]; size: [number, number] }[] = [
  { id: "feed", label: "Feed handling and preparation", center: [-10.5, 0], size: [16.8, 4.6] },
  { id: "pyrolysis", label: "Pyrolysis and char", center: [1.9, 5.1], size: [10.6, 6.2] },
  { id: "vapour", label: "Vapour recovery", center: [10.1, 5.3], size: [4.8, 5.4] },
  { id: "gasification", label: "Gasification", center: [0.4, -5.4], size: [7.4, 7.8] },
  { id: "cleaning", label: "Gas cleaning and syngas", center: [9.6, -4.5], size: [9.6, 5] },
];

// ---- Material-flow segments ----------------------------------------------------------------------------------------

/**
 * pipe: process line (vapour, gas); conveyor: enclosed solids line; internal: inside equipment (no line drawn, the
 * material is seen through the transparent walls); belt: on the open belt; placeholder: a line with no computed
 * stream, drawn dashed and never animated.
 */
export type SegmentKind = "pipe" | "conveyor" | "internal" | "belt" | "placeholder";

export interface Segment {
  id: string;
  kind: SegmentKind;
  points: V3[];
}

/** Points of a downward spiral (cyclone vortex): centre c, from y0 to y1, radius r0 to r1. */
export function spiral(c: V3, y0: number, y1: number, r0: number, r1: number, turns: number, n = 48): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = Math.PI + t * turns * Math.PI * 2;
    const r = r0 + (r1 - r0) * t;
    out.push([c[0] + Math.cos(a) * r, y0 + (y1 - y0) * t, c[2] + Math.sin(a) * r]);
  }
  return out;
}

const s = (id: string, kind: SegmentKind, points: V3[]): Segment => ({ id, kind, points });

export const SEGMENTS: Segment[] = [
  // Feed train: silo → belt → shredder → dryer → splitter position.
  s("feed.silo", "internal", [[-17, 1.3, 0], [-17, 0.67, 0]]),
  s("feed.belt", "belt", [[-17, 0.67, 0], [-12, 3.12, 0]]),
  s("feed.prep", "internal", [[-12, 3.12, 0], [-11.45, 2.5, 0], [-11.2, 1.0, 0], [-10.5, 0.5, 0]]),
  s("feed.toDryer", "conveyor", [[-10.5, 0.5, 0], [-10, 0.5, 0], [-10, 3.2, 0], [-9.35, 3.2, 0]]),
  s("feed.dryer", "internal", [[-9.35, 3.2, 0], [-9.35, 1.45, 0], [-4.95, 1.3, 0], [-4.6, 0.4, 0]]),
  s("feed.toSplit", "conveyor", [[-4.6, 0.4, 0], [-4, 0.4, 0], [-4, 2.0, 0], [-3, 2.0, 0], [-3, 1.6, 0]]),
  s("split.in", "internal", [[-3, 1.6, 0], [-3, 0.95, 0]]),
  s("split.outGas", "internal", [[-3, 0.95, 0], [-3, 0.85, -0.6]]),
  s("split.outPyro", "internal", [[-3, 0.95, 0], [-3, 0.85, 0.6]]),
  // Feed to the gasifier: bucket elevator up to the feed lock on top of R-301.
  s("split.toGas", "conveyor", [[-3, 0.85, -0.6], [-3, 0.85, -1.8], [-3, 7.6, -1.8], [-3, 7.6, -4.5], [1.5, 7.6, -4.5]]),
  s("gas.feedDrop", "conveyor", [[1.5, 7.6, -4.5], [1.5, 6.95, -4.5]]),
  s("gas.top", "internal", [[1.5, 6.95, -4.5], [1.5, 4.4, -4.5]]),
  // Feed to the pyrolyzer.
  s("split.toPyro", "conveyor", [[-3, 0.85, 0.6], [-3, 0.85, 2.0], [-3, 4.1, 2.0], [-3, 4.1, 4.5], [-1.5, 4.1, 4.5], [-1.5, 3.6, 4.5]]),
  s("pyro.feedIn", "internal", [[-1.5, 3.6, 4.5], [-1.5, 1.6, 4.5]]),
  s("pyro.bed", "internal", [[-1.5, 1.6, 4.5], [2.5, 1.6, 4.5], [2.5, 2.95, 4.5]]),
  s("pyro.toCyc", "pipe", [[2.5, 2.95, 4.5], [2.5, 4.1, 4.5], [4.75, 4.1, 4.5]]),
  s("cyc.in", "internal", [[4.75, 4.1, 4.5], [5.5, 4.0, 4.5]]),
  s("cyc.charDown", "internal", [[5.5, 4.0, 4.5], ...spiral([5.5, 0, 4.5], 3.85, 2.05, 0.46, 0.12, 3), [5.5, 1.35, 4.5]]),
  s("cyc.vapUp", "internal", [[5.5, 4.0, 4.5], [5.5, 5.3, 4.5]]),
  s("cyc.toBin", "conveyor", [[5.5, 1.35, 4.5], [5.5, 1.35, 7.0], [5.5, 1.05, 7.0]]),
  s("bin.in", "internal", [[5.5, 1.05, 7.0], [5.5, 0.6, 7.0]]),
  s("cyc.toCooler", "conveyor", [[5.5, 1.35, 4.5], [5.5, 1.35, 3.0]]),
  s("cooler.body", "internal", [[5.5, 1.35, 3.0], [5.5, 1.15, 2.6], [5.5, 1.15, 1.1], [5.5, 1.55, 0.95]]),
  s("cooler.toGas", "conveyor", [[5.5, 1.55, 0.95], [5.5, 7.6, 0.95], [5.5, 7.6, -4.5], [1.5, 7.6, -4.5]]),
  s("cyc.toCond", "pipe", [[5.5, 5.3, 4.5], [5.5, 5.7, 4.5], [8.3, 5.7, 4.5], [8.3, 3.0, 4.5], [8.75, 3.0, 4.5]]),
  s("cond.in", "internal", [[8.75, 3.0, 4.5], [10, 3.0, 4.5]]),
  s("cond.drain", "placeholder", [[10.9, 2.5, 4.5], [10.9, 2.1, 4.5], [10.9, 2.1, 6.4], [10.9, 1.75, 6.4]]),
  // Gasification line.
  s("agent.blower", "internal", [[-1.5, 0.85, -8], [-1.5, 1.75, -8]]),
  s("agent.duct", "pipe", [[-1.5, 1.75, -8], [-1.5, 3.3, -8], [-1.5, 3.3, -4.5], [0.3, 3.3, -4.5]]),
  s("agent.in", "internal", [[0.3, 3.3, -4.5], [1.5, 3.3, -4.5]]),
  s("gas.out", "internal", [[1.5, 3.3, -4.5], [1.5, 1.85, -4.5], [2.65, 1.85, -4.5]]),
  s("gas.toClean", "pipe", [[2.65, 1.85, -4.5], [4.3, 1.85, -4.5], [4.3, 1.0, -4.5], [5.75, 1.0, -4.5]]),
  s("clean.body", "internal", [[5.75, 1.0, -4.5], [6.5, 1.0, -4.5], [6.5, 5.3, -4.5]]),
  s("clean.toHolder", "pipe", [[6.5, 5.3, -4.5], [6.5, 5.7, -4.5], [9.2, 5.7, -4.5], [9.2, 2.6, -4.5], [9.7, 2.6, -4.5]]),
  s("holder.body", "internal", [[9.7, 2.6, -4.5], [11, 1.9, -4.5], [12.3, 1.0, -4.5]]),
  s("holder.out", "pipe", [[12.3, 1.0, -4.5], [14, 1.0, -4.5]]),
  s("gas.ash", "internal", [[1.5, 2.0, -4.5], [1.5, 1.0, -4.5]]),
  s("ash.drop", "conveyor", [[1.5, 1.0, -4.5], [1.5, 0.75, -4.5], [1.5, 0.75, -2.5], [1.5, 0.6, -2.5]]),
  s("ash.in", "internal", [[1.5, 0.6, -2.5], [1.5, 0.3, -2.5]]),
];

export const segmentById = new Map(SEGMENTS.map((x) => [x.id, x]));

const FEED = ["feed.silo", "feed.belt", "feed.prep", "feed.toDryer", "feed.dryer", "feed.toSplit", "split.in"];
const TO_GASIFIER = ["split.toGas", "gas.feedDrop", "gas.top"];
const TO_PYROLYZER = ["split.toPyro", "pyro.feedIn"];

/** Material-flow path of each flowsheet connection (source>target, as the flowsheet engine names them). */
export const CONNECTION_PATH: Record<string, string[]> = {
  "Feedstock>M-102": FEED,
  "Feedstock>R-301": [...FEED, "split.outGas", ...TO_GASIFIER],
  "Feedstock>R-201": [...FEED, "split.outPyro", ...TO_PYROLYZER],
  "M-102>R-301": ["split.outGas", ...TO_GASIFIER],
  "M-102>R-201": ["split.outPyro", ...TO_PYROLYZER],
  "Agent supply>R-301": ["agent.blower", "agent.duct", "agent.in"],
  "R-301>Product gas": ["gas.out", "gas.toClean", "clean.body", "clean.toHolder", "holder.body", "holder.out"],
  "R-301>Solid residue": ["gas.ash", "ash.drop", "ash.in"],
  "R-201>S-202": ["pyro.bed", "pyro.toCyc", "cyc.in"],
  "S-202>Char collection": ["cyc.charDown", "cyc.toBin", "bin.in"],
  "S-202>C-205": ["cyc.charDown", "cyc.toCooler"],
  "C-205>R-301": ["cooler.body", "cooler.toGas", "gas.feedDrop", "gas.top"],
  "S-202>Vapour and gas collection": ["cyc.vapUp", "cyc.toCond", "cond.in"],
};

/** Segments drawn although no stream ever runs in them (unmodelled connections). */
export const PLACEHOLDER_SEGMENTS = SEGMENTS.filter((x) => x.kind === "placeholder").map((x) => x.id);

// ---- Routes (conceptual preview without a run) ---------------------------------------------------------------------

/**
 * Connections of each template route as the flowsheet engine builds them (pyroverse_sim.flowsheet.engine, D-FS-4).
 * Used only to outline a route when no run is shown; a shown run always draws its own streams.
 */
export const ROUTE_CONNECTIONS: Record<Route, { source: string; target: string; kind: string }[]> = {
  A: [
    { source: "Feedstock", target: "R-301", kind: "solid" },
    { source: "Agent supply", target: "R-301", kind: "gas" },
    { source: "R-301", target: "Product gas", kind: "gas" },
    { source: "R-301", target: "Solid residue", kind: "solid" },
  ],
  B: [
    { source: "Feedstock", target: "R-201", kind: "solid" },
    { source: "R-201", target: "S-202", kind: "vapour" },
    { source: "S-202", target: "Char collection", kind: "solid" },
    { source: "S-202", target: "Vapour and gas collection", kind: "vapour" },
  ],
  C: [
    { source: "Feedstock", target: "R-201", kind: "solid" },
    { source: "R-201", target: "S-202", kind: "vapour" },
    { source: "S-202", target: "C-205", kind: "solid" },
    { source: "S-202", target: "Vapour and gas collection", kind: "vapour" },
    { source: "C-205", target: "R-301", kind: "solid" },
    { source: "Agent supply", target: "R-301", kind: "gas" },
    { source: "R-301", target: "Product gas", kind: "gas" },
    { source: "R-301", target: "Solid residue", kind: "solid" },
  ],
  D: [
    { source: "Feedstock", target: "M-102", kind: "solid" },
    { source: "M-102", target: "R-301", kind: "solid" },
    { source: "M-102", target: "R-201", kind: "solid" },
    { source: "Agent supply", target: "R-301", kind: "gas" },
    { source: "R-301", target: "Product gas", kind: "gas" },
    { source: "R-301", target: "Solid residue", kind: "solid" },
    { source: "R-201", target: "S-202", kind: "vapour" },
    { source: "S-202", target: "Char collection", kind: "solid" },
    { source: "S-202", target: "Vapour and gas collection", kind: "vapour" },
  ],
};

/** The flowsheet engine's description of each route (pyroverse_sim.flowsheet.engine.ROUTES). */
export const ROUTE_TEXT: Record<Route, string> = {
  A: "Direct gasification: feed → gasifier → product gas and solid residue",
  B: "Pyrolysis: feed → pyrolyzer → separator → char and vapour/gas collectors",
  C: "Pyrolysis then char gasification: feed → pyrolyzer → separator → char → gasifier",
  D: "Split feed: feed → splitter → gasifier (route A) and pyrolyzer (route B)",
};

export type RoutePreview = Route | "all";

// ---- Mapping a twin state onto the plant ---------------------------------------------------------------------------

export const dist = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

export function polylineLength(pts: readonly V3[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1]!, pts[i]!);
  return l;
}

/** Points of consecutive segments joined into one polyline (shared end points kept once). */
export function joinSegments(ids: readonly string[]): V3[] {
  const out: V3[] = [];
  for (const id of ids) {
    const seg = segmentById.get(id);
    if (!seg) continue;
    for (const p of seg.points) {
      const last = out[out.length - 1];
      if (!last || dist(last, p) > 1e-6) out.push(p);
    }
  }
  return out;
}

export interface PlantStream {
  /** Stream id from the twin (S1, S2-syngas, …), or the connection key in a route preview. */
  id: string;
  key: string;
  name: string;
  kind: string;
  source: string;
  target: string;
  segments: string[];
  points: V3[];
  length: number;
  /** No plant path is defined for this connection: drawn as a direct line between its equipment. */
  direct: boolean;
  /** The computed stream, or null in a route preview. */
  data: TwinStream | null;
}

/**
 * modelled: a solver unit of the shown run; boundary: a flowsheet end point of the shown run; passthrough: equipment
 * without a model that a computed stream passes through; placeholder: equipment without a model or stream, part of
 * the route; idle: part of the previewed route, no run shown; inactive: not part of the route.
 */
export type EquipmentState = "modelled" | "boundary" | "passthrough" | "placeholder" | "idle" | "inactive";

export interface PlantState {
  hasData: boolean;
  streams: PlantStream[];
  /** Segment id → id of the stream running in it. */
  segmentStream: Map<string, string>;
  equipment: Record<string, EquipmentState>;
  /** Streams whose end points the plant does not know (not drawn). */
  unmatched: string[];
}

function anchor(node: string): V3 | null {
  const e = equipmentForNode(node);
  return e ? [e.pos[0], e.focus.y, e.pos[2]] : null;
}

/**
 * The plant drawn for a twin state (`streams` from the backend) or, without one, for a route preview. Only topology
 * is derived here; values stay on the stream objects.
 */
export function plantState(units: readonly TwinUnit[], streams: readonly TwinStream[] | null, preview: RoutePreview): PlantState {
  const hasData = streams !== null;
  const connections: { id: string; source: string; target: string; kind: string; name: string; data: TwinStream | null }[] = hasData
    ? streams.map((x) => ({ id: x.id, source: x.source, target: x.target, kind: x.kind, name: x.name, data: x }))
    : (preview === "all" ? (Object.values(ROUTE_CONNECTIONS).flat() as { source: string; target: string; kind: string }[]) : ROUTE_CONNECTIONS[preview])
        .filter((c, i, all) => all.findIndex((d) => d.source === c.source && d.target === c.target) === i)
        .map((c) => ({ id: `${c.source}>${c.target}`, ...c, name: `${c.source} → ${c.target}`, data: null }));

  const out: PlantStream[] = [];
  const unmatched: string[] = [];
  for (const c of connections) {
    const key = `${c.source}>${c.target}`;
    const path = CONNECTION_PATH[key];
    if (path) {
      const points = joinSegments(path);
      out.push({ ...c, key, segments: path, points, length: polylineLength(points), direct: false });
      continue;
    }
    const a = anchor(c.source);
    const b = anchor(c.target);
    if (!a || !b) {
      unmatched.push(c.id);
      continue;
    }
    out.push({ ...c, key, segments: [], points: [a, b], length: dist(a, b), direct: true });
  }

  const segmentStream = new Map<string, string>();
  for (const x of out) for (const id of x.segments) if (!segmentStream.has(id)) segmentStream.set(id, x.id);
  const nodes = new Set(out.flatMap((x) => [x.source, x.target]));
  const unitIds = new Set(units.map((u) => u.id));

  const equipment: Record<string, EquipmentState> = {};
  for (const e of EQUIPMENT) {
    let inRoute: boolean;
    if (e.kind === "unit") inRoute = hasData ? unitIds.has(e.node!) : nodes.has(e.node!);
    else if (e.kind === "boundary") inRoute = nodes.has(e.node!);
    else if (e.kind === "auxiliary") inRoute = (e.hosts ?? []).some((h) => segmentStream.has(h));
    else inRoute = nodes.has(e.requires!);
    if (!inRoute) equipment[e.id] = "inactive";
    else if (!hasData) equipment[e.id] = "idle";
    else equipment[e.id] = e.kind === "unit" ? "modelled" : e.kind === "boundary" ? "boundary" : e.kind === "auxiliary" ? "passthrough" : "placeholder";
  }
  return { hasData, streams: out, segmentStream, equipment, unmatched };
}

/** Streams entering and leaving the equipment that stands for a node (computed streams only). */
export function streamsAt(state: PlantState, e: Equipment) {
  if (e.node) {
    return {
      inlets: state.streams.filter((x) => x.target === e.node),
      outlets: state.streams.filter((x) => x.source === e.node),
      through: [] as PlantStream[],
    };
  }
  const hosts = new Set(e.hosts ?? []);
  const through = state.streams.filter((x) => x.segments.some((id) => hosts.has(id)) || (e.requires !== undefined && x.target === e.requires));
  return { inlets: [] as PlantStream[], outlets: [] as PlantStream[], through };
}

// ---- Display mappings ----------------------------------------------------------------------------------------------

/** Particles per scene unit of line for the largest computed flow (D-DT-5: density ∝ mass flow). */
export const PARTICLE_DENSITY = 2.4;
export const MAX_STREAM_PARTICLES = 160;

/**
 * Particle count of a line: its density along the line is proportional to the stream's computed mass flow relative
 * to the largest flow of the run, so longer lines carry more particles at the same density. At least one particle
 * on any line with flow; none without flow.
 */
export function particleCount(mass: number, maxMass: number, length: number): number {
  if (!(mass > 0) || !(maxMass > 0) || !(length > 0)) return 0;
  return Math.min(MAX_STREAM_PARTICLES, Math.max(1, Math.round((PARTICLE_DENSITY * length * mass) / maxMass)));
}

// ---- Selection and camera ------------------------------------------------------------------------------------------

export type { ZoneKey } from "../ReactorScene";

/** What the user selected: a solver unit, a stream, other equipment, or a conceptual gasifier zone. */
export type Selection = { kind: "unit" | "stream" | "equipment" | "zone"; id: string } | null;

export type ViewPreset = "plant" | "feed" | "pyrolysis" | "gasification" | "top";

export type ViewCommand =
  | { type: "preset"; preset: ViewPreset; nonce: number }
  | { type: "zoomIn" | "zoomOut" | "reset"; nonce: number }
  | { type: "focus"; id: string; nonce: number };

export const VIEW_PRESETS: { value: ViewPreset; label: string; areas: AreaId[] | "all" }[] = [
  { value: "plant", label: "Plant", areas: "all" },
  { value: "feed", label: "Feed", areas: ["feed"] },
  { value: "pyrolysis", label: "Pyrolysis", areas: ["pyrolysis", "vapour"] },
  { value: "gasification", label: "Gasification", areas: ["gasification", "cleaning"] },
  { value: "top", label: "Top", areas: "all" },
];

/** Equipment id for a selection, if the selection is a piece of equipment. */
export function selectedEquipmentId(sel: Selection): string | null {
  if (!sel) return null;
  if (sel.kind === "equipment") return sel.id;
  if (sel.kind === "unit") return equipmentForNode(sel.id)?.id ?? null;
  if (sel.kind === "zone") return "R-301";
  return null;
}

/** Selection made by picking a piece of equipment: solver units select their unit. */
export function selectionForEquipment(e: Equipment): Selection {
  return e.kind === "unit" ? { kind: "unit", id: e.node! } : { kind: "equipment", id: e.id };
}
