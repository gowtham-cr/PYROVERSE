import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "../../test/fetchMock";
import { BiomassImport } from "./BiomassImport";

const JOB = {
  id: "11111111-2222-3333-4444-555555555555",
  kind: "biomass_batch",
  status: "succeeded",
  progress: 1,
  message: null,
  params: {},
  result: { created_run_ids: ["aaaaaaaa-1111-2222-3333-444444444444"], failed: [] },
  error: null,
  code_version: "abc",
  created_at: "2026-12-05T00:00:00Z",
  started_at: null,
  finished_at: null,
  run_id: null,
};

const PREVIEW = {
  filename: "analyses.xlsx",
  format: "xlsx",
  file_size_bytes: 2048,
  sheet_name: "BiomassSamples",
  available_sheets: ["BiomassSamples", "Notes"],
  total_rows: 3,
  columns: [
    { index: 0, name: "Sample Name", detected_type: "text", non_empty_count: 3, missing_count: 0, sample_values: ["Bagasse"], suggested_field: "name", match_confidence: "high", match_reason: "Matched alias" },
    { index: 1, name: "VM (wt%)", detected_type: "number", non_empty_count: 3, missing_count: 0, sample_values: ["82.25"], suggested_field: "volatile_matter", match_confidence: "high", match_reason: "Normalized" },
    { index: 2, name: "Ash", detected_type: "number", non_empty_count: 3, missing_count: 0, sample_values: ["1.36"], suggested_field: "ash", match_confidence: "high", match_reason: "Exact match" },
  ],
  preview_rows: [
    { line: 2, cells: ["Bagasse", "82.25", "1.36"] },
    { line: 3, cells: ["Bagasse", "82.25", "1.36"] },
    { line: 4, cells: ["Closure fails", "98", "5"] },
  ],
  target_fields: [
    { key: "name", label: "Sample / run name", kind: "text", required: true, unit: null, options: [], help: "Run name" },
    { key: "volatile_matter", label: "Volatile matter", kind: "number", required: true, unit: "wt%", options: [], help: "VM" },
    { key: "ash", label: "Ash content", kind: "number", required: true, unit: "wt%", options: [], help: "Ash" },
  ],
};

const PARSED = {
  filename: "analyses.xlsx",
  format: "xlsx",
  file_size_bytes: 2048,
  sheet_name: "BiomassSamples",
  available_sheets: ["BiomassSamples", "Notes"],
  accepted_count: 1,
  rejected_count: 1,
  invalid_count: 0,
  duplicate_count: 1,
  provenance_summary: "Source file: analyses.xlsx (XLSX, 2048 bytes), validated 2026-12-05, units: wt%, MJ/kg",
  rows: [
    {
      line: 2,
      name: "Bagasse",
      status: "accepted",
      sample: { name: "Bagasse", proximate_basis: "db", volatile_matter: 82.25, ash: 1.36, data_source: "[Uploaded: analyses.xlsx]" },
      errors: {},
      warnings: [],
      detail: "Closure passed",
      hhv_label: "not reported",
      duplicate_of_line: null,
      characterization: null,
    },
    {
      line: 3,
      name: "Bagasse",
      status: "duplicate",
      sample: null,
      errors: { duplicate: "Exact duplicate of line 2" },
      warnings: [],
      detail: "Duplicate of line 2 (not imported)",
      hhv_label: "not reported",
      duplicate_of_line: 2,
      characterization: null,
    },
    {
      line: 4,
      name: "Closure fails",
      status: "rejected",
      sample: null,
      errors: { fixed_carbon: "VM + FC + ash outside 100 ± 0.5" },
      warnings: [],
      detail: "fixed_carbon: VM + FC + ash outside 100 ± 0.5",
      hhv_label: "not reported",
      duplicate_of_line: null,
      characterization: null,
    },
  ],
};

