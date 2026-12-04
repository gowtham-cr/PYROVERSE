/**
 * Batch import of measured biomass analyses from a CSV file (M1 "import").
 *
 * The file's columns are the API's own field names (BiomassSampleIn), so nothing is renamed or guessed.
 * An empty cell means "not reported" and stays empty: no value is filled in or estimated. Each row becomes
 * one characterization request; the backend checks it before anything is saved (preview), and only rows it
 * accepts are submitted to the existing `biomass_batch` background job.
 */
import type { BiomassSampleIn } from "../../api/client";

type Key = keyof BiomassSampleIn & string;
type Kind = { type: "text"; max: number } | { type: "number" } | { type: "choice"; options: readonly string[] };

export interface ImportColumn {
  key: Key;
  kind: Kind;
  required?: boolean;
  help: string;
}

/** Every column the import understands, in template order. Required ones must be present in the header. */
export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "name", kind: { type: "text", max: 200 }, required: true, help: "Run name" },
  { key: "feedstock_type", kind: { type: "text", max: 100 }, help: "Feedstock category, e.g. Rice husk" },
  { key: "data_source", kind: { type: "text", max: 500 }, help: "Citation or laboratory record of the analysis" },
  { key: "proximate_basis", kind: { type: "choice", options: ["ar", "db"] }, required: true, help: "Basis of the proximate analysis: ar or db" },
  { key: "moisture_ar", kind: { type: "number" }, help: "Moisture, wt% as received (required when proximate_basis is ar)" },
  { key: "volatile_matter", kind: { type: "number" }, required: true, help: "wt% on proximate_basis" },
  { key: "fixed_carbon", kind: { type: "number" }, help: "wt% on proximate_basis; empty = by difference" },
  { key: "ash", kind: { type: "number" }, required: true, help: "wt% on proximate_basis" },
  { key: "ultimate_basis", kind: { type: "choice", options: ["db", "daf"] }, help: "Basis of the ultimate analysis: db or daf" },
  { key: "carbon", kind: { type: "number" }, help: "wt% on ultimate_basis" },
  { key: "hydrogen", kind: { type: "number" }, help: "wt% on ultimate_basis" },
  { key: "nitrogen", kind: { type: "number" }, help: "wt% on ultimate_basis" },
  { key: "sulfur", kind: { type: "number" }, help: "wt% on ultimate_basis" },
  { key: "oxygen", kind: { type: "number" }, help: "wt% on ultimate_basis; empty = by difference" },
  { key: "closure_tolerance", kind: { type: "number" }, help: "Allowed |sum − 100| in wt%; empty = 0.5" },
  { key: "hhv_measured_mj_kg", kind: { type: "number" }, help: "Measured HHV (bomb calorimeter), MJ/kg on hhv_basis" },
  { key: "hhv_basis", kind: { type: "choice", options: ["db", "ar", "daf"] }, help: "Basis of the measured HHV; empty = db" },
  {
    key: "hhv_condition",
    kind: { type: "choice", options: ["constant_volume", "constant_pressure", "not_stated"] },
    help: "Measurement condition; empty = not_stated",
  },
  { key: "hhv_source", kind: { type: "text", max: 300 }, help: "Laboratory, standard or publication of the measured HHV" },
  {
    key: "hhv_estimate_method",
    kind: { type: "choice", options: ["none", "channiwala_parikh_2002"] },
    help: "Opt-in HHV estimate by correlation, labelled as an estimate; empty = none",
  },
  { key: "particle_size_mm", kind: { type: "number" }, help: "mm" },
  { key: "bulk_density_kg_m3", kind: { type: "number" }, help: "kg/m³" },
  { key: "feed_rate_kg_h", kind: { type: "number" }, help: "kg/h" },
  { key: "feedstock_id", kind: { type: "text", max: 100 }, help: "Feedstock library record the values were copied from, if any" },
];

/** The batch job accepts at most this many samples (backend BiomassBatchParams). */
export const MAX_IMPORT_ROWS = 500;

const BY_KEY = new Map(IMPORT_COLUMNS.map((c) => [c.key, c]));

