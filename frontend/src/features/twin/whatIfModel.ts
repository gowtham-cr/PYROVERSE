/**
 * What-if states of the Digital Twin (MSD digital-twin.md D-DT-9 … D-DT-11): edits applied to the request of the
 * shown state, and comparisons between two computed states. No physics here: every value shown comes from the
 * backend's model solution; this module only builds requests and lines up computed values.
 */
import type { FieldErrors, FlowsheetIn, TwinOut, TwinWhatIfOut } from "../../api/client";
import type { Agent, TMode } from "../gasification/model";
import { validateAll, type Rule } from "../process/validate";

export type TwinState = TwinOut | TwinWhatIfOut;
export const isWhatIf = (t: TwinState): t is TwinWhatIfOut => "source" in t && t.source === "what-if";

/** The interactive operating parameters. Everything else in the request (product data, char analysis, …) is kept. */
export interface WhatIfEdits {
  feed_run_id: string;
  feed_rate_kg_h: string;
  feed_rate_basis: "ar" | "db";
  split_to_gasifier: string;
  tf_c: string;
  heating_rate_k_min: string;
  hold_min: string;
  agent: Agent;
  temperature_mode: TMode;
  temperature_c: string;
  equivalence_ratio: string;
  steam_to_biomass: string;
}

const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

export function editsFromRequest(r: FlowsheetIn): WhatIfEdits {
  const g = r.gasifier;
  return {
    feed_run_id: r.feed_run_id,
    feed_rate_kg_h: str(r.feed_rate_kg_h),
    feed_rate_basis: r.feed_rate_basis ?? "ar",
    split_to_gasifier: str(r.split_to_gasifier),
    tf_c: str(r.programme?.tf_c),
    heating_rate_k_min: str(r.programme?.heating_rate_k_min),
    hold_min: str(r.programme?.hold_min),
    agent: (g?.agent ?? "air") as Agent,
    temperature_mode: (g?.temperature_mode ?? "specified") as TMode,
    temperature_c: str(g?.temperature_c),
    equivalence_ratio: str(g?.equivalence_ratio),
    steam_to_biomass: str(g?.steam_to_biomass),
  };
}

type NumKey = "feed_rate_kg_h" | "split_to_gasifier" | "tf_c" | "heating_rate_k_min" | "hold_min" | "temperature_c" | "equivalence_ratio" | "steam_to_biomass";

/** The base request with the edits applied. Physical admissibility here; model limits come back from the backend. */
export function applyEdits(base: FlowsheetIn, e: WhatIfEdits): { ok: true; request: FlowsheetIn } | { ok: false; errors: FieldErrors } {
  const rules: Partial<Record<NumKey, Rule>> = { feed_rate_kg_h: { label: "Feed rate", required: true, gt: 0, unit: "kg/h" } };
  if (base.route === "D") rules.split_to_gasifier = { label: "Fraction to gasifier", required: true, gt: 0, le: 1 };
  if (base.programme) {
    rules.tf_c = { label: "Final temperature", required: true, gt: 0, unit: "°C" };
    rules.heating_rate_k_min = { label: "Heating rate", required: true, gt: 0, unit: "K/min" };
    rules.hold_min = { label: "Hold time", required: true, ge: 0, unit: "min" };
  }
  if (base.gasifier) {
    if (e.agent !== "steam") rules.equivalence_ratio = { label: "Equivalence ratio", required: true, gt: 0 };
    if (e.agent === "steam" || e.agent === "air_steam") rules.steam_to_biomass = { label: "Steam-to-biomass ratio", required: true, gt: 0 };
    if (e.temperature_mode === "specified") rules.temperature_c = { label: "Temperature", required: true, gt: -273.15, unit: "°C" };
  }
  const { feed_run_id: _f, feed_rate_basis: _b, agent: _a, temperature_mode: _t, ...numeric } = e;
  const errors: FieldErrors = { ...(validateAll(numeric, rules) as FieldErrors) };
  if (!e.feed_run_id) errors.feed_run_id = "Select a characterized feedstock";
  if (base.programme && !errors.tf_c && Number(e.tf_c) <= base.programme.t0_c!) errors.tf_c = "Must exceed the initial temperature";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const g = base.gasifier;
  return {
    ok: true,
    request: {
      ...base,
      feed_run_id: e.feed_run_id,
      feed_rate_kg_h: Number(e.feed_rate_kg_h),
      feed_rate_basis: e.feed_rate_basis,
      split_to_gasifier: base.route === "D" ? Number(e.split_to_gasifier) : (base.split_to_gasifier ?? null),
      programme: base.programme
        ? { ...base.programme, tf_c: Number(e.tf_c), heating_rate_k_min: Number(e.heating_rate_k_min), hold_min: Number(e.hold_min) }
        : null,
      gasifier: g
        ? {
            ...g,
            agent: e.agent,
            temperature_mode: e.temperature_mode,
            temperature_c: e.temperature_mode === "specified" ? Number(e.temperature_c) : null,
            equivalence_ratio: e.agent !== "steam" ? Number(e.equivalence_ratio) : null,
            steam_to_biomass: e.agent === "steam" || e.agent === "air_steam" ? Number(e.steam_to_biomass) : null,
          }
        : null,
    },
  };
}