function renderImport() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BiomassImport />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("biomass dataset upload & processing workflow", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("previews file, maps columns, validates rows/duplicates, imports via batch job, and exposes simulation links", async () => {
    const fetchMock = mockApi({
      "POST /api/v1/biomass/import/preview": PREVIEW,
      "POST /api/v1/biomass/import/parse": PARSED,
      "POST /api/v1/jobs": { ...JOB, status: "queued", result: null },
      [`GET /api/v1/jobs/${JOB.id}`]: JOB,
    });
    renderImport();

    const xlsxFile = new File([new Uint8Array([80, 75, 3, 4])], "analyses.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(screen.getByLabelText(/Browse Files/), { target: { files: [xlsxFile] } });

    // Step 2: Raw preview table and sheet selector appear
    const previewTable = await screen.findByRole("table", { name: "Uploaded file preview" });
    expect(within(previewTable).getAllByText("Bagasse").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("analyses.xlsx")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Sheet" })).toHaveValue("BiomassSamples");

    // Step 3 -> Step 4: Validate dataset
    fireEvent.click(screen.getByRole("button", { name: "Validate dataset" }));
    const resultsTable = await screen.findByRole("table", { name: "Rows to import" });
    expect(within(resultsTable).getByText("Accepted")).toBeInTheDocument();
    expect(within(resultsTable).getByText("Duplicate")).toBeInTheDocument();
    expect(within(resultsTable).getByText("Rejected")).toBeInTheDocument();
    expect(screen.getByText(/Source file: analyses\.xlsx/)).toBeInTheDocument();

    // Step 5: Import only accepted rows via existing jobs API
    fireEvent.click(screen.getByRole("button", { name: "Import 1 validated run" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/v1/jobs" && i?.method === "POST")).toBe(true),
    );

    // Steps 6–7: Direct simulation launch links appear after import finishes
    expect(await screen.findByText(/Saved 1 run from uploaded dataset/, undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Run Pyrolysis/ })).toHaveAttribute(
      "href",
      "/pyrolysis?feed=aaaaaaaa-1111-2222-3333-444444444444",
    );
    expect(screen.getByRole("link", { name: /Run Gasification/ })).toHaveAttribute(
      "href",
      "/gasification?feed=aaaaaaaa-1111-2222-3333-444444444444",
    );
    expect(screen.getByRole("link", { name: /Run Flowsheet/ })).toHaveAttribute(
      "href",
      "/process?feed=aaaaaaaa-1111-2222-3333-444444444444",
    );
  });

  it("supports .xls files and clearly rejects unsupported file formats", async () => {
    mockApi({
      "POST /api/v1/biomass/import/preview": { ...PREVIEW, filename: "legacy.xls", format: "xls", available_sheets: ["Sheet1"], sheet_name: "Sheet1" },
    });
    renderImport();

    // Unsupported format (.txt) refused immediately with clear message
    fireEvent.change(screen.getByLabelText(/Browse Files/), {
      target: { files: [new File(["hello"], "notes.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Unsupported file format");

    // Legacy .xls file accepted and previewed
    fireEvent.change(screen.getByLabelText(/Browse Files/), {
      target: { files: [new File([new Uint8Array([9, 0, 4, 0])], "legacy.xls", { type: "application/vnd.ms-excel" })] },
    });
    expect(await screen.findByRole("table", { name: "Uploaded file preview" })).toBeInTheDocument();
    expect(screen.getByText("legacy.xls")).toBeInTheDocument();
  });

  it("displays clear validation errors when the backend refuses units or file contents", async () => {
    mockApi({
      "POST /api/v1/biomass/import/preview": PREVIEW,
      "POST /api/v1/biomass/import/parse": () => ({
        status: 422,
        json: {
          title: "Validation failed",
          detail: 'hhv_unit: Unsupported HHV unit "BTU/lb".',
          errors: [{ field: "hhv_unit", loc: ["body", "hhv_unit"], message: 'Unsupported HHV unit "BTU/lb".' }],
        },
      }),
    });
    renderImport();
    fireEvent.change(screen.getByLabelText(/Browse Files/), {
      target: { files: [new File(["a,b\n1,2\n"], "test.csv", { type: "text/csv" })] },
    });
    await screen.findByRole("table", { name: "Uploaded file preview" });
    fireEvent.click(screen.getByRole("button", { name: "Validate dataset" }));
    expect(await screen.findByRole("alert")).toHaveTextContent('Unsupported HHV unit "BTU/lb"');
  });

  it("hides manual mapping table when all required columns are confidently auto-mapped and shows simple manual table when uncertain/missing", async () => {
    mockApi({
      "POST /api/v1/biomass/import/preview": {
        ...PREVIEW,
        auto_mapping_complete: false,
        missing_required_fields: ["ash"],
        columns: [
          { index: 0, name: "Feedstock", detected_type: "text", non_empty_count: 2, missing_count: 0, sample_values: ["Pine", "Rice husk"], suggested_field: "name", match_confidence: "high", match_reason: "Matched" },
          { index: 1, name: "volatile_matter_percent", detected_type: "number", non_empty_count: 2, missing_count: 0, sample_values: ["81.2", "68.5"], suggested_field: "volatile_matter", match_confidence: "high", match_reason: "Matched" },
          { index: 2, name: "Mineral Residue", detected_type: "number", non_empty_count: 2, missing_count: 0, sample_values: ["2.1", "19.4"], suggested_field: null, match_confidence: "none", match_reason: null },
        ],
      },
    });
    renderImport();
    fireEvent.change(screen.getByLabelText(/Browse Files/), {
      target: { files: [new File(["a,b,c\n1,2,3\n"], "custom.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });

    // Confident columns appear in compact auto-mapped chips
    const autoChips = await screen.findByLabelText("Auto-mapped columns");
    expect(within(autoChips).getByText("Feedstock")).toBeInTheDocument();
    expect(within(autoChips).getByText("volatile_matter_percent")).toBeInTheDocument();

    // Missing required field guidance + simple manual mapping table only shows the unmapped column with sample values
    expect(screen.getByRole("alert")).toHaveTextContent(/Missing required biomass field: ash/);
    const manualTable = screen.getByRole("table", { name: "Manual column mapping" });
    expect(within(manualTable).getByText("Mineral Residue")).toBeInTheDocument();
    expect(within(manualTable).getByText("2.1, 19.4")).toBeInTheDocument();
    expect(within(manualTable).queryByText("Feedstock")).not.toBeInTheDocument();

    // Mapping it resolves the missing required warning immediately
    fireEvent.change(within(manualTable).getByLabelText("Map column Mineral Residue"), { target: { value: "ash" } });
    expect(screen.queryByText(/Missing required biomass field/)).not.toBeInTheDocument();
  });

  it("accounts for 34,200-row datasets across 69 safe 500-row batches and uses /import/batch without dropping rows", async () => {
    const batchJob1 = { ...JOB, id: "22222222-1111-1111-1111-111111111111", result: { created_run_ids: ["bbbbbbbb-1111-2222-3333-444444444444"], failed: [] } };
    const fetchMock = mockApi({
      "POST /api/v1/biomass/import/preview": { ...PREVIEW, total_rows: 34200 },
      "POST /api/v1/biomass/import/parse": {
        ...PARSED,
        total_rows_processed: 34200,
        batches_processed: 69,
        batch_size: 500,
        failed_batches: 0,
        rows_truncated: true,
        accepted_count: 1200,
        rejected_count: 100,
        invalid_count: 50,
        duplicate_count: 32850,
      },
      "POST /api/v1/biomass/import/batch": {
        filename: "analyses.xlsx",
        format: "xlsx",
        file_sha256: "abc",
        total_input_rows: 34200,
        processed_rows: 34200,
        accepted_rows: 1200,
        rejected_rows: 100,
        invalid_rows: 50,
        duplicate_rows: 32850,
        batch_size: 500,
        parse_batches: 69,
        import_batches: 3,
        failed_batches: 0,
        batch_failures: [],
        jobs: [batchJob1],
      },
      [`GET /api/v1/jobs/${batchJob1.id}`]: batchJob1,
    });

    renderImport();
    fireEvent.change(screen.getByLabelText(/Browse Files/), {
      target: { files: [new File([new Uint8Array([80, 75, 3, 4])], "large_34200.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });
    await screen.findByRole("table", { name: "Uploaded file preview" });

    fireEvent.click(screen.getByRole("button", { name: "Validate dataset" }));
    expect(await screen.findByText(/Total input: 34200/)).toBeInTheDocument();
    expect(screen.getByText(/Processed: 34200 \(69 batches × 500\)/)).toBeInTheDocument();
    expect(screen.getByText("0 failed batches")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import 1200 validated runs" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/v1/biomass/import/batch" && i?.method === "POST")).toBe(true),
    );
    expect(await screen.findByText(/1200 accepted runs imported/)).toBeInTheDocument();
  });
});
