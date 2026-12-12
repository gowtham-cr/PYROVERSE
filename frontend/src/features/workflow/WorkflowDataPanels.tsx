/**
 * Dataset panels of a saved workflow: row accounting (every uploaded row and worksheet accounted for, with the header
 * repairs to confirm) and the profile of a measured plant time series. Values come only from the saved workflow.
 */
import { Badge, type Tone } from "../../components/ui/Badge";
import { Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";

type AnyRec = Record<string, any>;

const SEVERITY_TONE: Record<string, Tone> = { critical: "error", warning: "warn", info: "cyan" };
const ROLE_LABEL: Record<string, string> = {
  primary: "Main table",
  continuation: "Appended",
  not_combined: "Not imported",
  not_selected: "Not selected",
};

function n(v: unknown): string {
  return typeof v === "number" ? v.toLocaleString("en-US") : "—";
}

export function AccountingPanel({ accounting }: { accounting: AnyRec | null | undefined }) {
  if (!accounting) return null;
  const sheets: AnyRec[] = Array.isArray(accounting.sheets) ? accounting.sheets : [];
  const notes: string[] = Array.isArray(accounting.header_notes) ? accounting.header_notes : [];
  const titles: string[] = Array.isArray(accounting.title_rows) ? accounting.title_rows : [];
  const outcome = [
    ["accepted", accounting.accepted_rows, "ok"],
    ["rejected", accounting.rejected_rows, "error"],
    ["invalid", accounting.invalid_rows, "error"],
    ["duplicate", accounting.duplicate_rows, "warn"],
  ].filter(([, v]) => typeof v === "number") as [string, number, Tone][];
  return (
    <Panel code="WFL-ACC" title="Row accounting (every uploaded row)">
      <div className="flex flex-col gap-3" data-testid="row-accounting">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <Badge tone="neutral">Rows read: {n(accounting.rows_read)}</Badge>
          <Badge tone="neutral">Blank rows skipped: {n(accounting.blank_rows_skipped)}</Badge>
          <Badge tone="neutral">Header rows: {n(accounting.header_rows)}</Badge>
          <Badge tone="cyan">Data rows: {n(accounting.data_rows)}</Badge>
          {outcome.map(([label, v, tone]) => (
            <Badge key={label} tone={v > 0 ? tone : "neutral"}>
              {n(v)} {label}
            </Badge>
          ))}
          {accounting.reconciled === true && <Badge tone="ok">Reconciled: every data row has a result</Badge>}
          {accounting.reconciled === false && <Badge tone="error">Not reconciled: rows without a result</Badge>}
        </div>
        {sheets.length > 0 && sheets.some((s) => s.name) && (
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border text-left">
                <th className="px-2 py-1.5">Worksheet</th>
                <th className="px-2 py-1.5">Use</th>
                <th className="px-2 py-1.5 text-right">Rows read</th>
                <th className="px-2 py-1.5 text-right">Blank</th>
                <th className="px-2 py-1.5 text-right">Header</th>
                <th className="px-2 py-1.5 text-right">Data</th>
                <th className="px-2 py-1.5">Note</th>
              </tr>
            </thead>
            <tbody>
              {sheets.map((s) => (
                <tr key={s.name} className="border-b border-border/60 last:border-0">
                  <td className="px-2 py-1.5 font-medium">{s.name}</td>
                  <td className="px-2 py-1.5">
                    <Badge tone={s.role === "not_combined" ? "warn" : s.role === "not_selected" ? "neutral" : "ok"}>{ROLE_LABEL[s.role] ?? s.role}</Badge>
                  </td>
                  <td className="num px-2 py-1.5 text-right">{n(s.rows_read)}</td>
                  <td className="num px-2 py-1.5 text-right">{n(s.blank_rows)}</td>
                  <td className="num px-2 py-1.5 text-right">{n(s.header_rows)}</td>
                  <td className="num px-2 py-1.5 text-right">{n(s.data_rows)}</td>
                  <td className="px-2 py-1.5 text-text-secondary">{s.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {titles.length > 0 && (
          <p className="text-[11.5px] text-text-secondary">
            Title rows above the header (not data): {titles.map((t) => `“${t}”`).join("; ")}
          </p>
        )}
        {notes.length > 0 && (
          <ul className="flex flex-col gap-1.5 text-[12px]">
            {notes.map((note) => (
              <li key={note} className="flex items-start gap-2 rounded border border-border bg-inset/60 px-3 py-1.5">
                <Badge tone="warn">Header</Badge>
                <span className="text-text-secondary">{note}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

export function TimeseriesProfilePanel({ profile }: { profile: AnyRec | null | undefined }) {
  if (!profile) return null;
  const checks: AnyRec[] = Array.isArray(profile.checks) ? profile.checks : [];
  const columns: AnyRec[] = Array.isArray(profile.columns) ? profile.columns : [];
  const closure: AnyRec[] = Array.isArray(profile.gas_closure) ? profile.gas_closure : [];
  const tracking: AnyRec[] = Array.isArray(profile.tracking) ? profile.tracking : [];
  const time = profile.time as AnyRec | null;
  return (
    <Panel code="WFL-TSP" title="Measured time-series profile (M0 data checks; M5 measured-data checks)">
      <div className="flex flex-col gap-4" data-testid="timeseries-profile">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <Badge tone="cyan">Measured data</Badge>
          <Badge tone="neutral">{n(profile.rows)} rows × {n(profile.columns_count)} columns</Badge>
          <Badge tone="ok">{n(profile.rows_complete)} rows with every cell valid</Badge>
          <Badge tone={profile.rows_with_invalid_cells > 0 ? "warn" : "neutral"}>
            {n(profile.rows_with_invalid_cells)} rows with invalid cells (kept, flagged)
          </Badge>
          {time && (
            <Badge tone="neutral">
              Time: {fmt(time.first, 4)} → {fmt(time.last, 4)} · step {time.median_step} ({time.unit})
            </Badge>
          )}
        </div>
        {time?.assumption && <p className="text-[11.5px] text-text-secondary">Assumption: {time.assumption}</p>}

        <ul className="flex flex-col gap-1.5 text-[12px]" aria-label="Time-series checks">
          {checks.map((c, i) => (
            <li key={`${c.code}-${i}`} className="flex items-start gap-2 rounded border border-border bg-inset/60 px-3 py-1.5">
              <Badge tone={SEVERITY_TONE[c.severity] ?? "neutral"}>{c.severity}</Badge>
              <span className="text-text-secondary">
                {c.message}
                {Array.isArray(c.examples) && c.examples.length > 0 && c.examples[0]?.row !== undefined && (
                  <span className="num block text-[11px]">
                    Rows:{" "}
                    {c.examples
                      .slice(0, 8)
                      .map((e: AnyRec) => `${e.sheet ? `${e.sheet} ` : ""}row ${e.row}`)
                      .join(", ")}
                    {c.examples.length > 8 ? " …" : ""}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border text-left">
                <th className="px-2 py-1.5">Column</th>
                <th className="px-2 py-1.5">Role</th>
                <th className="px-2 py-1.5 text-right">Valid</th>
                <th className="px-2 py-1.5 text-right">Invalid</th>
                <th className="px-2 py-1.5 text-right">Min</th>
                <th className="px-2 py-1.5 text-right">Mean</th>
                <th className="px-2 py-1.5 text-right">Max</th>
                <th className="px-2 py-1.5">Unit</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((c) => (
                <tr key={c.name} className="border-b border-border/60 last:border-0">
                  <td className="px-2 py-1.5 font-medium">{c.name}</td>
                  <td className="px-2 py-1.5 text-text-secondary">{String(c.role).replace("_", " ")}</td>
                  <td className="num px-2 py-1.5 text-right">{n(c.numeric)}</td>
                  <td className="num px-2 py-1.5 text-right">{n(c.missing_marker + c.text + c.empty)}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(c.min, 4)}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(c.mean, 4)}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(c.max, 4)}</td>
                  <td className="px-2 py-1.5 text-text-secondary">{c.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {closure.length > 0 && (
          <div className="overflow-x-auto">
            <span className="label">Gas-fraction closure per sample point</span>
            <table className="mt-1 w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border text-left">
                  <th className="px-2 py-1.5">Group</th>
                  <th className="px-2 py-1.5">Species</th>
                  <th className="px-2 py-1.5 text-right">Rows used</th>
                  <th className="px-2 py-1.5 text-right">Excluded</th>
                  <th className="px-2 py-1.5 text-right">Sum min–max (mean)</th>
                  <th className="px-2 py-1.5 text-right">Rows over 100 %</th>
                </tr>
              </thead>
              <tbody>
                {closure.map((g) => (
                  <tr key={g.group} className="border-b border-border/60 last:border-0">
                    <td className="px-2 py-1.5 font-medium">{g.group}</td>
                    <td className="px-2 py-1.5 text-text-secondary">{(g.species ?? []).join(", ")}</td>
                    <td className="num px-2 py-1.5 text-right">{n(g.rows_used)}</td>
                    <td className="num px-2 py-1.5 text-right">{n(g.rows_excluded)}</td>
                    <td className="num px-2 py-1.5 text-right">
                      {fmt(g.sum_min, 2)}–{fmt(g.sum_max, 2)} % ({fmt(g.sum_mean, 2)} %)
                    </td>
                    <td className="num px-2 py-1.5 text-right">{n(g.rows_over_100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[11px] text-text-secondary">{closure[0]?.assumption}</p>
          </div>
        )}

        {tracking.length > 0 && (
          <div className="overflow-x-auto">
            <span className="label">Measurement against reference (set point)</span>
            <table className="mt-1 w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border text-left">
                  <th className="px-2 py-1.5">Quantity</th>
                  <th className="px-2 py-1.5 text-right">Rows</th>
                  <th className="px-2 py-1.5 text-right">Bias</th>
                  <th className="px-2 py-1.5 text-right">MAE</th>
                  <th className="px-2 py-1.5 text-right">RMSE</th>
                  <th className="px-2 py-1.5 text-right">Max |error|</th>
                </tr>
              </thead>
              <tbody>
                {tracking.map((t) => (
                  <tr key={t.quantity} className="border-b border-border/60 last:border-0">
                    <td className="px-2 py-1.5 font-medium">{t.quantity}</td>
                    <td className="num px-2 py-1.5 text-right">{n(t.rows_used)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmt(t.bias, 4)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmt(t.mae, 4)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmt(t.rmse, 4)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmt(t.max_abs, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[11px] text-text-secondary">Units as in the file; the file does not state them.</p>
          </div>
        )}
      </div>
    </Panel>
  );
}
