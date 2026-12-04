import { describe, expect, it } from "vitest";
import { hhvLabel, IMPORT_COLUMNS, MAX_IMPORT_ROWS, parseCsv, rowsFromCsv, templateCsv } from "./csvImport";

describe("CSV parsing (RFC 4180)", () => {
  it("reads quoted fields with commas, doubled quotes and line breaks; CRLF and a BOM are handled", () => {
    const text = '﻿name,data_source\r\n"Husk, lot 3","Lab ""A"" report\nline 2"\r\nplain,\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ["name", "data_source"],
      ["Husk, lot 3", 'Lab "A" report\nline 2'],
      ["plain", ""],
    ]);
  });

  it("refuses a quote left open", () => {
    expect(() => parseCsv('name\n"open')).toThrow(/not closed/);
  });
});

describe("rows to characterization requests", () => {
  const header = "name,proximate_basis,moisture_ar,volatile_matter,fixed_carbon,ash,ultimate_basis,carbon,hydrogen,hhv_measured_mj_kg,hhv_source";

  it("keeps empty cells empty (not reported) and converts numbers and choices", () => {
    const r = rowsFromCsv(`${header}\nRice husk A,ar,8.5,60.1,,15.2,db,38.9,5.1,,`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows[0]).toEqual({
      line: 2,
      name: "Rice husk A",
      errors: {},
      sample: { name: "Rice husk A", proximate_basis: "ar", moisture_ar: 8.5, volatile_matter: 60.1, ash: 15.2, ultimate_basis: "db", carbon: 38.9, hydrogen: 5.1 },
    });
    // fixed_carbon and the HHV stay absent: nothing is filled in.
    expect(r.rows[0]!.sample).not.toHaveProperty("fixed_carbon");
    expect(hhvLabel(r.rows[0]!.sample!)).toBe("not reported");
  });

  it("reports bad cells on their row and leaves the other rows usable", () => {
    const r = rowsFromCsv(`${header}\nA,ar,8,60,,15,,,,,\nB,xx,"8,5",60,,,,,,,\n`);
    if (!r.ok) throw new Error(r.error);
    expect(r.rows[0]!.sample).not.toBeNull();
    expect(r.rows[1]!.sample).toBeNull();
    expect(r.rows[1]!.errors).toEqual({
      proximate_basis: '"xx" is not one of ar, db',
      moisture_ar: '"8,5" is not a number: use a point as the decimal separator',
      ash: "required",
    });
  });

  it("labels measured and estimated heating values differently", () => {
    const r = rowsFromCsv("name,proximate_basis,volatile_matter,ash,hhv_measured_mj_kg,hhv_basis,hhv_source,hhv_estimate_method\nM,db,70,5,18.9,db,Lab X,\nE,db,70,5,,,,channiwala_parikh_2002\n");
    if (!r.ok) throw new Error(r.error);
    expect(r.rows.map((x) => hhvLabel(x.sample!))).toEqual(["measured, 18.9 MJ/kg db", "estimate (Channiwala & Parikh 2002)"]);
  });

  it("stops on file-level problems: unknown, repeated or missing columns, no rows, too many rows", () => {
    expect(rowsFromCsv("name,proximate_basis,volatile_matter,ash,moisture\nA,db,70,5,1")).toEqual({
      ok: false,
      error: "Unknown column: moisture. Use the template's column names.",
    });
    expect(rowsFromCsv("name,name,proximate_basis,volatile_matter,ash\n")).toMatchObject({ ok: false, error: "Repeated column: name." });
    expect(rowsFromCsv("name,proximate_basis,volatile_matter\nA,db,70")).toMatchObject({ ok: false, error: "Missing required column: ash." });
    expect(rowsFromCsv("name,proximate_basis,volatile_matter,ash\n")).toMatchObject({ ok: false, error: "The file has a header but no rows." });
    const many = `name,proximate_basis,volatile_matter,ash\n${"A,db,70,5\n".repeat(MAX_IMPORT_ROWS + 1)}`;
    expect(rowsFromCsv(many)).toMatchObject({ ok: false });
  });

  it("offers a template with every column and no values", () => {
    expect(templateCsv()).toBe(`${IMPORT_COLUMNS.map((c) => c.key).join(",")}\r\n`);
    expect(rowsFromCsv(templateCsv())).toMatchObject({ ok: false, error: "The file has a header but no rows." });
  });
});