/** Request fields that differ between two requests (dotted paths), for the "changed inputs" list. */
export function changedInputs(a: FlowsheetIn, b: FlowsheetIn): string[] {
  const flat = (o: unknown, prefix = ""): Record<string, unknown> => {
    if (o === null || typeof o !== "object" || Array.isArray(o)) return { [prefix]: o };
    return Object.entries(o as Record<string, unknown>).reduce<Record<string, unknown>>(
      (acc, [k, v]) => ({ ...acc, ...flat(v, prefix ? `${prefix}.${k}` : k) }),
      {},
    );
  };
  const fa = flat({ ...a, name: undefined });
  const fb = flat({ ...b, name: undefined });
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])]
    .filter((k) => JSON.stringify(fa[k] ?? null) !== JSON.stringify(fb[k] ?? null))
    .sort();
}

// ---- Performance comparison --------------------------------------------------------------------------------------

export interface StateMetric {
  key: string;
  group: string;
  label: string;
  unit: string;
  value: number | null;
  text?: string | null;
}

/** Computed values of a state, in a fixed order: unit metrics and duties, then plant totals. */
export function stateMetrics(t: TwinState): StateMetric[] {
  const out: StateMetric[] = [];
  for (const u of t.units) {
    out.push({ key: `${u.id}:T`, group: `${u.id} ${u.name}`, label: "Outlet temperature", unit: "°C", value: u.temperature_c ?? null });
    for (const m of u.metrics) {
      out.push({ key: `${u.id}:${m.label}`, group: `${u.id} ${u.name}`, label: m.label, unit: m.unit ?? "", value: m.value ?? null, text: m.text });
    }
    out.push({ key: `${u.id}:Q`, group: `${u.id} ${u.name}`, label: "Heat duty", unit: "kW", value: u.heat_kw ?? null });
  }
  const tot = t.totals;
  if (tot) {
    out.push({ key: "plant:mass_in", group: "Plant", label: "Mass in", unit: "kg/h", value: tot.mass_in_kg_h });
    out.push({ key: "plant:heat", group: "Plant", label: "Total external heat", unit: "kW", value: tot.heat_total_kw ?? null });
    out.push({ key: "plant:energy_in", group: "Plant", label: "Energy in", unit: "kW", value: tot.energy_in_kw ?? null });
  }
  return out;
}

export interface ComparisonRow {
  key: string;
  group: string;
  label: string;
  unit: string;
  values: (number | null)[];
  texts: (string | null)[];
  /** Difference of each column from the first, where both are numbers. */
  deltas: (number | null)[];
}