/** A header-only template: the file has no example values, so nothing in it can be mistaken for data. */
export function templateCsv(): string {
  return `${IMPORT_COLUMNS.map((c) => c.key).join(",")}\r\n`;
}

/**
 * RFC 4180 CSV: comma separated, fields optionally in double quotes ("" for a quote inside), CRLF or LF line
 * ends. A UTF-8 byte-order mark is ignored. Throws on a quote left open.
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (quoted) throw new Error("A quoted field is not closed.");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Blank lines (a single empty field) carry nothing.
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ""));
}

export interface ParsedRow {
  /** Line number in the file (the header is line 1). */
  line: number;
  name: string;
  sample: BiomassSampleIn | null;
  errors: Record<string, string>;
}

export type ParseResult = { ok: true; rows: ParsedRow[] } | { ok: false; error: string };

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

function cellValue(col: ImportColumn, raw: string): { value?: string | number; error?: string } {
  const v = raw.trim();
  if (v === "") return {};
  switch (col.kind.type) {
    case "number":
      if (!NUMBER.test(v)) {
        return { error: v.includes(",") ? `"${v}" is not a number: use a point as the decimal separator` : `"${v}" is not a number` };
      }
      return { value: Number(v) };
    case "choice":
      return col.kind.options.includes(v) ? { value: v } : { error: `"${v}" is not one of ${col.kind.options.join(", ")}` };
    case "text":
      return v.length > col.kind.max ? { error: `longer than ${col.kind.max} characters` } : { value: v };
  }
}

/** Turn a CSV file into characterization requests. Problems with the file itself stop the import; problems
 * with a row are reported on that row and leave the other rows usable. */
export function rowsFromCsv(text: string): ParseResult {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (table.length === 0) return { ok: false, error: "The file is empty." };
  const header = table[0]!.map((h) => h.trim());
  const unknown = header.filter((h) => h !== "" && !BY_KEY.has(h as Key));
  if (unknown.length) return { ok: false, error: `Unknown column${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Use the template's column names.` };
  const repeated = header.filter((h, i) => h !== "" && header.indexOf(h) !== i);
  if (repeated.length) return { ok: false, error: `Repeated column: ${[...new Set(repeated)].join(", ")}.` };
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !header.includes(c.key)).map((c) => c.key);
  if (missing.length) return { ok: false, error: `Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.` };
  const body = table.slice(1);
  if (body.length === 0) return { ok: false, error: "The file has a header but no rows." };
  if (body.length > MAX_IMPORT_ROWS) return { ok: false, error: `The file has ${body.length} rows; one import takes at most ${MAX_IMPORT_ROWS}.` };

  const rows = body.map((cells, i): ParsedRow => {
    const line = i + 2;
    const errors: Record<string, string> = {};
    if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim() !== "")) {
      errors.row = `${cells.length} cells for ${header.length} columns`;
    }
    const out: Record<string, string | number> = {};
    header.forEach((h, j) => {
      const col = BY_KEY.get(h as Key);
      if (!col) return;
      const { value, error } = cellValue(col, cells[j] ?? "");
      if (error) errors[col.key] = error;
      else if (value !== undefined) out[col.key] = value;
    });
    for (const c of IMPORT_COLUMNS) if (c.required && out[c.key] === undefined && !errors[c.key]) errors[c.key] = "required";
    const name = typeof out.name === "string" ? out.name : `Line ${line}`;
    return { line, name, sample: Object.keys(errors).length ? null : (out as unknown as BiomassSampleIn), errors };
  });
  return { ok: true, rows };
}

/** How the row's heating value is labelled, so measured, estimated and library values stay distinguishable. */
export function hhvLabel(s: BiomassSampleIn): string {
  if (s.hhv_measured_mj_kg != null) return `measured, ${s.hhv_measured_mj_kg} MJ/kg ${s.hhv_basis ?? "db"}`;
  if (s.hhv_estimate_method === "channiwala_parikh_2002") return "estimate (Channiwala & Parikh 2002)";
  return "not reported";
}
