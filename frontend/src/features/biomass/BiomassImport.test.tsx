import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "../../test/fetchMock";
import { BiomassImport } from "./BiomassImport";

const CSV = [
  "name,proximate_basis,volatile_matter,ash,hhv_measured_mj_kg,hhv_source",
  "Good,db,70,5,18.9,Lab X",
  "Closure fails,db,98,5,,",
  "Bad cell,db,seventy,5,,",
].join("\n");

const OK = { checks: [{ name: "proximate", total: 100, tolerance: 0.5, passed: true }], warnings: [] };
const JOB = { id: "11111111-2222-3333-4444-555555555555", kind: "biomass_batch", status: "succeeded", progress: 1, message: null, params: {}, result: { created_run_ids: ["r1"], failed: [] }, error: null, code_version: "abc", created_at: "2026-12-04T00:00:00Z", started_at: null, finished_at: null, run_id: null };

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

function choose(csv: string, name = "analyses.csv") {
  fireEvent.change(screen.getByLabelText(/Choose CSV file/), { target: { files: [new File([csv], name, { type: "text/csv" })] } });
}

describe("biomass batch import", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("checks every row with the backend, then imports only the accepted rows through the batch job", async () => {
    const fetchMock = mockApi({
      "POST /api/v1/biomass/characterize": (body: unknown) =>
        (body as { name: string }).name === "Good"
          ? { json: OK }
          : { status: 422, json: { title: "Validation failed", detail: "fixed_carbon: outside 100", errors: [{ field: "fixed_carbon", loc: ["body", "fixed_carbon"], message: "VM + FC + ash outside 100 ± 0.5" }] } },
      "POST /api/v1/jobs": { ...JOB, status: "queued", result: null },
      [`GET /api/v1/jobs/${JOB.id}`]: JOB,
    });
    renderImport();
    choose(CSV);

    const table = await screen.findByRole("table", { name: "Rows to import" });
    await waitFor(() => expect(within(table).getAllByText(/Accepted|Rejected|Invalid/)).toHaveLength(3));
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("measured, 18.9 MJ/kg db");
    expect(rows[0]).toHaveTextContent("Accepted");
    expect(rows[1]).toHaveTextContent("Rejected");
    expect(rows[1]).toHaveTextContent("fixed_carbon: VM + FC + ash outside 100 ± 0.5");
    expect(rows[2]).toHaveTextContent("Invalid");
    expect(rows[2]).toHaveTextContent('volatile_matter: "seventy" is not a number');
    // The row that failed in the file is never sent to the backend.
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("characterize"))).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Import 1 run" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/v1/jobs" && i?.method === "POST")).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([u, i]) => String(u) === "/api/v1/jobs" && i?.method === "POST")!;
    expect(JSON.parse(String(init!.body))).toEqual({
      kind: "biomass_batch",
      params: { samples: [{ name: "Good", proximate_basis: "db", volatile_matter: 70, ash: 5, hhv_measured_mj_kg: 18.9, hhv_source: "Lab X" }] },
    });
    // Without EventSource (jsdom) the job is polled every 1.5 s.
    expect(await screen.findByText(/Saved 1 run; 2 rows not imported\./, undefined, { timeout: 4000 })).toBeInTheDocument();
  });

  it("marks rows as not checked, not rejected, when the backend cannot check them, and imports nothing", async () => {
    mockApi({ "POST /api/v1/biomass/characterize": () => ({ status: 503, json: { title: "Service unavailable", detail: "database unreachable" } }) });
    renderImport();
    choose("name,proximate_basis,volatile_matter,ash\nGood,db,70,5\n");
    const table = await screen.findByRole("table", { name: "Rows to import" });
    expect(await within(table).findByText("Not checked")).toBeInTheDocument();
    expect(table).toHaveTextContent("Not checked: database unreachable");
    expect(screen.getByRole("button", { name: "Import 0 runs" })).toBeDisabled();
  });

  it("explains that Excel workbooks must be saved as CSV, and reports file-level errors", async () => {
    mockApi({});
    renderImport();
    choose("x", "analyses.xlsx");
    expect(await screen.findByRole("alert")).toHaveTextContent("Save the sheet as CSV (UTF-8)");
    choose("name,proximate_basis,volatile_matter\nA,db,70");
    expect(await screen.findByRole("alert")).toHaveTextContent("Missing required column: ash.");
    expect(screen.queryByRole("button", { name: /Import/ })).not.toBeInTheDocument();
  });
});
