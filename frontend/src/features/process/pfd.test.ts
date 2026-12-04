import { describe, expect, it } from "vitest";
import type { FlowsheetOut } from "../../api/client";
import { ROUTE_UNITS, type Route } from "./flowsheetModel";
import { dist, EDGES_2D, labelAnchor, PIPES, pipeStream, TERMINALS, terminalY, trimPolyline, UNIT_ROLE, unitById, unitResult, UNITS } from "./pfd";

const ROUTES: Route[] = ["A", "B", "C", "D"];

/** The unit or terminal at a pipe end: nozzles may sit off the vessel centreline, by less than half a unit in plan. */
function nodeAt([x, , z]: readonly [number, number, number]) {
  const near = (px: number, pz: number) => Math.hypot(px - x, pz - z) < 0.5;
  return UNITS.find((u) => near(u.at.x, u.at.z)) ?? TERMINALS.find((t) => near(t.x, t.z));
}

describe("process flow diagram topology", () => {
  it("draws every unit of every route, and only modelled units", () => {
    for (const r of ROUTES) for (const id of ROUTE_UNITS[r]) expect(unitById(id)?.modelled, `${r}: ${id}`).toBe(true);
  });

  it("describes every unit", () => {
    for (const u of UNITS) expect(UNIT_ROLE[u.id], u.id).toBeTruthy();
  });

  it("connects every pipe end to a unit or a terminal", () => {
    for (const p of PIPES) {
      expect(nodeAt(p.points[0]!), `${p.id} start`).toBeDefined();
      expect(nodeAt(p.points[p.points.length - 1]!), `${p.id} end`).toBeDefined();
    }
  });

  it("routes a stream only between units and terminals of the same route", () => {
    for (const p of PIPES) {
      for (const r of p.routes) {
        for (const end of [p.points[0]!, p.points[p.points.length - 1]!]) {
          const n = nodeAt(end)!;
          if (!("at" in n)) expect(n.routes, `${p.id} in route ${r} touches terminal ${n.id}`).toContain(r);
          else if (n.modelled) expect(ROUTE_UNITS[r], `${p.id} in route ${r} touches ${n.id}`).toContain(n.id);
          // A computed stream may end at the inlet of a unit with no model only where the solver ends it at a
          // boundary (the vapours: S-202 → "Vapour and gas collection", drawn up to the condenser E-203).
          else expect(unitById(p.target ?? "")?.id, `${p.id} in route ${r} flows into unmodelled ${n.id}`).toBeUndefined();
        }
      }
    }
  });

  it("gives every unit of a route at least one inlet and one outlet pipe in that route", () => {
    for (const r of ROUTES) {
      for (const id of ROUTE_UNITS[r]) {
        const at = (q: readonly [number, number, number]) => nodeAt(q)?.id === id;
        const live = PIPES.filter((p) => p.routes.includes(r));
        expect(live.some((p) => at(p.points[p.points.length - 1]!)), `${r}: inlet of ${id}`).toBe(true);
        expect(live.some((p) => at(p.points[0]!)), `${r}: outlet of ${id}`).toBe(true);
      }
    }
  });

  it("draws pipes as orthogonal runs (no diagonal segments)", () => {
    for (const p of PIPES) {
      for (let i = 1; i < p.points.length; i++) {
        const [a, b] = [p.points[i - 1]!, p.points[i]!];
        const changed = [0, 1, 2].filter((k) => a[k] !== b[k]).length;
        expect(changed, `${p.id} segment ${i}`).toBe(1);
      }
    }
  });

  it("links every 2D edge to the 3D pipe with the same stream type and routes", () => {
    const ids = EDGES_2D.map((e) => e.pipe);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of EDGES_2D) {
      const p = PIPES.find((x) => x.id === e.pipe);
      expect(p, e.pipe).toBeDefined();
      expect(p!.type).toBe(e.type);
      expect([...p!.routes].sort()).toEqual([...e.routes].sort());
    }
  });

  it("knows the pipe height at every terminal", () => {
    for (const t of TERMINALS) expect(terminalY(t), t.id).toBeTypeOf("number");
  });
});

describe("pipe geometry", () => {
  it("trims a polyline along its segments, through corners", () => {
    const pts = [
      [0, 0, 0],
      [2, 0, 0],
      [2, 0, 2],
    ] as const;
    expect(trimPolyline(pts, [1, 1])).toEqual([
      [1, 0, 0],
      [2, 0, 0],
      [2, 0, 1],
    ]);
    // Trimming past the first corner drops it.
    expect(trimPolyline(pts, [2.5, 0])).toEqual([
      [2, 0, 0.5],
      [2, 0, 2],
    ]);
  });

  it("stops every pipe short of the vessel walls by its trim", () => {
    for (const p of PIPES) {
      const t = trimPolyline(p.points, p.trim);
      const total = (q: readonly (readonly [number, number, number])[]) => q.slice(1).reduce((s, b, i) => s + dist(q[i]!, b), 0);
      expect(total(t), p.id).toBeCloseTo(total(p.points) - p.trim[0] - p.trim[1], 9);
    }
  });

  it("anchors a pipe label at the middle of its longest segment", () => {
    expect(
      labelAnchor([
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 4],
      ]),
    ).toEqual([1, 0, 2]);
  });
});

describe("solver values on the diagram", () => {
  const stream = (id: string, source: string, target: string, mass: number) => ({
    id,
    name: id,
    kind: "gas",
    source,
    target,
    mass_kg_h: mass,
    temperature_c: 800,
    components_kg_h: {},
    elements_kg_h: null,
    energy_kw: null,
    energy_note: null,
    provenance: "engineering_calculation",
  });
  const result = {
    route: "A",
    streams: [stream("S1", "Feedstock", "R-301", 100), stream("S2-agent", "Agent supply", "R-301", 151), stream("S2-syngas", "R-301", "Product gas", 240), stream("S2-residue", "R-301", "Solid residue", 11)],
    units: [{ id: "R-301", name: "Gasifier", model: "m", inlets: ["S1", "S2-agent"], outlets: ["S2-syngas", "S2-residue"], heat_kw: 0, mass_residual: 0, element_residual: 0, element_note: null, energy_residual: 0, energy_note: null, summary: {} }],
  } as unknown as FlowsheetOut;

  it("finds the solver stream each pipe carries", () => {
    const by = (id: string) => pipeStream(result, PIPES.find((p) => p.id === id)!)?.id;
    expect(by("feed")).toBe("S1");
    expect(by("f-r301")).toBe("S1");
    expect(by("agent")).toBe("S2-agent");
    expect(by("syngas")).toBe("S2-syngas");
    expect(by("residue")).toBe("S2-residue");
    expect(by("f-r201")).toBeUndefined();
    expect(pipeStream(null, PIPES[0]!)).toBeUndefined();
  });

  it("collects a unit's computed balance and streams; the feeder passes the feed through", () => {
    const g = unitResult(result, "R-301")!;
    expect(g.unit?.id).toBe("R-301");
    expect(g.inlets.map((s) => s.id)).toEqual(["S1", "S2-agent"]);
    expect(g.outlets.map((s) => s.id)).toEqual(["S2-syngas", "S2-residue"]);
    const f = unitResult(result, "F-101")!;
    expect(f.unit).toBeUndefined();
    expect(f.inlets.map((s) => s.id)).toEqual(["S1"]);
    expect(unitResult(result, "R-201")).toBeNull();
    expect(unitResult(null, "R-301")).toBeNull();
  });
});