/** Lines up the computed values of several states by unit and metric; a metric missing in a state is null. */
export function compareStates(states: TwinState[]): ComparisonRow[] {
  const per = states.map((s) => new Map(stateMetrics(s).map((m) => [m.key, m])));
  const order: StateMetric[] = [];
  const seen = new Set<string>();
  for (const s of states) {
    for (const m of stateMetrics(s)) {
      if (!seen.has(m.key)) {
        seen.add(m.key);
        order.push(m);
      }
    }
  }
  return order.map((m) => {
    const values = per.map((p) => p.get(m.key)?.value ?? null);
    const texts = per.map((p) => p.get(m.key)?.text ?? null);
    const v0 = values[0];
    return {
      key: m.key,
      group: m.group,
      label: m.label,
      unit: m.unit,
      values,
      texts,
      deltas: values.map((v) => (v !== null && v0 !== null && v0 !== undefined ? v - v0 : null)),
    };
  });
}

// ---- Sensitivity ------------------------------------------------------------------------------------------------

export type SensitivityVariable =
  | "gasifier.temperature_c"
  | "gasifier.equivalence_ratio"
  | "gasifier.steam_to_biomass"
  | "programme.tf_c"
  | "programme.heating_rate_k_min"
  | "programme.hold_min"
  | "feed_rate_kg_h"
  | "split_to_gasifier";

export const SENSITIVITY_LABEL: Record<SensitivityVariable, string> = {
  "gasifier.temperature_c": "Gasifier temperature (°C)",
  "gasifier.equivalence_ratio": "Equivalence ratio",
  "gasifier.steam_to_biomass": "Steam-to-biomass ratio (kg/kg dry)",
  "programme.tf_c": "Pyrolysis final temperature (°C)",
  "programme.heating_rate_k_min": "Pyrolysis heating rate (K/min)",
  "programme.hold_min": "Pyrolysis hold time (min)",
  "feed_rate_kg_h": "Feed rate (kg/h)",
  "split_to_gasifier": "Fraction of feed to the gasifier",
};

/** Variables that are inputs of this request (the backend refuses the others with the reason). */
export function sensitivityVariables(r: FlowsheetIn): SensitivityVariable[] {
  const v: SensitivityVariable[] = [];
  const g = r.gasifier;
  if (g) {
    if (g.temperature_mode === "specified") v.push("gasifier.temperature_c");
    if (g.agent !== "steam") v.push("gasifier.equivalence_ratio");
    if (g.agent === "steam" || g.agent === "air_steam") v.push("gasifier.steam_to_biomass");
  }
  if (r.programme) v.push("programme.tf_c", "programme.heating_rate_k_min", "programme.hold_min");
  v.push("feed_rate_kg_h");
  if (r.route === "D") v.push("split_to_gasifier");
  return v;
}

export function baseValue(r: FlowsheetIn, v: SensitivityVariable): number | null {
  const [section, name] = v.includes(".") ? v.split(".") : [null, v];
  const obj = (section ? (r as unknown as Record<string, Record<string, unknown> | null>)[section] : r) as Record<string, unknown> | null;
  const x = obj?.[name!];
  return typeof x === "number" ? x : null;
}

/** Evenly spaced values from `from` to `to` (inclusive); `points` between 2 and 25 (the backend's limit). */
export function sweepValues(from: number, to: number, points: number): number[] {
  const n = Math.max(2, Math.min(25, Math.round(points)));
  return Array.from({ length: n }, (_, i) => {
    const x = from + ((to - from) * i) / (n - 1);
    return Number(x.toPrecision(12));
  });
}

/** G1 (M8) applies to the gasifier alone with air or oxygen at a specified temperature (D-OP-28). */
export function g1Applicable(r: FlowsheetIn): string | null {
  const g = r.gasifier;
  if (r.route !== "A" || !g) return "The G1 study is the gasifier alone (route A or a saved gasification run).";
  if (g.agent !== "air" && g.agent !== "oxygen") return "G1 v1 uses air or oxygen only (D-OP-28).";
  if (g.temperature_mode !== "specified") return "G1 varies a specified gasifier temperature; this state is adiabatic.";
  if (g.pressure_kpa !== 101.325 || (g.agent_temperature_c ?? 25) !== 25) return "G1 v1 is fixed at 101.325 kPa with the agent at 25 °C (D-OP-28).";
  return null;
}
