/**
 * Biomass form state and its mapping to the API request.
 * The form keeps raw strings so users can type freely; empty = "not reported".
 * Nothing here estimates or fills in missing values.
 */
import type { BiomassSampleIn, CharacterizationOut, FeedstockRecordOut, FieldErrors, RunOut } from "../../api/client";

export const FEEDSTOCK_TYPES = [
  "Rice husk",
  "Coconut shell",
  "Sugarcane bagasse",
  "Groundnut shell",
  "Wood chips",
  "Sawdust",
  "Corn stalks",
  "Other agricultural residue",
] as const;

export interface BiomassForm {
  name: string;
  feedstock_type: string;
  /** Library record the composition was loaded from; empty for manual entry. */
  feedstock_id: string;
  data_source: string;
  proximate_basis: "ar" | "db";
  moisture_ar: string;
  volatile_matter: string;
  fixed_carbon: string;
  ash: string;
  ultimate_basis: "db" | "daf";
  carbon: string;
  hydrogen: string;
  nitrogen: string;
  sulfur: string;
  oxygen: string;
  closure_tolerance: string;
  particle_size_mm: string;
  bulk_density_kg_m3: string;
  feed_rate_kg_h: string;
  hhv_measured_mj_kg: string;
  hhv_basis: HhvBasis;
  hhv_condition: HhvCondition;
  hhv_source: string;
  /** Opt-in correlation estimate; never used to fill in a measured value. */
  hhv_estimate_method: HhvEstimate;
}

export type HhvBasis = "db" | "ar" | "daf";
export type HhvCondition = "constant_volume" | "constant_pressure" | "not_stated";
export type HhvEstimate = "none" | "channiwala_parikh_2002";

export const EMPTY_FORM: BiomassForm = {
  name: "",
  feedstock_type: "Rice husk",
  feedstock_id: "",
  data_source: "",
  proximate_basis: "ar",
  moisture_ar: "",
  volatile_matter: "",
  fixed_carbon: "",
  ash: "",
  ultimate_basis: "db",
  carbon: "",
  hydrogen: "",
  nitrogen: "",
  sulfur: "",
  oxygen: "",
  closure_tolerance: "0.5",
  particle_size_mm: "",
  bulk_density_kg_m3: "",
  feed_rate_kg_h: "",
  hhv_measured_mj_kg: "",
  hhv_basis: "db",
  hhv_condition: "not_stated",
  hhv_source: "",
  hhv_estimate_method: "none",
};

const NUMERIC: (keyof BiomassForm)[] = [
  "moisture_ar",
  "volatile_matter",
  "fixed_carbon",
  "ash",
  "carbon",
  "hydrogen",
  "nitrogen",
  "sulfur",
  "oxygen",
  "closure_tolerance",
  "particle_size_mm",
  "bulk_density_kg_m3",
  "feed_rate_kg_h",
  "hhv_measured_mj_kg",
];

const ULTIMATE: (keyof BiomassForm)[] = ["carbon", "hydrogen", "nitrogen", "sulfur", "oxygen"];

export type BuildResult =
  | { ok: true; request: BiomassSampleIn }
  | { ok: false; errors: FieldErrors; incomplete: boolean };

/** Client-side checks for things the user must fix before the backend is asked. */
export function buildRequest(f: BiomassForm): BuildResult {
  const errors: FieldErrors = {};
  const num: Partial<Record<keyof BiomassForm, number>> = {};
  for (const k of NUMERIC) {
    const raw = f[k].trim();
    if (raw === "") continue;
    const v = Number(raw);
    if (!Number.isFinite(v)) errors[k] = "Enter a number";
    else num[k] = v;
  }
  const missing: string[] = [];
  if (num.volatile_matter === undefined) missing.push("volatile_matter");
  if (num.ash === undefined) missing.push("ash");
  if (f.proximate_basis === "ar" && num.moisture_ar === undefined) missing.push("moisture_ar");
  if (Object.keys(errors).length > 0 || missing.length > 0) {
    return { ok: false, errors, incomplete: missing.length > 0 };
  }
  const hasUltimate = ULTIMATE.some((k) => num[k] !== undefined);
  const name = f.name.trim() || `${f.feedstock_type} sample`;
  const request: BiomassSampleIn = {
    name,
    proximate_basis: f.proximate_basis,
    moisture_ar: num.moisture_ar ?? null,
    volatile_matter: num.volatile_matter!,
    fixed_carbon: num.fixed_carbon ?? null,
    ash: num.ash!,
    ultimate_basis: hasUltimate ? f.ultimate_basis : null,
    carbon: num.carbon ?? null,
    hydrogen: num.hydrogen ?? null,
    nitrogen: num.nitrogen ?? null,
    sulfur: num.sulfur ?? null,
    oxygen: num.oxygen ?? null,
    closure_tolerance: num.closure_tolerance ?? 0.5,
    particle_size_mm: num.particle_size_mm ?? null,
    bulk_density_kg_m3: num.bulk_density_kg_m3 ?? null,
    feed_rate_kg_h: num.feed_rate_kg_h ?? null,
    hhv_measured_mj_kg: num.hhv_measured_mj_kg ?? null,
    hhv_basis: f.hhv_basis,
    hhv_condition: f.hhv_condition,
    hhv_source: f.hhv_source.trim() || null,
    hhv_estimate_method: f.hhv_estimate_method,
    feedstock_type: f.feedstock_type,
    feedstock_id: f.feedstock_id || null,
    data_source: f.data_source.trim() || null,
  };
  return { ok: true, request };
}

