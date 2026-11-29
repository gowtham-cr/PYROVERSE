/**
 * Gasification form state and its mapping to the API request. Model validity limits
 * (600–1200 °C, 0 < ER < 1) are enforced by the backend and shown at the field.
 */
import type { FieldErrors, GasificationIn } from "../../api/client";
import { validateAll, type Rule } from "../process/validate";

export type Agent = "air" | "oxygen" | "steam" | "air_steam";
export type TMode = "specified" | "adiabatic";

export const usesOxidant = (a: Agent) => a !== "steam";
export const usesSteam = (a: Agent) => a === "steam" || a === "air_steam";

export interface GasificationForm {
  name: string;
  feed_run_id: string;
  agent: Agent;
  temperature_mode: TMode;
  temperature_c: string;
  equivalence_ratio: string;
  steam_to_biomass: string;
  pressure_kpa: string;
  agent_temperature_c: string;
  steam_temperature_c: string;
  feed_rate_kg_h: string;
  feed_rate_basis: "ar" | "db";
  ash_cp_kj_kg_k: string;
}

export const EMPTY_FORM: GasificationForm = {
  name: "",
  feed_run_id: "",
  agent: "air",
  temperature_mode: "specified",
  temperature_c: "800",
  equivalence_ratio: "0.3",
  steam_to_biomass: "0.5",
  pressure_kpa: "101.325",
  agent_temperature_c: "25",
  steam_temperature_c: "150",
  feed_rate_kg_h: "",
  feed_rate_basis: "ar",
  ash_cp_kj_kg_k: "",
};

type NumKey = "temperature_c" | "equivalence_ratio" | "steam_to_biomass" | "pressure_kpa" | "agent_temperature_c" | "steam_temperature_c" | "feed_rate_kg_h" | "ash_cp_kj_kg_k";

export function rulesFor(f: GasificationForm): Partial<Record<NumKey, Rule>> {
  const r: Partial<Record<NumKey, Rule>> = {
    pressure_kpa: { label: "Pressure", required: true, gt: 0, unit: "kPa" },
    agent_temperature_c: { label: "Agent temperature", required: true, ge: 0, unit: "°C" },
    feed_rate_kg_h: { label: "Feed rate", gt: 0, unit: "kg/h" },
    ash_cp_kj_kg_k: { label: "Ash heat capacity", gt: 0, unit: "kJ/(kg K)" },
  };
  if (usesOxidant(f.agent)) r.equivalence_ratio = { label: "Equivalence ratio", required: true, gt: 0 };
  if (usesSteam(f.agent)) {
    r.steam_to_biomass = { label: "Steam-to-biomass ratio", required: true, gt: 0, unit: "kg/kg" };
    r.steam_temperature_c = { label: "Steam temperature", required: true, gt: 100, unit: "°C" };
  }
  if (f.temperature_mode === "specified") r.temperature_c = { label: "Temperature", required: true, gt: -273.15, unit: "°C" };
  return r;
}

export type BuildResult = { ok: true; request: GasificationIn } | { ok: false; errors: FieldErrors };

const num = (s: string) => (s.trim() === "" ? null : Number(s));

export function buildRequest(f: GasificationForm): BuildResult {
  const values: Record<NumKey, string> = {
    temperature_c: f.temperature_c,
    equivalence_ratio: f.equivalence_ratio,
    steam_to_biomass: f.steam_to_biomass,
    pressure_kpa: f.pressure_kpa,
    agent_temperature_c: f.agent_temperature_c,
    steam_temperature_c: f.steam_temperature_c,
    feed_rate_kg_h: f.feed_rate_kg_h,
    ash_cp_kj_kg_k: f.ash_cp_kj_kg_k,
  };
  const errors: FieldErrors = { ...(validateAll(values, rulesFor(f)) as FieldErrors) };
  if (!f.feed_run_id) errors.feed_run_id = "Select a characterized feedstock";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      name: f.name.trim() || "Gasification run",
      feed_run_id: f.feed_run_id,
      agent: f.agent,
      temperature_mode: f.temperature_mode,
      temperature_c: f.temperature_mode === "specified" ? Number(f.temperature_c) : null,
      equivalence_ratio: usesOxidant(f.agent) ? Number(f.equivalence_ratio) : null,
      steam_to_biomass: usesSteam(f.agent) ? Number(f.steam_to_biomass) : null,
      pressure_kpa: Number(f.pressure_kpa),
      agent_temperature_c: Number(f.agent_temperature_c),
      steam_temperature_c: usesSteam(f.agent) ? Number(f.steam_temperature_c) : 150,
      feed_rate_kg_h: num(f.feed_rate_kg_h),
      feed_rate_basis: f.feed_rate_basis,
      ash_cp_kj_kg_k: num(f.ash_cp_kj_kg_k),
    },
  };
}

export const SPECIES_LABEL: Record<string, string> = { H2: "H₂", CO: "CO", CO2: "CO₂", CH4: "CH₄", H2O: "H₂O", N2: "N₂", O2: "O₂" };
