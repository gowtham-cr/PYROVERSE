import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  ApiError,
  api,
  type BiomassImportAutoOut,
  type ModuleStatusOut,
  type WorkflowConfigIn,
} from "../../api/client";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge, Dot, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, SelectField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { ColumnMappingSection } from "../biomass/ColumnMappingSection";
import { formatTime, shortId } from "../history/RunTable";
import { WorkflowResults } from "./WorkflowResults";

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function moduleTone(status: ModuleStatusOut["status"]): Tone {
  switch (status) {
    case "completed":
      return "ok";
    case "running":
      return "cyan";
    case "warning":
      return "warn";
    case "blocked":
    case "failed":
      return "error";
    default:
      return "neutral";
  }
}

const DEFAULT_CFG: WorkflowConfigIn = {
  allow_hhv_estimation: true,
  skip_duplicates: true,
  feed_rate_kg_h: 100,
  pyrolysis_t0_c: 25,
  pyrolysis_tf_c: 375,
  pyrolysis_heating_rate_k_min: 10,
  pyrolysis_hold_min: 30,
  gasification_agent: "air",
  gasification_temperature_c: 850,
  gasification_equivalence_ratio: 0.28,
  gasification_steam_to_biomass: 0.5,
  gasification_pressure_kpa: 101.325,
  run_optimization: true,
  optimization_agent: "air",
  optimization_pop_size: 12,
  optimization_n_gen: 3,
  max_simulation_feedstocks: 25,
  max_optimization_feedstocks: 1,
};

const isActive = (wf: { status: string }) => wf.status === "queued" || wf.status === "running";