/** Restore a form from a saved run's inputs (for re-use and editing). */
export function formFromRun(run: RunOut): BiomassForm {
  const i = run.inputs as Record<string, unknown>;
  const s = (k: string) => (i[k] === null || i[k] === undefined ? "" : String(i[k]));
  return {
    ...EMPTY_FORM,
    name: s("name"),
    feedstock_type: s("feedstock_type") || EMPTY_FORM.feedstock_type,
    feedstock_id: s("feedstock_id"),
    data_source: s("data_source"),
    proximate_basis: i.proximate_basis === "db" ? "db" : "ar",
    ultimate_basis: i.ultimate_basis === "daf" ? "daf" : "db",
    hhv_basis: i.hhv_basis === "ar" || i.hhv_basis === "daf" ? i.hhv_basis : "db",
    hhv_condition:
      i.hhv_condition === "constant_volume" || i.hhv_condition === "constant_pressure" ? i.hhv_condition : "not_stated",
    hhv_source: s("hhv_source"),
    hhv_estimate_method: i.hhv_estimate_method === "channiwala_parikh_2002" ? "channiwala_parikh_2002" : "none",
    ...Object.fromEntries(NUMERIC.map((k) => [k, s(k)])),
  } as BiomassForm;
}

/** Fill the form with a library record's published values (as strings); everything else is reset. */
export function formFromLibrary(rec: FeedstockRecordOut): BiomassForm {
  const i = rec.inputs;
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const doi = rec.reference.doi ? ` https://doi.org/${rec.reference.doi}` : "";
  return {
    ...EMPTY_FORM,
    name: rec.label,
    feedstock_type: rec.feedstock_type,
    feedstock_id: rec.id,
    data_source: `${rec.reference.citation}${doi} (${rec.location})`.slice(0, 500),
    proximate_basis: i.proximate_basis,
    ultimate_basis: i.ultimate_basis ?? "db",
    moisture_ar: s(i.moisture_ar),
    volatile_matter: s(i.volatile_matter),
    fixed_carbon: s(i.fixed_carbon),
    ash: s(i.ash),
    carbon: s(i.carbon),
    hydrogen: s(i.hydrogen),
    nitrogen: s(i.nitrogen),
    sulfur: s(i.sulfur),
    oxygen: s(i.oxygen),
  };
}

/** Which input tab each field lives on, so tab headers can flag errors. */
export const FIELD_TAB: Record<string, "proximate" | "ultimate" | "properties"> = {
  moisture_ar: "proximate",
  volatile_matter: "proximate",
  fixed_carbon: "proximate",
  ash: "proximate",
  closure_tolerance: "proximate",
  proximate_basis: "proximate",
  carbon: "ultimate",
  hydrogen: "ultimate",
  nitrogen: "ultimate",
  sulfur: "ultimate",
  oxygen: "ultimate",
  ultimate_basis: "ultimate",
  particle_size_mm: "properties",
  bulk_density_kg_m3: "properties",
  feed_rate_kg_h: "properties",
  hhv_measured_mj_kg: "properties",
  hhv_basis: "properties",
  hhv_condition: "properties",
  hhv_source: "properties",
  hhv_estimate_method: "properties",
};

export const BASIS_LABEL: Record<string, string> = { ar: "As-received", db: "Dry", daf: "Dry ash-free" };
export const COMPONENT_LABEL: Record<string, string> = {
  moisture: "Moisture",
  volatile_matter: "Volatile matter",
  fixed_carbon: "Fixed carbon",
  ash: "Ash",
  carbon: "C",
  hydrogen: "H",
  nitrogen: "N",
  sulfur: "S",
  oxygen: "O",
};

export function asCharacterization(run: RunOut): CharacterizationOut {
  return run.outputs as unknown as CharacterizationOut;
}
