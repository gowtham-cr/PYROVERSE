/**
 * Pyrolysis form state and its mapping to the API request. Empty optional fields mean
 * "not available": the backend then reports which parts of the energy balance are missing.
 */
import type { FieldErrors, PyrolysisIn } from "../../api/client";
import { validateAll, type Rule } from "../process/validate";

export const GAS_SPECIES = ["CO", "CO2", "CH4", "H2", "C2H4", "C2H6", "C3H8"] as const;
export type GasSpecies = (typeof GAS_SPECIES)[number];

export interface PyrolysisForm {
  name: string;
  feed_run_id: string;
  t0_c: string;
  tf_c: string;
  heating_rate_k_min: string;
  hold_min: string;
  feed_rate_kg_h: string;
  feed_rate_basis: "ar" | "db";
  pressure_kpa: string;
  particle_size_mm: string;
  gas: Record<GasSpecies, string>;
  char_hhv_mj_kg: string;
  tar_hhv_mj_kg: string;
  solid_cp_kj_kg_k: string;
  tar_enthalpy_rise_mj_kg: string;
}

export const EMPTY_FORM: PyrolysisForm = {
  name: "",
  feed_run_id: "",
  t0_c: "25",
  tf_c: "375",
  heating_rate_k_min: "10",
  hold_min: "30",
  feed_rate_kg_h: "10",
  feed_rate_basis: "ar",
  pressure_kpa: "101.325",
  particle_size_mm: "",
  gas: { CO: "", CO2: "", CH4: "", H2: "", C2H4: "", C2H6: "", C3H8: "" },
  char_hhv_mj_kg: "",
  tar_hhv_mj_kg: "",
  solid_cp_kj_kg_k: "",
  tar_enthalpy_rise_mj_kg: "",
};

type NumKey = Exclude<keyof PyrolysisForm, "name" | "feed_run_id" | "feed_rate_basis" | "gas">;

/** Physical admissibility only; model validity limits (e.g. 300–450 °C) are enforced by the backend. */
export const RULES: Record<NumKey, Rule> = {
  t0_c: { label: "Initial temperature", required: true, ge: 0, unit: "°C" },
  tf_c: { label: "Final temperature", required: true, gt: 0, unit: "°C" },
  heating_rate_k_min: { label: "Heating rate", required: true, gt: 0, unit: "K/min" },
  hold_min: { label: "Hold time", required: true, ge: 0, unit: "min" },
  feed_rate_kg_h: { label: "Feed rate", required: true, gt: 0, unit: "kg/h" },
  pressure_kpa: { label: "Pressure", required: true, gt: 0, unit: "kPa" },
  particle_size_mm: { label: "Particle size", gt: 0, unit: "mm" },
  char_hhv_mj_kg: { label: "Char HHV", gt: 0, unit: "MJ/kg" },
  tar_hhv_mj_kg: { label: "Tar HHV", gt: 0, unit: "MJ/kg" },
  solid_cp_kj_kg_k: { label: "Solid heat capacity", gt: 0, unit: "kJ/(kg K)" },
  tar_enthalpy_rise_mj_kg: { label: "Tar enthalpy rise" },
};

export type BuildResult = { ok: true; request: PyrolysisIn } | { ok: false; errors: FieldErrors };

const num = (s: string) => (s.trim() === "" ? null : Number(s));

export function buildRequest(f: PyrolysisForm): BuildResult {
  const { name: _n, feed_run_id: _f, feed_rate_basis: _b, gas, ...numeric } = f;
  const errors: FieldErrors = { ...(validateAll(numeric, RULES) as FieldErrors) };
  if (!errors.tf_c && !errors.t0_c && Number(f.tf_c) <= Number(f.t0_c)) errors.tf_c = "Must exceed the initial temperature";
  if (!f.feed_run_id) errors.feed_run_id = "Select a characterized feedstock";
  const entered = GAS_SPECIES.filter((s) => gas[s].trim() !== "");
  for (const s of entered) {
    const v = Number(gas[s]);
    if (!Number.isFinite(v) || v < 0) errors.gas_composition_mol_pct = `${s}: enter a non-negative number`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      name: f.name.trim() || "Pyrolysis run",
      feed_run_id: f.feed_run_id,
      programme: {
        t0_c: Number(f.t0_c),
        tf_c: Number(f.tf_c),
        heating_rate_k_min: Number(f.heating_rate_k_min),
        hold_min: Number(f.hold_min),
      },
      feed_rate_kg_h: Number(f.feed_rate_kg_h),
      feed_rate_basis: f.feed_rate_basis,
      pressure_kpa: Number(f.pressure_kpa),
      particle_size_mm: num(f.particle_size_mm),
      products: {
        gas_composition_mol_pct: entered.length ? Object.fromEntries(entered.map((s) => [s, Number(gas[s])])) : null,
        char_hhv_mj_kg: num(f.char_hhv_mj_kg),
        tar_hhv_mj_kg: num(f.tar_hhv_mj_kg),
        solid_cp_kj_kg_k: num(f.solid_cp_kj_kg_k),
        tar_enthalpy_rise_mj_kg: num(f.tar_enthalpy_rise_mj_kg),
      },
    },
  };
}

export const PRODUCT_LABEL: Record<string, string> = {
  wood: "Unconverted feed",
  unconverted: "Unconverted feed",
  gas: "Gas",
  tar: "Tar (condensable)",
  char: "Char",
  ash: "Ash",
  water_vapour: "Moisture (vapour)",
};