export function WorkflowPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const activeId = params.get("id") ?? "";
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [fileState, setFileState] = useState<{ filename: string; contentBase64: string; sheetName?: string } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<BiomassImportAutoOut | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mappingDirty, setMappingDirty] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cfg, setCfg] = useState<WorkflowConfigIn>(DEFAULT_CFG);

  const workflowsList = useQuery({
    queryKey: ["workflows"],
    queryFn: api.workflows,
    retry: false,
    refetchInterval: (q) => (q.state.data?.some(isActive) ? 2500 : false),
  });

  const activeWorkflow = useQuery({
    queryKey: ["workflow", activeId],
    queryFn: () => api.workflow(activeId),
    enabled: !!activeId,
    retry: false,
    refetchInterval: (q) => (q.state.data && isActive(q.state.data) ? 1500 : false),
  });

  // A workflow saves its runs in the background: when the last active one ends, every list that
  // shows workflows or runs is out of date.
  const anyActive = !!workflowsList.data?.some(isActive) || (!!activeWorkflow.data && isActive(activeWorkflow.data));
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !anyActive) {
      for (const key of ["workflows", "runs", "runsFull", "overview", "jobs"]) void qc.invalidateQueries({ queryKey: [key] });
    }
    wasActive.current = anyActive;
  }, [anyActive, qc]);

  const analyzeMut = useMutation({
    mutationFn: api.autoAnalyzeBiomassImport,
    onSuccess: (data, vars) => {
      setAnalysis(data);
      setUploadError(null);
      setMappingDirty(false);
      if (vars.column_mapping) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(vars.column_mapping)) {
          if (v) clean[k] = v;
        }
        setMapping(clean);
      } else {
        const nextMap: Record<string, string> = {};
        for (const c of data.preview.columns) {
          if (c.suggested_field) nextMap[c.name] = c.suggested_field;
        }
        setMapping(nextMap);
      }
    },
    onError: (err) => {
      setAnalysis(null);
      setUploadError(err instanceof ApiError ? err.message : String(err));
    },
  });

  const startMut = useMutation({
    mutationFn: api.createWorkflow,
    onSuccess: (wf) => {
      setParams({ id: wf.id });
      void qc.invalidateQueries({ queryKey: ["workflows"] });
      void qc.invalidateQueries({ queryKey: ["runs"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const retryMut = useMutation({
    mutationFn: ({ id }: { id: string }) => api.retryWorkflow(id, { config: cfg }),
    onSuccess: (wf) => {
      void qc.invalidateQueries({ queryKey: ["workflow", wf.id] });
      void qc.invalidateQueries({ queryKey: ["workflows"] });
    },
  });

  const handleFile = async (file: File) => {
    setUploadError(null);
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) {
      setUploadError("Supported file formats are Excel (.xlsx, .xls) and CSV (.csv).");
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const contentBase64 = bytesToBase64(buf);
    setFileState({ filename: file.name, contentBase64 });
    analyzeMut.mutate({
      filename: file.name,
      content_base64: contentBase64,
      allow_hhv_estimation: cfg.allow_hhv_estimation ?? true,
      skip_duplicates: cfg.skip_duplicates ?? true,
    });
  };

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void handleFile(f);
    e.target.value = "";
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void handleFile(f);
  };

  const onSheetChange = (sheet: string) => {
    if (!fileState) return;
    const next = { ...fileState, sheetName: sheet };
    setFileState(next);
    analyzeMut.mutate({
      filename: next.filename,
      content_base64: next.contentBase64,
      sheet_name: sheet,
      allow_hhv_estimation: cfg.allow_hhv_estimation ?? true,
      skip_duplicates: cfg.skip_duplicates ?? true,
    });
  };

  const applyManualMapping = () => {
    if (!fileState || !analysis) return;
    const cleanMap: Record<string, string | null> = {};
    for (const c of analysis.preview.columns) {
      cleanMap[c.name] = mapping[c.name] || null;
    }
    analyzeMut.mutate({
      filename: fileState.filename,
      content_base64: fileState.contentBase64,
      sheet_name: fileState.sheetName ?? analysis.preview.sheet_name ?? undefined,
      column_mapping: cleanMap,
      allow_hhv_estimation: cfg.allow_hhv_estimation ?? true,
      skip_duplicates: cfg.skip_duplicates ?? true,
    });
  };

  const isTimeseries = analysis?.dataset_kind === "syngas_timeseries" && !analysis.parsed;

  const launchWorkflow = () => {
    if (!fileState || !analysis) return;
    const cleanMap: Record<string, string | null> = {};
    for (const c of analysis.preview.columns) {
      cleanMap[c.name] = mapping[c.name] || null;
    }
    startMut.mutate({
      filename: fileState.filename,
      content_base64: fileState.contentBase64,
      sheet_name: fileState.sheetName ?? analysis.preview.sheet_name ?? undefined,
      // A measured time series has no feedstock columns to map: the backend registers and checks it as read.
      column_mapping: isTimeseries ? undefined : cleanMap,
      config: cfg,
    });
  };

  const wf = activeWorkflow.data;
  const isRunning = !!wf && isActive(wf);
  const pct = Math.round((wf?.progress ?? 0) * 100);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        code="WFL-00 · M0–M8"
        title="Automated end-to-end simulation workflow"
        description="Upload an Excel (.xlsx/.xls) or CSV biomass dataset once. PYROVERSE automatically detects columns, normalizes units, validates composition, executes every applicable M0–M8 module, and builds a traceable unified engineering report."
        status={<ModuleStatusBadge status="live" milestone="M0–M8" />}
        actions={
          <a
            href="/api/v1/biomass/import/template.xlsx"
            download="pyroverse-biomass-import-template.xlsx"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-3 text-[12px] font-medium hover:border-accent-2 hover:text-accent-2"
          >
            <FileSpreadsheet className="size-3.5" /> Excel template
          </a>
        }
      />

      {/* Upload & Auto-Validation Panel + Saved Workflows Selector */}
      <div className="grid items-start gap-5 xl:grid-cols-[1.5fr_340px]">
        <Panel code="WFL-UP" title="1. Upload dataset & automatic validation">
          <div
            role="region"
            aria-label="Dataset upload dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center justify-center gap-2 rounded-md border border-dashed px-6 py-7 text-center transition-colors ${
              dragging ? "border-accent-2 bg-accent/10" : "border-border-strong/70 bg-inset/60 hover:border-accent/60"
            }`}
          >
            <Upload className="size-6 text-accent" />
            <p className="text-[13px] font-medium text-text-primary">
              Drag and drop your biomass Excel (.xlsx, .xls) or CSV file here
            </p>
            <p className="text-[11.5px] text-text-secondary">
              Automatic column mapping, unit conversion (kJ/kg, μm, g/cm³, mass fraction), moisture basis identification &amp; physics checks.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={onFileInput}
              className="hidden"
              aria-label="Upload biomass dataset file"
            />
            <Button size="sm" variant="secondary" loading={analyzeMut.isPending} onClick={() => fileInputRef.current?.click()}>
              {analyzeMut.isPending ? "Analyzing dataset…" : "Choose Excel / CSV file"}
            </Button>
          </div>

          {uploadError && (
            <p role="alert" className="mt-3 rounded-md border border-error/50 bg-error/10 px-3 py-2 text-[12px] text-error">
              {uploadError}
            </p>
          )}

          {analysis && (
            <div className="mt-4 flex flex-col gap-3 rounded-md border border-border bg-inset/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className={`size-4 ${analysis.parsed ? "text-ok" : "text-warn"}`} />
                  <span className="font-medium text-text-primary">{analysis.preview.filename}</span>
                  <Badge tone="cyan">{analysis.preview.format}</Badge>
                  {analysis.parsed ? (
                    <>
                      <Badge tone="ok">
                        {analysis.parsed.accepted_count}/{analysis.preview.total_rows} valid
                      </Badge>
                      {(analysis.parsed.critical_count ?? 0) > 0 && (
                        <Badge tone="error">{analysis.parsed.critical_count} critical</Badge>
                      )}
                      {(analysis.parsed.warning_count ?? 0) > 0 && (
                        <Badge tone="warn">{analysis.parsed.warning_count} warnings</Badge>
                      )}
                      {(analysis.parsed.duplicate_count ?? 0) > 0 && (
                        <Badge tone="warn">{analysis.parsed.duplicate_count} duplicates</Badge>
                      )}
                    </>
                  ) : (
                    <Badge tone="warn">Column mapping needed</Badge>
                  )}
                </div>

                {(analysis.preview.available_sheets ?? []).length > 1 && (
                  <div className="w-56">
                    <SelectField
                      label="Excel sheet"
                      value={analysis.preview.sheet_name ?? (analysis.preview.available_sheets ?? [])[0] ?? ""}
                      onChange={onSheetChange}
                      options={[
                        // Sheets combined by the reader (same header, or a headerless continuation) are one choice.
                        ...(analysis.preview.sheet_name?.includes(" + ") &&
                        !(analysis.preview.available_sheets ?? []).includes(analysis.preview.sheet_name)
                          ? [{ value: analysis.preview.sheet_name, label: `All matching sheets (${analysis.preview.sheet_name})` }]
                          : []),
                        ...(analysis.preview.available_sheets ?? []).map((s) => ({ value: s, label: s })),
                      ]}
                    />
                  </div>
                )}
              </div>

              {isTimeseries && (
                <div
                  data-testid="timeseries-detected"
                  className="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-[12px] text-text-secondary"
                >
                  <p className="font-medium text-text-primary">
                    Measured time series detected ({analysis.preview.total_rows.toLocaleString()} rows)
                  </p>
                  <p className="mt-1">
                    The columns are time, gas species, flows and temperatures, not feedstock analyses. The workflow
                    registers the file, accounts for every row and checks the measurements as read (M0, M5). M1–M4 and
                    M6–M8 need a feedstock analysis and are reported as blocked, with what each one needs.
                  </p>
                </div>
              )}

              <ColumnMappingSection
                preview={analysis.preview}
                mapping={mapping}
                onChangeMapping={(colName, targetField) => {
                  setMapping((m) => ({ ...m, [colName]: targetField }));
                  setMappingDirty(true);
                }}
              />

              {(analysis.needs_manual_mapping || mappingDirty || !analysis.parsed) && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={analyzeMut.isPending}
                    onClick={applyManualMapping}
                  >
                    {analyzeMut.isPending ? "Re-validating…" : "Apply column mapping & validate"}
                  </Button>
                </div>
              )}

              {analysis.parsed && (
                <>
                  <div className="text-[11.5px] text-text-secondary">
                    <span className="text-text-primary">Detected properties:</span>{" "}
                    {(analysis.parsed.detected_properties ?? []).join(", ") || "None"}
                    {(analysis.parsed.missing_optional_properties ?? []).length > 0 && (
                      <span>
                        {" "}
                        · Missing optional: {(analysis.parsed.missing_optional_properties ?? []).slice(0, 6).join(", ")}
                      </span>
                    )}
                  </div>

                  {(analysis.parsed.file_issues ?? []).length > 0 && (
                    <ul className="flex flex-col gap-1 text-[11.5px]">
                      {(analysis.parsed.file_issues ?? []).map((iss, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Badge tone={iss.severity === "critical" ? "error" : iss.severity === "warning" ? "warn" : "cyan"}>
                            {iss.severity}
                          </Badge>
                          <span className="text-text-secondary">{iss.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}

              {/* Optional operating settings toggle */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11.5px] text-accent-2 hover:underline"
                >
                  <SlidersHorizontal className="size-3.5" />
                  {showAdvanced ? "Hide operating & optimization settings" : "Customize operating & optimization settings (optional)"}
                </button>
                {showAdvanced && (
                  <div className="mt-3 grid gap-3 rounded border border-border/80 bg-panel/70 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    <SelectField
                      label="Gasification agent (M4)"
                      value={cfg.gasification_agent ?? "air"}
                      onChange={(v) => setCfg((c) => ({ ...c, gasification_agent: v as WorkflowConfigIn["gasification_agent"] }))}
                      options={[
                        { value: "air", label: "Air" },
                        { value: "oxygen", label: "Oxygen" },
                        { value: "steam", label: "Steam" },
                        { value: "air_steam", label: "Air + steam" },
                      ]}
                    />
                    <NumberField
                      label="Gasifier temperature"
                      unit="°C"
                      value={String(cfg.gasification_temperature_c ?? 850)}
                      onChange={(v) => setCfg((c) => ({ ...c, gasification_temperature_c: Number(v) || 850 }))}
                      step={25}
                    />
                    <NumberField
                      label="Equivalence ratio (ER)"
                      value={String(cfg.gasification_equivalence_ratio ?? 0.28)}
                      onChange={(v) => setCfg((c) => ({ ...c, gasification_equivalence_ratio: Number(v) || 0.28 }))}
                      step={0.02}
                    />
                    <NumberField
                      label="Pyrolysis final T (M2)"
                      unit="°C"
                      value={String(cfg.pyrolysis_tf_c ?? 375)}
                      onChange={(v) => setCfg((c) => ({ ...c, pyrolysis_tf_c: Number(v) || 375 }))}
                      step={10}
                    />
                    <NumberField
                      label="Feed rate"
                      unit="kg/h"
                      value={String(cfg.feed_rate_kg_h ?? 100)}
                      onChange={(v) => setCfg((c) => ({ ...c, feed_rate_kg_h: Number(v) || 100 }))}
                      step={10}
                    />
                    <SelectField
                      label="Run M8 NSGA-II optimization"
                      value={cfg.run_optimization ? "yes" : "no"}
                      onChange={(v) => setCfg((c) => ({ ...c, run_optimization: v === "yes" }))}
                      options={[
                        { value: "yes", label: "Yes (G1 Pareto search)" },
                        { value: "no", label: "Skip optimization (faster)" },
                      ]}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  variant="primary"
                  icon={<Play className="size-3.5" />}
                  loading={startMut.isPending}
                  disabled={!fileState || (!analysis.parsed && !isTimeseries) || mappingDirty}
                  onClick={launchWorkflow}
                >
                  {startMut.isPending
                    ? "Starting workflow…"
                    : analysis.parsed
                      ? `Run automated M0–M8 workflow (${analysis.parsed.accepted_count} valid feedstock${analysis.parsed.accepted_count === 1 ? "" : "s"})`
                      : isTimeseries
                        ? "Register and check the measured time series"
                        : "Map required columns above to continue"}
                </Button>
                {startMut.isError && (
                  <span className="text-[12px] text-error">
                    {startMut.error instanceof ApiError ? startMut.error.message : String(startMut.error)}
                  </span>
                )}
              </div>
            </div>
          )}
        </Panel>

        <Panel code="WFL-HIS" title="Saved workflow runs" bodyClassName="p-0">
          {workflowsList.isPending && <p className="p-4 text-[12px] text-text-secondary">Loading workflows…</p>}
          {workflowsList.data?.length === 0 && (
            <div className="p-4">
              <EmptyState title="No workflows yet">Upload a dataset on the left to execute your first M0–M8 pipeline.</EmptyState>
            </div>
          )}
          <ul className="max-h-[340px] overflow-y-auto">
            {(workflowsList.data ?? []).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setParams({ id: item.id })}
                  className={`flex w-full flex-col gap-0.5 border-b border-border px-4 py-2.5 text-left hover:bg-raised/40 ${
                    item.id === activeId ? "bg-raised shadow-[inset_2px_0_0_var(--color-accent)]" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[12.5px] font-medium text-text-primary">{item.name}</span>
                    <Badge tone={item.status === "completed" ? "ok" : item.status === "running" || item.status === "queued" ? "cyan" : item.status === "failed" ? "error" : "warn"}>
                      {item.status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  <span className="num text-[10.5px] text-text-secondary">
                    {shortId(item.id)} · {item.accepted_feedstocks}/{item.total_rows} feedstocks · {formatTime(item.created_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      {/* Active Workflow Progress, M0-M8 Module Status Matrix & Export Bar */}
      {wf && (
        <>
          <Panel
            code="WFL-ST"
            title={`2. Pipeline execution & module status — ${wf.name}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={api.workflowExportUrl(wf.id, "pdf")}
                  download
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-2.5 text-[11.5px] font-medium hover:border-accent-2 hover:text-accent-2"
                >
                  <Download className="size-3.5" /> Export PDF
                </a>
                <a
                  href={api.workflowExportUrl(wf.id, "xlsx")}
                  download
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-2.5 text-[11.5px] font-medium hover:border-accent-2 hover:text-accent-2"
                >
                  <Download className="size-3.5" /> Export Excel
                </a>
                <a
                  href={api.workflowExportUrl(wf.id, "csv")}
                  download
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-2.5 text-[11.5px] font-medium hover:border-accent-2 hover:text-accent-2"
                >
                  <Download className="size-3.5" /> Export CSV
                </a>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<RefreshCw className="size-3" />}
                  loading={retryMut.isPending}
                  disabled={isRunning || wf.accepted_feedstocks === 0}
                  onClick={() => retryMut.mutate({ id: wf.id })}
                >
                  Retry
                </Button>
              </div>
            }
          >
            <div className="mb-4">
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="flex items-center gap-2 text-text-primary">
                  <Dot tone={wf.status === "completed" ? "ok" : isRunning ? "cyan" : wf.status === "failed" ? "error" : "warn"} />
                  Stage: <strong className="font-medium">{wf.current_stage}</strong> · {wf.status.replace(/_/g, " ")}
                </span>
                <span className="num text-text-secondary">{pct}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Workflow pipeline progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                className="h-2 w-full overflow-hidden rounded-xs bg-inset"
              >
                <div
                  className={`h-full transition-[width] duration-300 ${wf.status === "failed" ? "bg-error" : "bg-accent"}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {(wf.module_statuses ?? []).map((m) => (
                <div key={m.module} className="rounded-md border border-border bg-inset/60 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-text-primary">{m.label}</span>
                    <Badge tone={moduleTone(m.status)}>{m.status.replace(/_/g, " ")}</Badge>
                  </div>
                  <p className="mt-1 text-[11.5px] text-text-secondary">{m.message}</p>
                  {m.elapsed_s !== null && m.elapsed_s !== undefined && (
                    <span className="num mt-1 block text-[10.5px] text-text-secondary">{m.elapsed_s.toFixed(2)} s</span>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          {/* Unified Results Dashboard */}
          <WorkflowResults wf={wf} />
        </>
      )}
    </div>
  );
}
