/**
 * Flowsheet form state and its mapping to the API request (M3, template routes A–D).
 * Physical admissibility is checked here; model validity limits come back from the backend at the field.
 */
import type { FieldErrors, FlowsheetIn } from "../../api/client";
import type { Agent, TMode } from "../gasification/model";
import { validateAll, type Rule } from "./validate";

export type Route = "A" | "B" | "C" | "D";
export const ROUTE_LABEL: Record<Route, string> = {
  A: "A · Direct gasification",
  B: "B · Pyrolysis only",
  C: "C · Pyrolysis, then char gasification",
  D: "D · Split feed",
};
/** Units of the template diagram used by each route (M-102 and C-205 are the solver's splitter and char transfer). */
export const ROUTE_UNITS: Record<Route, string[]> = {
  A: ["F-101", "R-301"],
  B: ["F-101", "R-201", "S-202"],
  C: ["F-101", "R-201", "S-202", "C-205", "R-301"],
  D: ["F-101", "M-102", "R-201", "S-202", "R-301"],
};
export const usesPyrolysis = (r: Route) => r !== "A";
export const usesGasifier = (r: Route) => r !== "B";
const GAS = ["CO", "CO2", "CH4", "H2"] as const;

export interface FlowsheetForm {
  name: string;
  feed_run_id: string;
  route: Route;
  feed_rate_kg_h: string;
  feed_rate_basis: "ar" | "db";
  split_to_gasifier: string;
  t0_c: string;
  tf_c: string;
  heating_rate_k_min: string;
  hold_min: string;
  gas: Record<(typeof GAS)[number], string>;
  tar_hhv_mj_kg: string;
  solid_cp_kj_kg_k: string;
  tar_enthalpy_rise_mj_kg: string;
  char_hhv_mj_kg: string;
  agent: Agent;
  temperature_mode: TMode;
  temperature_c: string;
  equivalence_ratio: string;
  steam_to_biomass: string;
  gasifier_pressure_kpa: string;
  char_c: string;
  char_h: string;
  char_n: string;
  char_s: string;
}

export const EMPTY_FORM: FlowsheetForm = {
  name: "",
  feed_run_id: "",
  route: "A",
  feed_rate_kg_h: "100",
  feed_rate_basis: "ar",
  split_to_gasifier: "0.5",
  t0_c: "25",
  tf_c: "375",
  heating_rate_k_min: "10",
  hold_min: "30",
  gas: { CO: "", CO2: "", CH4: "", H2: "" },
  tar_hhv_mj_kg: "",
  solid_cp_kj_kg_k: "",
  tar_enthalpy_rise_mj_kg: "",
  char_hhv_mj_kg: "",
  agent: "air",
  temperature_mode: "specified",
  temperature_c: "800",
  equivalence_ratio: "0.3",
  steam_to_biomass: "0.5",
  gasifier_pressure_kpa: "101.325",
  char_c: "",
  char_h: "",
  char_n: "",
  char_s: "",
};

export const GAS_SPECIES = GAS;

type NumKey = Exclude<keyof FlowsheetForm, "name" | "feed_run_id" | "route" | "feed_rate_basis" | "gas" | "agent" | "temperature_mode">;
const num = (s: string) => (s.trim() === "" ? null : Number(s));

