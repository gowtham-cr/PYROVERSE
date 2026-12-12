import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Download, FileSpreadsheet, FileUp, ShieldCheck, Upload } from "lucide-react";
import { type DragEvent, useId, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  ApiError,
  api,
  type BiomassImportBatchOut,
  type BiomassImportParseOut,
  type BiomassImportPreviewOut,
  type BiomassSampleIn,
  type JobOut,
} from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { SelectField } from "../../components/ui/Fields";
import { Panel } from "../../components/ui/Panel";
import { shortId } from "../history/RunTable";
import { useJobEvents } from "../jobs/useJobEvents";
import { ColumnMappingSection } from "./ColumnMappingSection";
import { IMPORT_COLUMNS, MAX_IMPORT_ROWS, templateCsv } from "./csvImport";
import { AccountingPanel } from "../workflow/WorkflowDataPanels";

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv())}`;
const SUPPORTED_EXT = /\.(csv|xlsx|xls)$/i;

type AnalysisMode = "auto" | "proximate_only" | "proximate_and_ultimate";
type ProxBasis = "" | "ar" | "db";
type UltBasis = "" | "db" | "daf";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function rejection(e: unknown): string {
  if (e instanceof ApiError) {
    const fields = Object.entries(e.fieldErrors).map(([k, m]) => `${k}: ${m}`);
    return fields.length ? fields.join("; ") : e.message;
  }
  return e instanceof Error ? e.message : "Request failed";
}

function bytesToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function typeTone(t: string): "cyan" | "neutral" | "warn" {
  if (t === "number") return "cyan";
  if (t === "mixed") return "warn";
  return "neutral";
}

function StepPill({ step, label, state }: { step: number; label: string; state: "done" | "active" | "pending" }) {
  const cls =
    state === "done"
      ? "border-accent/50 bg-accent/15 text-accent"
      : state === "active"
        ? "border-accent-2/60 bg-accent-2/15 text-accent-2"
        : "border-border bg-inset/40 text-text-secondary";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      <span className="num">{step}.</span> {label}
    </span>
  );
}

function JobStatus({
  initial,
  rejected,
  importedNames,
}: {
  initial: JobOut;
  rejected: number;
  importedNames: string[];
}) {
  const job = useJobEvents(initial);
  const pct = Math.round(job.progress * 100);
  const created = (job.result?.created_run_ids as string[] | undefined) ?? [];
  const failed = (job.result?.failed as { index: number; name: string; message: string }[] | undefined) ?? [];

  return (
    <div role="status" className="mt-4 flex flex-col gap-3 rounded-md border border-border bg-inset/60 px-4 py-3 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={job.status === "succeeded" ? "ok" : job.status === "failed" ? "error" : "cyan"}>{job.status}</Badge>
        {job.status === "succeeded" ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-text-primary">
            <CheckCircle2 className="size-4 text-accent" aria-hidden />
            Saved {created.length} run{created.length === 1 ? "" : "s"} from uploaded dataset
            {failed.length ? `; ${failed.length} rejected while saving` : ""}
            {rejected ? `; ${rejected} row${rejected === 1 ? "" : "s"} not imported` : ""}.
          </span>
        ) : job.status === "failed" ? (
          <span className="text-error">{String(job.error?.message ?? "The import job failed; nothing more was saved.")}</span>
        ) : (
          <span className="text-text-secondary">
            {job.message ?? "Importing validated rows…"} ({pct} %)
          </span>
        )}
        {job.status === "succeeded" && (
          <Link to="/history" className="label ml-auto hover:!text-accent-2">
            Run history →
          </Link>
        )}
      </div>

      {job.status !== "succeeded" && job.status !== "failed" && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
          <div className="h-full bg-accent-2 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      )}

      {job.status === "succeeded" && created.length > 0 && (
        <div className="border-t border-border pt-2.5">
          <div className="label mb-2 text-accent">Steps 6–7 · Run simulation &amp; view results with uploaded data</div>
          <ul className="flex flex-col gap-2">
            {created.map((runId, idx) => (
              <li
                key={runId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border bg-panel/70 px-3 py-2 text-[12px]"
              >
                <span className="flex items-center gap-2">
                  <Badge tone="cyan">Uploaded data</Badge>
                  <span className="font-medium text-text-primary">{importedNames[idx] ?? `Imported run ${idx + 1}`}</span>
                  <span className="num text-[11px] text-text-secondary">{shortId(runId)}</span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <Link to={`/biomass?run=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Characterization <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/pyrolysis?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Pyrolysis <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/gasification?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Gasification <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/process?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Flowsheet <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/reports?run=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Report <ArrowRight className="inline size-3" />
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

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

