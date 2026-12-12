import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AccountingPanel, TimeseriesProfilePanel } from "./WorkflowDataPanels";

// Arbitrary test values, not results.
const ACCOUNTING = {
  rows_read: 69,
  blank_rows_skipped: 0,
  header_rows: 1,
  data_rows: 68,
  accepted_rows: 59,
  rejected_rows: 0,
  invalid_rows: 9,
  duplicate_rows: 0,
  reconciled: true,
  title_rows: ["Ultimate analysis (wt.%, dry basis)"],
  header_notes: ['Header repaired so labels and data columns agree (please confirm the mapping): header cell 7 "HHV T (K)" held 2 labels'],
  sheets: [
    { name: "Sheet1", role: "primary", rows_read: 63, blank_rows: 0, header_rows: 1, data_rows: 62, reason: null },
    { name: "Sheet2", role: "continuation", rows_read: 6, blank_rows: 0, header_rows: 0, data_rows: 6, reason: "No header row; appended." },
    { name: "Notes", role: "not_combined", rows_read: 4, blank_rows: 0, header_rows: 0, data_rows: 4, reason: "Structure differs." },
  ],
};

describe("workflow dataset panels", () => {
  it("accounts for every row and worksheet and shows header repairs to confirm", () => {
    render(<AccountingPanel accounting={ACCOUNTING} />);
    const panel = screen.getByTestId("row-accounting");
    expect(panel).toHaveTextContent("Rows read: 69");
    expect(panel).toHaveTextContent("Data rows: 68");
    expect(panel).toHaveTextContent("59 accepted");
    expect(panel).toHaveTextContent("9 invalid");
    expect(panel).toHaveTextContent("Reconciled: every data row has a result");
    const rows = within(panel).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Sheet2Appended"), expect.stringContaining("NotesNot imported")]),
    );
    expect(panel).toHaveTextContent("Title rows above the header (not data)");
    expect(panel).toHaveTextContent("please confirm the mapping");
  });

  it("shows an unreconciled import as an error and nothing without accounting", () => {
    const { container, rerender } = render(<AccountingPanel accounting={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<AccountingPanel accounting={{ ...ACCOUNTING, reconciled: false }} />);
    expect(screen.getByText("Not reconciled: rows without a result")).toBeInTheDocument();
  });

  it("lists time-series checks with their rows, columns, closure and tracking", () => {
    render(
      <TimeseriesProfilePanel
        profile={{
          rows: 120,
          columns_count: 4,
          rows_complete: 119,
          rows_with_invalid_cells: 1,
          time: { first: 0, last: 0.033, median_step: 0.0002778, unit: "not stated in the file", assumption: "If the time unit is hours, the median step is 1.000 s." },
          checks: [
            { severity: "warning", code: "TS_INVALID_CELLS", message: "2 cell(s) in 1 row(s) are not valid numbers.", examples: [{ sheet: "Sheet1", row: 51 }] },
            { severity: "info", code: "TS_TIME_REGULAR", message: "Time is strictly increasing." },
          ],
          columns: [{ name: "Plt5_PG_H2", role: "gas_fraction", numeric: 119, missing_marker: 1, text: 0, empty: 0, min: 0.4, mean: 38.1, max: 55.1, unit: "not stated in the file" }],
          gas_closure: [{ group: "Plt5_PG", species: ["Plt5_PG_H2", "Plt5_PG_CO", "Plt5_PG_CO2"], rows_used: 119, rows_excluded: 1, sum_min: 60, sum_mean: 82.5, sum_max: 90, rows_over_100: 0, assumption: "Values are read as % by volume." }],
          tracking: [{ quantity: "Plt2_Flow", rows_used: 119, bias: 0.01, mae: 0.02, rmse: 0.03, max_abs: 0.1 }],
        }}
      />,
    );
    const panel = screen.getByTestId("timeseries-profile");
    expect(panel).toHaveTextContent("Measured data");
    expect(panel).toHaveTextContent("1 rows with invalid cells (kept, flagged)");
    expect(panel).toHaveTextContent("Rows: Sheet1 row 51");
    expect(panel).toHaveTextContent("Assumption: If the time unit is hours");
    expect(within(panel).getByRole("list", { name: "Time-series checks" }).children).toHaveLength(2);
    expect(panel).toHaveTextContent("Plt5_PG_H2");
    expect(panel).toHaveTextContent("Values are read as % by volume.");
    expect(panel).toHaveTextContent("Plt2_Flow");
  });
});