export function buildRequest(f: FlowsheetForm): { ok: true; request: FlowsheetIn } | { ok: false; errors: FieldErrors } {
  const r = f.route;
  const rules: Partial<Record<NumKey, Rule>> = { feed_rate_kg_h: { label: "Feed rate", required: true, gt: 0, unit: "kg/h" } };
  if (r === "D") rules.split_to_gasifier = { label: "Fraction to gasifier", required: true, gt: 0, le: 1 };
  if (usesPyrolysis(r)) {
    rules.t0_c = { label: "Initial temperature", required: true, ge: 0, unit: "°C" };
    rules.tf_c = { label: "Final temperature", required: true, gt: 0, unit: "°C" };
    rules.heating_rate_k_min = { label: "Heating rate", required: true, gt: 0, unit: "K/min" };
    rules.hold_min = { label: "Hold time", required: true, ge: 0, unit: "min" };
    rules.tar_hhv_mj_kg = { label: "Tar HHV", gt: 0, unit: "MJ/kg" };
    rules.solid_cp_kj_kg_k = { label: "Solid heat capacity", gt: 0, unit: "kJ/(kg K)" };
    rules.tar_enthalpy_rise_mj_kg = { label: "Tar enthalpy rise" };
    rules.char_hhv_mj_kg = { label: "Char HHV", required: r === "C", gt: 0, unit: "MJ/kg" };
  }
  if (usesGasifier(r)) {
    rules.gasifier_pressure_kpa = { label: "Pressure", required: true, gt: 0, unit: "kPa" };
    if (f.agent !== "steam") rules.equivalence_ratio = { label: "Equivalence ratio", required: true, gt: 0 };
    if (f.agent === "steam" || f.agent === "air_steam") rules.steam_to_biomass = { label: "Steam-to-biomass ratio", required: true, gt: 0 };
    if (f.temperature_mode === "specified") rules.temperature_c = { label: "Temperature", required: true, gt: -273.15, unit: "°C" };
  }
  if (r === "C") {
    rules.char_c = { label: "Char carbon", required: true, gt: 0, le: 100, unit: "wt% daf" };
    rules.char_h = { label: "Char hydrogen", required: true, ge: 0, le: 100, unit: "wt% daf" };
    rules.char_n = { label: "Char nitrogen", ge: 0, le: 100, unit: "wt% daf" };
    rules.char_s = { label: "Char sulfur", ge: 0, le: 100, unit: "wt% daf" };
  }
  const { name: _n, feed_run_id: _f, route: _r, feed_rate_basis: _b, gas, agent: _a, temperature_mode: _t, ...numeric } = f;
  const errors: FieldErrors = { ...(validateAll(numeric, rules) as FieldErrors) };
  if (!f.feed_run_id) errors.feed_run_id = "Select a characterized feedstock";
  if (usesPyrolysis(r) && !errors.tf_c && !errors.t0_c && Number(f.tf_c) <= Number(f.t0_c)) errors.tf_c = "Must exceed the initial temperature";
  const gasEntered = GAS.filter((s) => gas[s].trim() !== "");
  if (gasEntered.some((s) => !(Number(gas[s]) >= 0))) errors.gas_composition_mol_pct = "Enter non-negative mol%";
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const request: FlowsheetIn = {
    name: f.name.trim() || `Flowsheet route ${r}`,
    feed_run_id: f.feed_run_id,
    route: r,
    feed_rate_kg_h: Number(f.feed_rate_kg_h),
    feed_rate_basis: f.feed_rate_basis,
    split_to_gasifier: r === "D" ? Number(f.split_to_gasifier) : null,
    programme: usesPyrolysis(r)
      ? { t0_c: Number(f.t0_c), tf_c: Number(f.tf_c), heating_rate_k_min: Number(f.heating_rate_k_min), hold_min: Number(f.hold_min) }
      : null,
    pyrolysis_pressure_kpa: 101.325,
    particle_size_mm: null,
    products: usesPyrolysis(r)
      ? {
          gas_composition_mol_pct: gasEntered.length ? Object.fromEntries(gasEntered.map((s) => [s, Number(gas[s])])) : null,
          char_hhv_mj_kg: num(f.char_hhv_mj_kg),
          tar_hhv_mj_kg: num(f.tar_hhv_mj_kg),
          solid_cp_kj_kg_k: num(f.solid_cp_kj_kg_k),
          tar_enthalpy_rise_mj_kg: num(f.tar_enthalpy_rise_mj_kg),
        }
      : {},
    gasifier: usesGasifier(r)
      ? {
          agent: f.agent,
          temperature_mode: f.temperature_mode,
          temperature_c: f.temperature_mode === "specified" ? Number(f.temperature_c) : null,
          equivalence_ratio: f.agent !== "steam" ? Number(f.equivalence_ratio) : null,
          steam_to_biomass: f.agent === "steam" || f.agent === "air_steam" ? Number(f.steam_to_biomass) : null,
          pressure_kpa: Number(f.gasifier_pressure_kpa),
          agent_temperature_c: 25,
          steam_temperature_c: 150,
        }
      : null,
    char:
      r === "C"
        ? {
            carbon: Number(f.char_c),
            hydrogen: Number(f.char_h),
            nitrogen: num(f.char_n) ?? 0,
            sulfur: num(f.char_s) ?? 0,
            hhv_mj_kg: Number(f.char_hhv_mj_kg),
          }
        : null,
  };
  return { ok: true, request };
}
