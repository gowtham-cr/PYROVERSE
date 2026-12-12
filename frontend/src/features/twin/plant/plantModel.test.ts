import { describe, expect, it } from "vitest";
import type { TwinStream, TwinUnit } from "../../../api/client";
import {
  CONNECTION_PATH,
  dist,
  EQUIPMENT,
  equipmentForNode,
  MAX_STREAM_PARTICLES,
  particleCount,
  plantState,
  ROUTE_CONNECTIONS,
  segmentById,
  selectedEquipmentId,
  streamsAt,
} from "./plantModel";

const unit = (id: string): TwinUnit => ({
  id,
  name: id,
  kind: "unit",
  temperature_c: 375,
  temperature_note: "",
  heat_kw: null,
  inlets: [],
  outlets: [],
  metrics: [],
  mass_residual: 0,
  element_residual: null,
  energy_residual: null,
  passed: true,
  representation: "",
});
const stream = (id: string, source: string, target: string, kind: string, mass: number): TwinStream => ({
  id,
  name: id,
  source,
  target,
  kind,
  mass_kg_h: mass,
  temperature_c: 25,
  energy_kw: null,
  components_kg_h: {},
});

// Route B as the backend returns it (twin of an M2 run).
const UNITS_B = [unit("R-201"), unit("S-202")];
const STREAMS_B = [
  stream("S1", "Feedstock", "R-201", "solid", 50),
  stream("S3", "R-201", "S-202", "vapour", 50),
  stream("S4", "S-202", "Char collection", "solid", 15),
  stream("S5", "S-202", "Vapour and gas collection", "vapour", 35),
];

describe("plant layout", () => {
  it("routes every connection along continuous, existing segments", () => {
    for (const [key, path] of Object.entries(CONNECTION_PATH)) {
      for (let i = 0; i < path.length; i++) {
        const seg = segmentById.get(path[i]!);
        expect(seg, `${key}: ${path[i]}`).toBeDefined();
        if (i > 0) {
          const prev = segmentById.get(path[i - 1]!)!;
          expect(dist(prev.points[prev.points.length - 1]!, seg!.points[0]!), `${key}: ${path[i - 1]} → ${path[i]}`).toBeLessThan(1e-9);
        }
      }
    }
  });

  it("has a plant path for every connection of the four template routes", () => {
    for (const route of ["A", "B", "C", "D"] as const) {
      for (const c of ROUTE_CONNECTIONS[route]) expect(CONNECTION_PATH[`${c.source}>${c.target}`], `${route}: ${c.source}>${c.target}`).toBeDefined();
      const p = plantState([], null, route);
      expect(p.unmatched).toEqual([]);
      expect(p.streams.every((x) => !x.direct)).toBe(true);
    }
  });

  it("starts each stream at its source equipment and ends it at its target", () => {
    const p = plantState(UNITS_B, STREAMS_B, "all");
    for (const x of p.streams) {
      const a = equipmentForNode(x.source)!;
      const b = equipmentForNode(x.target)!;
      const [first, last] = [x.points[0]!, x.points[x.points.length - 1]!];
      expect(Math.hypot(first[0] - a.pos[0], first[2] - a.pos[2]), x.id).toBeLessThan(3.5);
      expect(Math.hypot(last[0] - b.pos[0], last[2] - b.pos[2]), x.id).toBeLessThan(3.5);
    }
  });

  it("gives every piece of equipment a unique tag", () => {
    expect(new Set(EQUIPMENT.map((e) => e.id)).size).toBe(EQUIPMENT.length);
  });
});

describe("plant state of a twin", () => {
  it("marks computed units, boundaries, unmodelled pass-through equipment and equipment outside the route", () => {
    const p = plantState(UNITS_B, STREAMS_B, "all");
    expect(p.hasData).toBe(true);
    expect(p.equipment["R-201"]).toBe("modelled");
    expect(p.equipment["S-202"]).toBe("modelled");
    expect(p.equipment["F-101"]).toBe("boundary");
    expect(p.equipment["E-203"]).toBe("boundary");
    expect(p.equipment["T-206"]).toBe("boundary");
    // The feed passes the conveyor, shredder and dryer, which have no model.
    expect(p.equipment["CV-101"]).toBe("passthrough");
    expect(p.equipment["FP-101"]).toBe("passthrough");
    expect(p.equipment["D-101"]).toBe("passthrough");
    expect(p.equipment["T-204"]).toBe("placeholder");
    for (const id of ["M-102", "C-205", "R-301", "K-301", "T-302", "G-401", "V-501"]) expect(p.equipment[id], id).toBe("inactive");
  });

  it("outlines a route without data: its equipment idle, the rest inactive", () => {
    const a = plantState([], null, "A");
    expect(a.hasData).toBe(false);
    expect(a.equipment["R-301"]).toBe("idle");
    expect(a.equipment["G-401"]).toBe("idle");
    expect(a.equipment["R-201"]).toBe("inactive");
    expect(a.equipment["T-204"]).toBe("inactive");
    const all = plantState([], null, "all");
    expect(Object.values(all.equipment).every((s) => s === "idle")).toBe(true);
  });

  it("never invents a stream: one plant line per backend stream, values kept on the stream", () => {
    const p = plantState(UNITS_B, STREAMS_B, "D");
    expect(p.streams.map((x) => x.id)).toEqual(["S1", "S3", "S4", "S5"]);
    expect(p.streams.every((x) => x.data !== null)).toBe(true);
    expect(p.segmentStream.get("feed.dryer")).toBe("S1");
    expect(p.segmentStream.has("split.toGas")).toBe(false);
  });

  it("draws an unknown connection directly between known equipment, and reports unknown end points", () => {
    const p = plantState([unit("R-201")], [stream("X1", "R-201", "Product gas", "gas", 1), stream("X2", "Mystery", "R-201", "gas", 1)], "all");
    expect(p.streams.find((x) => x.id === "X1")?.direct).toBe(true);
    expect(p.unmatched).toEqual(["X2"]);
  });

  it("lists the streams at a piece of equipment", () => {
    const p = plantState(UNITS_B, STREAMS_B, "all");
    expect(streamsAt(p, equipmentForNode("Vapour and gas collection")!).inlets.map((x) => x.id)).toEqual(["S5"]);
    expect(streamsAt(p, EQUIPMENT.find((e) => e.id === "D-101")!).through.map((x) => x.id)).toEqual(["S1"]);
    expect(streamsAt(p, EQUIPMENT.find((e) => e.id === "T-204")!).through.map((x) => x.id)).toEqual(["S5"]);
  });
});

describe("display mappings", () => {
  it("makes particle density along a line proportional to mass flow", () => {
    expect(particleCount(100, 100, 10)).toBe(24);
    expect(particleCount(50, 100, 10)).toBe(12);
    expect(particleCount(50, 100, 20)).toBe(24);
    expect(particleCount(0.01, 100, 10)).toBe(1);
    expect(particleCount(0, 100, 10)).toBe(0);
    expect(particleCount(100, 100, 1000)).toBe(MAX_STREAM_PARTICLES);
  });

  it("maps selections to equipment", () => {
    expect(selectedEquipmentId({ kind: "unit", id: "R-301" })).toBe("R-301");
    expect(selectedEquipmentId({ kind: "equipment", id: "D-101" })).toBe("D-101");
    expect(selectedEquipmentId({ kind: "zone", id: "drying" })).toBe("R-301");
    expect(selectedEquipmentId({ kind: "stream", id: "S1" })).toBeNull();
    expect(selectedEquipmentId(null)).toBeNull();
  });
});
