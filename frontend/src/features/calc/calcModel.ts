/**
 * Engineering calculations (M5): which saved runs can be audited, and the stream-operation form.
 * Physical admissibility of an operation (dew point, temperature range, property data) is checked by the backend
 * and comes back at the field.
 */
import type { FieldErrors, OperationIn } from "../../api/client";

/** Run kinds the engine audits (M2, M3, M4); M1 runs supply the feed properties of all of them. */
export const AUDITABLE_KINDS = ["flowsheet", "gasification", "pyrolysis"] as const;
export const KIND_LABEL: Record<string, string> = {
  flowsheet: "Process flowsheet (M3)",
  gasification: "Gasification (M4)",
  pyrolysis: "Pyrolysis (M2)",
};
export const ELEMENT_LABEL: Record<string, string> = { C: "C", H: "H", O: "O", N: "N", S: "S", ash: "Ash (inert)" };
export const NOTE_LABEL: Record<string, string> = {
  missing: "Missing (not estimated)",
  estimated: "Estimated (correlation)",
  user_supplied: "User-supplied (not calculated)",
  excluded: "Excluded by an approved unit-model assumption",
};

export type Operation = "mix" | "heat";
export interface SourceRef {
  run_id: string;
  stream_id: string;
  label: string;
}
export interface OperationForm {
  operation: Operation;
  sources: SourceRef[];
  outlet_temperature_c: string;
  outlet_pressure_kpa: string;
}
export const EMPTY_OPERATION: OperationForm = { operation: "mix", sources: [], outlet_temperature_c: "", outlet_pressure_kpa: "" };

export function buildOperation(f: OperationForm): { ok: true; request: OperationIn } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (f.operation === "mix" && f.sources.length < 2) errors.sources = "Add at least two gas streams to mix";
  if (f.operation === "heat" && f.sources.length !== 1) errors.sources = "Choose exactly one gas stream to heat or cool";
  const t = f.outlet_temperature_c.trim();
  if (f.operation === "heat" && t === "") errors.outlet_temperature_c = "Enter the outlet temperature";
  if (t !== "" && !Number.isFinite(Number(t))) errors.outlet_temperature_c = "Enter a number";
  const p = f.outlet_pressure_kpa.trim();
  if (p !== "" && !(Number(p) > 0)) errors.outlet_pressure_kpa = "Must be greater than 0";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    request: {
      operation: f.operation,
      sources: f.sources.map(({ run_id, stream_id }) => ({ run_id, stream_id })),
      outlet_temperature_c: t === "" ? null : Number(t),
      outlet_pressure_kpa: p === "" ? null : Number(p),
    },
  };
}

export const sci = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toExponential(1));
