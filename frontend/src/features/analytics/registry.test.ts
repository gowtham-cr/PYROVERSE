import { describe, expect, it } from "vitest";
import type { RunOut } from "../../api/client";
import { buildCharts } from "./registry";

const q = (value: number) => ({ value, unit: "wt%", provenance: "engineering_calculation", assumptions: [], warnings: [] });

function run(id: string, withUltimate: boolean): RunOut {
  return {
    id,
    kind: "biomass_characterization",
    name: `run ${id}`,
    status: "completed",
    model_id: "m",
    model_version: "1",
    code_version: "c",
    created_at: "2026-11-28T00:00:00Z",
    inputs: {},
    outputs: {
      proximate: {
        ar: { moisture: q(10), volatile_matter: q(63), fixed_carbon: q(18), ash: q(9) },
        db: { volatile_matter: q(70), fixed_carbon: q(20), ash: q(10) },
        daf: { volatile_matter: q(77.8), fixed_carbon: q(22.2) },
      },
      ultimate: withUltimate ? { daf: { carbon: q(50), hydrogen: q(6), oxygen: q(44) } } : {},
      atomic_ratios: withUltimate ? { "H/C": q(1.4), "O/C": q(0.66) } : {},
    },
  } as unknown as RunOut;
}

describe("chart registry", () => {
  it("generates no charts without runs", () => {
    expect(buildCharts([])).toHaveLength(0);
  });

  it("omits charts whose data is missing", () => {
    const ids = buildCharts([run("a", false)]).map((c) => c.spec.id);
    expect(ids).toEqual(["prox-db", "moisture"]);
  });

  it("adds charts as more data becomes available", () => {
    const ids = buildCharts([run("a", true), run("b", true)]).map((c) => c.spec.id);
    expect(ids).toEqual(["vk", "prox-db", "moisture", "ash-vm", "elements"]);
  });
});
