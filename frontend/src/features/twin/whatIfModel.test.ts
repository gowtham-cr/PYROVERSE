/** What-if requests and state comparison (MSD digital-twin.md D-DT-9 … D-DT-11). Numbers are arbitrary test values. */
import { describe, expect, it } from "vitest";
import type { FlowsheetIn, TwinOut } from "../../api/client";
import { applyEdits, baseValue, changedInputs, compareStates, editsFromRequest, g1Applicable, sensitivityVariables, sweepValues } from "./whatIfModel";

const GASIFIER = { agent: "air" as const, temperature_mode: "specified" as const, temperature_c: 800, equivalence_ratio: 0.3, steam_to_biomass: null, pressure_kpa: 101.325, agent_temperature_c: 40, steam_temperature_c: 150, ash_cp_kj_kg_k: 0.9 };
const ROUTE_C: FlowsheetIn = {
  name: "Route C run",
  feed_run_id: "feed-1",
  route: "C",
  feed_rate_kg_h: 100,
  feed_rate_basis: "ar",
  split_to_gasifier: null,
  programme: { t0_c: 25, tf_c: 375, heating_rate_k_min: 10, hold_min: 30 },
  pyrolysis_pressure_kpa: 101.325,
  particle_size_mm: 2,
  products: { gas_composition_mol_pct: { CO: 40, CO2: 50, CH4: 6, H2: 4 }, char_hhv_mj_kg: 29, tar_hhv_mj_kg: 17, solid_cp_kj_kg_k: 1.2, tar_enthalpy_rise_mj_kg: 0.9 },
  gasifier: GASIFIER,
  char: { carbon: 80, hydrogen: 3, nitrogen: 0.3, sulfur: 0, oxygen: null, hhv_mj_kg: 29 },
};

describe("what-if requests", () => {
  it("reproduces the base request exactly when nothing is edited, keeping fields the form does not show", () => {
    const r = applyEdits(ROUTE_C, editsFromRequest(ROUTE_C));
    expect(r.ok && r.request).toEqual(ROUTE_C);
  });

  it("changes only the edited parameters", () => {
    const e = { ...editsFromRequest(ROUTE_C), temperature_c: "900", tf_c: "450" };
    const r = applyEdits(ROUTE_C, e);
    if (!r.ok) throw new Error("expected a request");
    expect(r.request.gasifier).toEqual({ ...GASIFIER, temperature_c: 900 });
    expect(r.request.programme).toEqual({ ...ROUTE_C.programme, tf_c: 450 });
    expect(changedInputs(ROUTE_C, r.request)).toEqual(["gasifier.temperature_c", "programme.tf_c"]);
  });

  it("switches the agent's inputs and checks physical admissibility", () => {
    const steam = applyEdits(ROUTE_C, { ...editsFromRequest(ROUTE_C), agent: "steam", steam_to_biomass: "0.6" });
    expect(steam.ok && steam.request.gasifier).toMatchObject({ agent: "steam", equivalence_ratio: null, steam_to_biomass: 0.6 });
    const missing = applyEdits(ROUTE_C, { ...editsFromRequest(ROUTE_C), agent: "air_steam" });
    expect(!missing.ok && missing.errors.steam_to_biomass).toBeTruthy();
    const bad = applyEdits(ROUTE_C, { ...editsFromRequest(ROUTE_C), feed_rate_kg_h: "0", tf_c: "20", feed_run_id: "" });
    expect(!bad.ok && Object.keys(bad.errors).sort()).toEqual(["feed_rate_kg_h", "feed_run_id", "tf_c"]);
    const adiabatic = applyEdits(ROUTE_C, { ...editsFromRequest(ROUTE_C), temperature_mode: "adiabatic", temperature_c: "" });
    expect(adiabatic.ok && adiabatic.request.gasifier?.temperature_c).toBeNull();
  });
});

describe("sensitivity and G1 helpers", () => {
  it("offers only variables that are inputs of the request", () => {
    expect(sensitivityVariables(ROUTE_C)).toEqual(["gasifier.temperature_c", "gasifier.equivalence_ratio", "programme.tf_c", "programme.heating_rate_k_min", "programme.hold_min", "feed_rate_kg_h"]);
    const routeB = { ...ROUTE_C, route: "B" as const, gasifier: null };
    expect(sensitivityVariables(routeB)).not.toContain("gasifier.temperature_c");
    expect(sensitivityVariables({ ...ROUTE_C, route: "D", split_to_gasifier: 0.4 })).toContain("split_to_gasifier");
    expect(baseValue(ROUTE_C, "programme.tf_c")).toBe(375);
    expect(baseValue(ROUTE_C, "feed_rate_kg_h")).toBe(100);
  });

  it("spaces sweep values evenly within the backend's 2–25 points", () => {
    expect(sweepValues(700, 900, 5)).toEqual([700, 750, 800, 850, 900]);
    expect(sweepValues(0.2, 0.4, 3)).toEqual([0.2, 0.3, 0.4]);
    expect(sweepValues(1, 2, 100)).toHaveLength(25);
    expect(sweepValues(1, 2, 1)).toEqual([1, 2]);
  });

  it("applies G1 to the gasifier alone with air or oxygen, specified temperature, 101.325 kPa and agent at 25 °C", () => {
    const a: FlowsheetIn = { ...ROUTE_C, route: "A", programme: null, char: null, gasifier: { ...GASIFIER, agent_temperature_c: 25 } };
    expect(g1Applicable(a)).toBeNull();
    expect(g1Applicable(ROUTE_C)).toMatch(/route A/);
    expect(g1Applicable({ ...a, gasifier: { ...a.gasifier!, agent: "steam" } })).toMatch(/D-OP-28/);
    expect(g1Applicable({ ...a, gasifier: { ...a.gasifier!, temperature_mode: "adiabatic" } })).toMatch(/adiabatic/);
    expect(g1Applicable({ ...a, gasifier: GASIFIER })).toMatch(/25 °C/);
  });
});

describe("state comparison", () => {
  const unit = (t: number, h2: number | null) => ({
    id: "R-301",
    name: "Gasifier",
    kind: "gasifier",
    temperature_c: t,
    temperature_note: "",
    heat_kw: 10,
    inlets: [],
    outlets: [],
    metrics: [
      { label: "Agent", value: null, text: "air", unit: "" },
      { label: "H₂ (dry)", value: h2, text: null, unit: "mol%" },
    ],
    mass_residual: 0,
    element_residual: null,
    energy_residual: null,
    passed: true,
    representation: "",
  });
  const state = (t: number, h2: number | null, heat: number | null) => ({ units: [unit(t, h2)], totals: { mass_in_kg_h: 100, mass_out_kg_h: 100, mass_residual: 0, energy_in_kw: 500, energy_out_kw: 500, heat_total_kw: heat, energy_residual: 0, energy_missing: [] } }) as unknown as TwinOut;

  it("lines up computed values by unit and metric with differences from the first state", () => {
    const rows = compareStates([state(800, 20, 10), state(900, 25, null)]);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by["R-301:T"]!.values).toEqual([800, 900]);
    expect(by["R-301:T"]!.deltas).toEqual([0, 100]);
    expect(by["R-301:H₂ (dry)"]!.deltas).toEqual([0, 5]);
    expect(by["R-301:Agent"]!.texts).toEqual(["air", "air"]);
    expect(by["plant:heat"]!.deltas).toEqual([0, null]); // a missing value is never a difference
    expect(rows[0]!.group).toBe("R-301 Gasifier");
  });
});
