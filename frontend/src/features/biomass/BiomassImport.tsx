import { useMutation } from "@tanstack/react-query";
import { Download, FileUp, Upload } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { ApiError, api, type BiomassSampleIn, type JobOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Panel } from "../../components/ui/Panel";
import { useJobEvents } from "../jobs/useJobEvents";
import { hhvLabel, IMPORT_COLUMNS, MAX_IMPORT_ROWS, type ParsedRow, rowsFromCsv, templateCsv } from "./csvImport";

/** rejected: the backend refused the row (422); unchecked: the check itself failed (backend unreachable, server error). */
type Check =
  | { state: "checking" }
  | { state: "accepted"; detail: string }
  | { state: "rejected"; detail: string }
  | { state: "unchecked"; detail: string };

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv())}`;

function rejection(e: unknown): string {
  if (e instanceof ApiError) {
    const fields = Object.entries(e.fieldErrors).map(([k, m]) => `${k}: ${m}`);
    return fields.length ? fields.join("; ") : e.message;
  }
  return e instanceof Error ? e.message : "Check failed";
}

/** Each row is checked by the backend calculation (nothing is saved) before the user can import it. */
function useBackendChecks(rows: ParsedRow[] | null): Map<number, Check> {
  const [checks, setChecks] = useState<Map<number, Check>>(new Map());
  useEffect(() => {
    if (!rows) return setChecks(new Map());
    let cancelled = false;
    const todo = rows.filter((r) => r.sample);
    setChecks(new Map(todo.map((r) => [r.line, { state: "checking" }])));
    const run = async (r: ParsedRow) => {
      let c: Check;
      try {
        const out = await api.characterize(r.sample!);
        const failed = out.checks.filter((k) => !k.passed);
        c = failed.length
          ? { state: "rejected", detail: failed.map((k) => `${k.name}: ${k.total.toFixed(2)} wt%`).join("; ") }
          : { state: "accepted", detail: out.warnings.length ? `Closure passed; ${out.warnings.length} warning${out.warnings.length > 1 ? "s" : ""}: ${out.warnings[0]}` : "Closure passed" };
      } catch (e) {
        c = e instanceof ApiError && e.status === 422 ? { state: "rejected", detail: rejection(e) } : { state: "unchecked", detail: `Not checked: ${rejection(e)}` };
      }
      if (!cancelled) setChecks((m) => new Map(m).set(r.line, c));
    };
    // A few requests at a time: the calculation is fast, and the backend stays responsive for other pages.
    (async () => {
      const queue = [...todo];
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let r = queue.shift(); r && !cancelled; r = queue.shift()) await run(r);
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [rows]);
  return checks;
}

function JobStatus({ initial, rejected }: { initial: JobOut; rejected: number }) {
  const job = useJobEvents(initial);
  const pct = Math.round(job.progress * 100);
  const created = (job.result?.created_run_ids as string[] | undefined) ?? [];
  const failed = (job.result?.failed as { index: number; name: string; message: string }[] | undefined) ?? [];
  return (
    <div role="status" className="mt-3 flex flex-col gap-2 rounded-md border border-border bg-inset/60 px-3 py-2.5 text-[12.5px]">
      <div className="flex items-center gap-3">
        <Badge tone={job.status === "succeeded" ? "ok" : job.status === "failed" ? "error" : "cyan"}>{job.status}</Badge>
        {job.status === "succeeded" ? (
          <span>
            Saved {created.length} run{created.length === 1 ? "" : "s"}
            {failed.length ? `; ${failed.length} rejected while saving` : ""}
            {rejected ? `; ${rejected} row${rejected === 1 ? "" : "s"} not imported` : ""}.
          </span>
        ) : job.status === "failed" ? (
          <span className="text-error">{String(job.error?.message ?? "The import job failed; nothing more was saved.")}</span>
        ) : (
          <span className="text-text-secondary">{job.message ?? "Waiting for the worker"} ({pct} %)</span>
        )}
        {job.status === "succeeded" && (
          <Link to="/history" className="label ml-auto hover:!text-accent-2">
            Run history →
          </Link>
        )}
      </div>
      {failed.length > 0 && (
        <ul className="text-[12px] text-error">
          {failed.map((f) => (
            <li key={f.index}>
              {f.name}: {f.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Batch import of measured analyses from a CSV file, through the `biomass_batch` background job. */
export function BiomassImport() {
  const inputId = useId();
  const [file, setFile] = useState<{ name: string; rows: ParsedRow[] | null; error: string | null } | null>(null);
  const rows = file?.rows ?? null;
  const checks = useBackendChecks(rows);
  const submit = useMutation({
    mutationFn: (samples: BiomassSampleIn[]) => api.submitJob("biomass_batch", { samples }),
  });

  const accepted = (rows ?? []).filter((r) => checks.get(r.line)?.state === "accepted");
  const checking = (rows ?? []).some((r) => checks.get(r.line)?.state === "checking");
  const notImported = (rows?.length ?? 0) - accepted.length;

  const choose = async (f: File | undefined) => {
    submit.reset();
    if (!f) return setFile(null);
    if (/\.xlsx?$/i.test(f.name)) {
      return setFile({ name: f.name, rows: null, error: "Excel workbooks are not read directly. Save the sheet as CSV (UTF-8) and choose that file." });
    }
    const parsed = rowsFromCsv(await f.text());
    setFile(parsed.ok ? { name: f.name, rows: parsed.rows, error: null } : { name: f.name, rows: null, error: parsed.error });
  };

  return (
    <Panel
      code="BIO-IMP"
      title="Batch import (CSV)"
      className="mt-5"
      actions={
        <a href={TEMPLATE_HREF} download="pyroverse-biomass-import-template.csv" className="label inline-flex items-center gap-1.5 hover:!text-accent-2">
          <Download className="size-3.5" aria-hidden /> Column template
        </a>
      }
    >
      <p className="max-w-4xl text-[12.5px] leading-relaxed text-text-secondary">
        One measured analysis per row, with the column names of the template (up to {MAX_IMPORT_ROWS} rows). Empty cells mean
        "not reported" and are never filled in. A heating value is <em>measured</em> only when <span className="num">hhv_measured_mj_kg</span> is given
        (with <span className="num">hhv_source</span>); <span className="num">hhv_estimate_method</span> opts in to a labelled correlation estimate. The
        backend checks every row before anything is saved; rejected rows are not imported.
      </p>
      <details className="mt-2 text-[12px] text-text-secondary">
        <summary className="cursor-pointer hover:text-text-primary">Columns</summary>
        <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          {IMPORT_COLUMNS.map((c) => (
            <div key={c.key} className="contents">
              <dt className="num text-text-primary">
                {c.key}
                {c.required && <span className="text-accent"> *</span>}
              </dt>
              <dd>{c.help}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border-strong/70 bg-raised/80 px-3.5 text-[12.5px] font-medium hover:border-accent-2 hover:text-accent-2 focus-within:outline focus-within:outline-1 focus-within:outline-accent-2">
          <FileUp className="size-3.5" aria-hidden /> Choose CSV file
          <input
            id={inputId}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {file && <span className="num text-[12px] text-text-secondary">{file.name}</span>}
        {rows && (
          <Button
            variant="primary"
            icon={<Upload className="size-3.5" />}
            className="ml-auto"
            loading={submit.isPending}
            disabled={checking || accepted.length === 0 || submit.isPending || submit.isSuccess}
            onClick={() => submit.mutate(accepted.map((r) => r.sample!))}
          >
            {checking ? "Checking rows…" : `Import ${accepted.length} run${accepted.length === 1 ? "" : "s"}`}
          </Button>
        )}
      </div>

      {file?.error && (
        <div role="alert" className="mt-3 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error">
          {file.error}
        </div>
      )}
      {submit.isError && (
        <div role="alert" className="mt-3 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error">
          Import failed: {rejection(submit.error)}
        </div>
      )}
      {submit.data && <JobStatus initial={submit.data} rejected={notImported} />}

      {rows && (
        <div className="mt-3 max-h-[420px] overflow-auto rounded-md border border-border">
          <table className="w-full text-[12.5px]" aria-label="Rows to import">
            <thead className="sticky top-0 bg-panel">
              <tr className="label border-b border-border text-left">
                <th className="px-3 py-2 font-medium">Line</th>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Heating value</th>
                <th className="px-3 py-2 font-medium">Check</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const c = checks.get(r.line);
                const fileErrors = Object.entries(r.errors).map(([k, m]) => `${k}: ${m}`).join("; ");
                return (
                  <tr key={r.line} className="border-b border-border last:border-0">
                    <td className="num px-3 py-1.5 text-text-secondary">{r.line}</td>
                    <td className="max-w-[260px] truncate px-3 py-1.5" title={r.name}>
                      {r.name}
                    </td>
                    <td className="px-3 py-1.5 text-text-secondary">{r.sample ? hhvLabel(r.sample) : "—"}</td>
                    <td className="px-3 py-1.5">
                      <span className="flex items-start gap-2">
                        {!r.sample ? (
                          <Badge tone="error">Invalid</Badge>
                        ) : c?.state === "accepted" ? (
                          <Badge tone="ok">Accepted</Badge>
                        ) : c?.state === "rejected" ? (
                          <Badge tone="error">Rejected</Badge>
                        ) : c?.state === "unchecked" ? (
                          <Badge tone="warn">Not checked</Badge>
                        ) : (
                          <Badge>Checking</Badge>
                        )}
                        <span className={`text-[12px] ${!r.sample || c?.state === "rejected" ? "text-error" : c?.state === "unchecked" ? "text-warn" : "text-text-secondary"}`}>
                          {!r.sample ? fileErrors : c && c.state !== "checking" ? c.detail : ""}
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