function MultiBatchStatus({
  batchOut,
  importedNames,
}: {
  batchOut: BiomassImportBatchOut;
  importedNames: string[];
}) {
  const jobQueries = useQueries({
    queries: (batchOut.jobs ?? []).map((initial) => ({
      queryKey: ["job", initial.id],
      queryFn: () => api.job(initial.id),
      initialData: initial,
      refetchInterval: (q: { state: { data?: JobOut } }) => {
        const st = q.state.data?.status;
        return st === "queued" || st === "running" ? 1200 : false;
      },
      retry: false,
    })),
  });

  const jobs = jobQueries.map((q) => q.data).filter((j): j is JobOut => !!j);
  const completedJobs = jobs.filter((j) => j.status === "succeeded").length;
  const failedJobs = jobs.filter((j) => j.status === "failed").length + batchOut.failed_batches;
  const allDone = completedJobs + jobs.filter((j) => j.status === "failed").length === jobs.length;
  const createdIds = jobs.flatMap((j) => ((j.result?.created_run_ids as string[] | undefined) ?? []));
  const avgProgress = jobs.length ? jobs.reduce((acc, j) => acc + (j.status === "succeeded" ? 1 : j.progress), 0) / jobs.length : 1;
  const pct = Math.round(avgProgress * 100);

  return (
    <div role="status" className="mt-4 flex flex-col gap-3 rounded-md border border-border bg-inset/60 px-4 py-3 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={allDone && failedJobs === 0 ? "ok" : failedJobs > 0 ? "error" : "cyan"}>
          {allDone ? (failedJobs > 0 ? "completed with errors" : "succeeded") : "running batches"}
        </Badge>
        <span className="font-medium text-text-primary">
          {createdIds.length} of {batchOut.accepted_rows} accepted runs imported across {completedJobs}/{batchOut.import_batches} batches (
          {batchOut.batch_size} rows/batch; {batchOut.failed_batches} failed batches)
        </span>
        {allDone && (
          <Link to="/history" className="label ml-auto hover:!text-accent-2">
            Run history →
          </Link>
        )}
      </div>

      <div className="flex flex-wrap gap-2 text-[11.5px]">
        <Badge tone="neutral">Total input: {batchOut.total_input_rows}</Badge>
        <Badge tone="cyan">Processed: {batchOut.processed_rows}</Badge>
        <Badge tone="ok">Accepted: {batchOut.accepted_rows}</Badge>
        <Badge tone={batchOut.rejected_rows + batchOut.invalid_rows > 0 ? "error" : "neutral"}>
          Rejected/Invalid: {batchOut.rejected_rows + batchOut.invalid_rows}
        </Badge>
        <Badge tone={batchOut.duplicate_rows > 0 ? "warn" : "neutral"}>Duplicates: {batchOut.duplicate_rows}</Badge>
        <Badge tone={failedJobs > 0 ? "error" : "ok"}>Failed batches: {failedJobs}</Badge>
      </div>

      {!allDone && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
          <div className="h-full bg-accent-2 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      )}

      {createdIds.length > 0 && (
        <div className="border-t border-border pt-2.5">
          <div className="label mb-2 text-accent">
            Steps 6–7 · Launch simulations on imported feedstocks (showing first {Math.min(10, createdIds.length)} of {createdIds.length})
          </div>
          <ul className="flex flex-col gap-2">
            {createdIds.slice(0, 10).map((runId, idx) => (
              <li
                key={runId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border bg-panel/70 px-3 py-2 text-[12px]"
              >
                <span className="flex items-center gap-2">
                  <Badge tone="cyan">Uploaded data</Badge>
                  <span className="font-medium text-text-primary">{importedNames[idx] ?? `Imported run ${idx + 1}`}</span>
                  <span className="num text-[11px] text-text-secondary">{shortId(runId)}</span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <Link to={`/biomass?run=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Characterization <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/pyrolysis?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Pyrolysis <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/gasification?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Gasification <ArrowRight className="inline size-3" />
                  </Link>
                  <Link to={`/process?feed=${encodeURIComponent(runId)}`} className="label hover:!text-accent-2">
                    Run Flowsheet <ArrowRight className="inline size-3" />
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Real dataset file upload, preview, column mapping, validation and batch import
 * for CSV, .xlsx and .xls biomass datasets, connected directly to M1–M4 simulations.
 */
export function BiomassImport() {
  const inputId = useId();
  const qc = useQueryClient();

  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number; b64: string } | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string>("Idle");
  const [fileError, setFileError] = useState<string | null>(null);

  const [preview, setPreview] = useState<BiomassImportPreviewOut | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>("auto");
  const [defaultProxBasis, setDefaultProxBasis] = useState<ProxBasis>("db");
  const [defaultUltBasis, setDefaultUltBasis] = useState<UltBasis>("db");
  const [compositionUnit, setCompositionUnit] = useState<string>("wt%");
  const [hhvUnit, setHhvUnit] = useState<string>("MJ/kg");
  const [skipDuplicates, setSkipDuplicates] = useState<boolean>(true);

  const [validated, setValidated] = useState<BiomassImportParseOut | null>(null);
  const [validateError, setValidateError] = useState<string | null>(null);
  const [validating, setValidating] = useState<boolean>(false);

  const buildCleanMapping = (): Record<string, string | null> => {
    const cleanMap: Record<string, string | null> = {};
    for (const col of preview?.columns ?? []) {
      cleanMap[col.name] = mapping[col.name] || null;
    }
    return cleanMap;
  };

  const submit = useMutation({
    mutationFn: (samples: BiomassSampleIn[]) => api.submitJob("biomass_batch", { samples }),
    onSuccess: () => {
      setUploadStatus("Import queued");
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });

  const submitBatches = useMutation({
    mutationFn: () =>
      api.submitBiomassImportBatches({
        filename: selectedFile!.name,
        content_base64: selectedFile!.b64,
        sheet_name: preview?.sheet_name ?? null,
        column_mapping: buildCleanMapping(),
        analysis_mode: analysisMode,
        default_proximate_basis: defaultProxBasis || null,
        default_ultimate_basis: defaultUltBasis || null,
        default_hhv_basis: "db",
        composition_unit: compositionUnit,
        hhv_unit: hhvUnit,
        skip_duplicates: skipDuplicates,
        record_provenance: true,
      }),
    onSuccess: (res) => {
      setUploadStatus(`Queued ${res.import_batches} batches (${res.accepted_rows} runs)`);
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });

  const loadPreview = async (name: string, size: number, b64: string, sheetName?: string) => {
    setFileError(null);
    setValidateError(null);
    setValidated(null);
    submit.reset();
    submitBatches.reset();
    setUploadStatus("Reading file…");
    try {
      const res = await api.previewBiomassImport({
        filename: name,
        content_base64: b64,
        sheet_name: sheetName ?? null,
      });
      setSelectedFile({ name, size, b64 });
      setPreview(res);
      const nextMap: Record<string, string> = {};
      for (const col of res.columns) {
        if (col.suggested_field) nextMap[col.name] = col.suggested_field;
      }
      setMapping(nextMap);
      if (res.detected_proximate_basis === "ar" || res.detected_proximate_basis === "db") {
        setDefaultProxBasis(res.detected_proximate_basis);
      }
      if (res.detected_ultimate_basis === "db" || res.detected_ultimate_basis === "daf") {
        setDefaultUltBasis(res.detected_ultimate_basis);
      }
      if (res.detected_hhv_unit === "kJ/kg" || res.detected_hhv_unit === "MJ/kg") {
        setHhvUnit(res.detected_hhv_unit);
      }
      setUploadStatus(`Preview ready (${res.total_rows} row${res.total_rows === 1 ? "" : "s"})`);
    } catch (e) {
      setPreview(null);
      setFileError(rejection(e));
      setUploadStatus("Upload error");
    }
  };

  const handleFile = async (f: File | undefined) => {
    submit.reset();
    submitBatches.reset();
    setFileError(null);
    setValidateError(null);
    setValidated(null);
    if (!f) {
      setSelectedFile(null);
      setPreview(null);
      setUploadStatus("Idle");
      return;
    }
    if (!SUPPORTED_EXT.test(f.name)) {
      setSelectedFile({ name: f.name, size: f.size, b64: "" });
      setPreview(null);
      setFileError("Unsupported file format. Choose a .csv, .xlsx, or .xls file.");
      setUploadStatus("Unsupported format");
      return;
    }
    const b64 = bytesToBase64(await f.arrayBuffer());
    await loadPreview(f.name, f.size, b64);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleFile(e.dataTransfer.files?.[0]);
  };

  const runValidation = async () => {
    if (!selectedFile || !preview) return;
    setValidating(true);
    setValidateError(null);
    setValidated(null);
    submit.reset();
    submitBatches.reset();
    setUploadStatus("Validating dataset…");
    try {
      const cleanMap = buildCleanMapping();
      const res = await api.parseBiomassImport({
        filename: selectedFile.name,
        content_base64: selectedFile.b64,
        sheet_name: preview.sheet_name ?? null,
        column_mapping: cleanMap,
        analysis_mode: analysisMode,
        default_proximate_basis: defaultProxBasis || null,
        default_ultimate_basis: defaultUltBasis || null,
        default_hhv_basis: "db",
        composition_unit: compositionUnit,
        hhv_unit: hhvUnit,
        skip_duplicates: skipDuplicates,
        record_provenance: true,
      });
      setValidated(res);
      setUploadStatus(
        `Validated: ${res.accepted_count} accepted, ${res.rejected_count + res.invalid_count} rejected/invalid${res.duplicate_count ? `, ${res.duplicate_count} duplicate` : ""}`,
      );
    } catch (e) {
      setValidateError(rejection(e));
      setUploadStatus("Validation error");
    } finally {
      setValidating(false);
    }
  };

  const acceptedSamples = useMemo(
    () =>
      (validated?.rows ?? [])
        .filter((r) => r.status === "accepted" && r.sample)
        .map((r) => r.sample!),
    [validated],
  );
  const notImported = validated
    ? (validated.total_rows_processed ?? validated.rows.length) - validated.accepted_count
    : 0;
  const totalAcceptedCount = validated?.accepted_count ?? acceptedSamples.length;
  const useMultiBatchSubmit = !!validated && (validated.rows_truncated || validated.accepted_count > MAX_IMPORT_ROWS);
  const anySubmitSuccess = submit.isSuccess || submitBatches.isSuccess;
  const anySubmitPending = submit.isPending || submitBatches.isPending;

  const stepState = (n: number): "done" | "active" | "pending" => {
    if (n === 1) return preview ? "done" : "active";
    if (n === 2) return validated ? "done" : preview ? "active" : "pending";
    if (n === 3) return validated ? "done" : preview ? "active" : "pending";
    if (n === 4) return anySubmitSuccess ? "done" : validated ? "done" : "pending";
    if (n === 5) return anySubmitSuccess ? "done" : validated && totalAcceptedCount > 0 ? "active" : "pending";
    return anySubmitSuccess ? "active" : "pending";
  };

  return (
    <Panel
      code="BIO-IMP"
      title="Dataset upload & processing (CSV / Excel)"
      className="mt-5"
      actions={
        <div className="flex flex-wrap items-center gap-3">
          <a href={TEMPLATE_HREF} download="pyroverse-biomass-import-template.csv" className="label inline-flex items-center gap-1.5 hover:!text-accent-2">
            <Download className="size-3.5" aria-hidden /> CSV template
          </a>
          <a href="/api/v1/biomass/import/template.xlsx" download="pyroverse-biomass-import-template.xlsx" className="label inline-flex items-center gap-1.5 hover:!text-accent-2">
            <Download className="size-3.5" aria-hidden /> Excel template (.xlsx)
          </a>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Dataset upload workflow steps">
        <StepPill step={1} label="Choose File" state={stepState(1)} />
        <StepPill step={2} label="Preview Data" state={stepState(2)} />
        <StepPill step={3} label="Map Columns" state={stepState(3)} />
        <StepPill step={4} label="Validate" state={stepState(4)} />
        <StepPill step={5} label="Import Dataset" state={stepState(5)} />
        <StepPill step={6} label="Run Simulation" state={stepState(6)} />
        <StepPill step={7} label="View Results" state={stepState(6)} />
      </div>

      <p className="max-w-4xl text-[12.5px] leading-relaxed text-text-secondary">
        Upload a real experimental biomass dataset in <span className="num">.csv</span>, <span className="num">.xlsx</span> or{" "}
        <span className="num">.xls</span> format (up to 50,000 rows, 15 MiB with safe {MAX_IMPORT_ROWS}-row batch processing). Preview raw rows, confirm any uncertain column mappings, validate mass closure, units and duplicates on the backend, then import directly for characterization,
        pyrolysis, gasification and flowsheet simulations. Empty cells remain "not reported" and are never fabricated.
      </p>

      {/* Step 1: Drag-and-drop & Browse */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed px-4 py-4 transition-colors ${dragging ? "border-accent-2 bg-accent-2/10" : "border-border-strong/70 bg-inset/40"
          }`}
      >
        <div className="flex items-center gap-3">
          <FileSpreadsheet className="size-5 text-accent-2" aria-hidden />
          <div>
            <div className="text-[13px] font-medium text-text-primary">
              Drag and drop a CSV or Excel file here, or browse from disk
            </div>
            <div className="text-[11.5px] text-text-secondary">
              Supported formats: .csv (UTF-8), .xlsx, .xls · Source filename, upload date, units &amp; basis are recorded with every saved run.
            </div>
          </div>
        </div>
        <label
          htmlFor={inputId}
          className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border-strong/70 bg-raised/80 px-3.5 text-[12.5px] font-medium hover:border-accent-2 hover:text-accent-2 focus-within:outline focus-within:outline-1 focus-within:outline-accent-2"
        >
          <FileUp className="size-3.5" aria-hidden /> Browse Files
          <input
            id={inputId}
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="sr-only"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {/* Selected file metadata bar */}
      {selectedFile && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-sm border border-border bg-inset/60 px-3 py-2 text-[12px]">
          <span className="font-medium text-text-primary">{selectedFile.name}</span>
          <span className="num text-text-secondary">{formatBytes(selectedFile.size)}</span>
          {preview && <Badge tone="neutral">.{preview.format}</Badge>}
          <Badge tone={fileError || validateError ? "error" : validated ? "ok" : "cyan"}>{uploadStatus}</Badge>
          {preview && (preview.available_sheets?.length ?? 0) > 1 && (
            <div className="ml-auto w-48">
              <SelectField
                label="Sheet"
                value={preview.sheet_name ?? preview.available_sheets![0]!}
                onChange={(s) => void loadPreview(selectedFile.name, selectedFile.size, selectedFile.b64, s)}
                options={[
                  ...(preview.sheet_name?.includes(" + ") && !(preview.available_sheets ?? []).includes(preview.sheet_name)
                    ? [{ value: preview.sheet_name, label: `All matching sheets (${preview.sheet_name})` }]
                    : []),
                  ...(preview.available_sheets ?? []).map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>
          )}
        </div>
      )}

      {fileError && (
        <div role="alert" className="mt-3 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error">
          {fileError}
        </div>
      )}

      {/* Step 2: Raw Data Preview */}
      {preview && (
        <div className="mt-4 flex flex-col gap-4">
          <AccountingPanel accounting={(validated?.accounting ?? preview.accounting) as Record<string, unknown> | undefined} />
          <div className="text-[11px] text-text-secondary hidden" />
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="label text-accent-2">
                Step 2 · Data preview ({preview.preview_rows.length} of {preview.total_rows} rows)
              </span>
              <span className="text-[11px] text-text-secondary">Detected column names, data types and missing values</span>
            </div>
            <div className="max-h-[240px] overflow-auto rounded-md border border-border">
              <table className="w-full text-[12px]" aria-label="Uploaded file preview">
                <thead className="sticky top-0 bg-panel">
                  <tr className="border-b border-border text-left">
                    <th className="px-2.5 py-2 font-normal text-text-secondary">Line</th>
                    {preview.columns.map((c) => (
                      <th key={c.index} className="px-2.5 py-2 font-medium whitespace-nowrap">
                        <div>{c.name}</div>
                        <div className="mt-0.5 flex items-center gap-1">
                          <Badge tone={typeTone(c.detected_type)}>{c.detected_type}</Badge>
                          {c.missing_count > 0 && (
                            <span className="num text-[10px] text-warn">{c.missing_count} empty</span>
                          )}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.preview_rows.map((r) => (
                    <tr key={r.line} className="border-b border-border last:border-0">
                      <td className="num px-2.5 py-1.5 text-text-secondary">{r.line}</td>
                      {r.cells.map((cell, j) => (
                        <td key={j} className="max-w-[180px] truncate px-2.5 py-1.5 text-text-primary" title={cell}>
                          {cell || <span className="text-text-secondary/50">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Step 3: Smart Auto-Mapping & Manual Confirmation (when uncertain or missing) */}
          <div className="rounded-md border border-border bg-inset/30 p-3.5">
            <div className="label mb-2 text-accent-2">Step 3 · Column mapping &amp; analysis settings</div>
            <ColumnMappingSection
              preview={preview}
              mapping={mapping}
              onChangeMapping={(colName, targetField) => {
                setMapping((m) => ({ ...m, [colName]: targetField }));
                setValidated(null);
                setValidateError(null);
                submit.reset();
                submitBatches.reset();
              }}
            />

            <div className="mt-4 grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-5">
              <SelectField
                label="Analysis scope"
                value={analysisMode}
                onChange={(v) => {
                  setAnalysisMode(v as AnalysisMode);
                  setValidated(null);
                }}
                options={[
                  { value: "auto", label: "Auto (validate provided fields)" },
                  { value: "proximate_only", label: "Proximate only (M1 / M2)" },
                  { value: "proximate_and_ultimate", label: "Proximate + Ultimate (M1–M4)" },
                ]}
              />
              <SelectField
                label="Default proximate basis"
                value={defaultProxBasis}
                onChange={(v) => {
                  setDefaultProxBasis(v as ProxBasis);
                  setValidated(null);
                }}
                options={[
                  { value: "", label: "Require basis column" },
                  { value: "db", label: "Dry basis (db)" },
                  { value: "ar", label: "As-received (ar)" },
                ]}
              />
              <SelectField
                label="Default ultimate basis"
                value={defaultUltBasis}
                onChange={(v) => {
                  setDefaultUltBasis(v as UltBasis);
                  setValidated(null);
                }}
                options={[
                  { value: "", label: "Require basis column" },
                  { value: "db", label: "Dry basis (db)" },
                  { value: "daf", label: "Dry ash-free (daf)" },
                ]}
              />
              <SelectField
                label="Composition unit"
                value={compositionUnit}
                onChange={(v) => {
                  setCompositionUnit(v);
                  setValidated(null);
                }}
                options={[
                  { value: "wt%", label: "wt% (mass percent)" },
                  { value: "fraction", label: "Mass fraction (unsupported — rejected)" },
                ]}
              />
              <SelectField
                label="HHV unit"
                value={hhvUnit}
                onChange={(v) => {
                  setHhvUnit(v);
                  setValidated(null);
                }}
                options={[
                  { value: "MJ/kg", label: "MJ/kg" },
                  { value: "kJ/kg", label: "kJ/kg (converted to MJ/kg)" },
                  { value: "BTU/lb", label: "BTU/lb (unsupported — rejected)" },
                ]}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-text-secondary">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => {
                    setSkipDuplicates(e.target.checked);
                    setValidated(null);
                  }}
                  className="accent-[var(--color-accent)]"
                />
                Detect and skip exact duplicate rows within uploaded file
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  icon={<ShieldCheck className="size-3.5" />}
                  loading={validating}
                  onClick={() => void runValidation()}
                >
                  {validating ? "Validating…" : "Validate dataset"}
                </Button>
                {validated && (
                  <Button
                    variant="primary"
                    icon={<Upload className="size-3.5" />}
                    loading={anySubmitPending}
                    disabled={totalAcceptedCount === 0 || anySubmitPending || anySubmitSuccess}
                    onClick={() => (useMultiBatchSubmit ? submitBatches.mutate() : submit.mutate(acceptedSamples))}
                  >
                    Import {totalAcceptedCount} validated run{totalAcceptedCount === 1 ? "" : "s"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {validateError && (
        <div role="alert" className="mt-3 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error">
          {validateError}
        </div>
      )}

      {(submit.isError || submitBatches.isError) && (
        <div role="alert" className="mt-3 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error">
          Import failed: {rejection(submit.error ?? submitBatches.error)}
        </div>
      )}

      {/* Step 5–7: Import progress & simulation launch links */}
      {submit.data && (
        <JobStatus
          initial={submit.data}
          rejected={notImported}
          importedNames={acceptedSamples.map((s) => s.name)}
        />
      )}
      {submitBatches.data && (
        <MultiBatchStatus
          batchOut={submitBatches.data}
          importedNames={acceptedSamples.map((s) => s.name)}
        />
      )}

      {/* Step 4: Validation results table */}
      {validated && (
        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="label text-accent-2">Step 4 · Validation &amp; batch accounting</span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Total input: {validated.total_rows_processed ?? validated.rows.length}</Badge>
              <Badge tone="cyan">
                Processed: {validated.total_rows_processed ?? validated.rows.length} ({validated.batches_processed ?? 1} batch{(validated.batches_processed ?? 1) === 1 ? "" : "es"} × {validated.batch_size ?? 500})
              </Badge>
              <Badge tone="ok">{validated.accepted_count} accepted</Badge>
              {validated.rejected_count > 0 && <Badge tone="error">{validated.rejected_count} rejected</Badge>}
              {validated.invalid_count > 0 && <Badge tone="error">{validated.invalid_count} invalid</Badge>}
              {(validated.duplicate_count ?? 0) > 0 && <Badge tone="warn">{validated.duplicate_count} duplicate</Badge>}
              <Badge tone={(validated.failed_batches ?? 0) > 0 ? "error" : "ok"}>
                {validated.failed_batches ?? 0} failed batches
              </Badge>
            </div>
          </div>
          {validated.provenance_summary && (
            <p className="mb-2 text-[11.5px] text-text-secondary">{validated.provenance_summary}</p>
          )}
          <div className="max-h-[360px] overflow-auto rounded-md border border-border">
            <table className="w-full text-[12.5px]" aria-label="Rows to import">
              <thead className="sticky top-0 bg-panel">
                <tr className="label border-b border-border text-left">
                  <th className="px-3 py-2 font-medium">Line</th>
                  <th className="px-3 py-2 font-medium">Sample name</th>
                  <th className="px-3 py-2 font-medium">Heating value</th>
                  <th className="px-3 py-2 font-medium">Validation check</th>
                </tr>
              </thead>
              <tbody>
                {validated.rows.map((r) => (
                  <tr key={`${r.sheet_name ?? ""}-${r.line}`} className="border-b border-border last:border-0">
                    <td className="num px-3 py-1.5 text-text-secondary">
                      {r.sheet_name ? `${r.sheet_name} · ` : ""}
                      {r.line}
                    </td>
                    <td className="max-w-[240px] truncate px-3 py-1.5" title={r.name}>
                      {r.name}
                    </td>
                    <td className="px-3 py-1.5 text-text-secondary">{r.hhv_label}</td>
                    <td className="px-3 py-1.5">
                      <span className="flex items-start gap-2">
                        {r.status === "accepted" ? (
                          <Badge tone="ok">Accepted</Badge>
                        ) : r.status === "duplicate" ? (
                          <Badge tone="warn">Duplicate</Badge>
                        ) : r.status === "invalid" ? (
                          <Badge tone="error">Invalid</Badge>
                        ) : (
                          <Badge tone="error">Rejected</Badge>
                        )}
                        <span
                          className={`text-[12px] ${r.status === "invalid" || r.status === "rejected"
                            ? "text-error"
                            : r.status === "duplicate"
                              ? "text-warn"
                              : "text-text-secondary"
                            }`}
                        >
                          {r.detail}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <details className="mt-3 text-[12px] text-text-secondary">
        <summary className="cursor-pointer hover:text-text-primary">Template column reference</summary>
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
    </Panel>
  );
}
