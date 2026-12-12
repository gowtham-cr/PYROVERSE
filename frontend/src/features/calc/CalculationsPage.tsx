import { useMutation, useQuery } from "@tanstack/react-query";
import { Calculator, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api, type FieldErrors } from "../../api/client";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { shortId } from "../history/RunTable";
import { AuditResults } from "./AuditResults";
import { AUDITABLE_KINDS, buildOperation, EMPTY_OPERATION, KIND_LABEL, type Operation, type OperationForm } from "./calcModel";
import { OperationResults } from "./OperationResults";

type Mode = "audit" | "operation";

function useAuditableRuns() {
  return useQuery({
    queryKey: ["runs", "auditable"],
    queryFn: async () => (await api.allRuns()).filter((r) => (AUDITABLE_KINDS as readonly string[]).includes(r.kind)),
    retry: false,
  });
}

function runOptions(runs: { id: string; name: string; kind: string }[] | undefined, pending: boolean) {
  return [
    { value: "", label: pending ? "Loading…" : "Select a saved run" },
    ...(runs ?? []).map((r) => ({ value: r.id, label: `${r.name} · ${KIND_LABEL[r.kind] ?? r.kind} · ${shortId(r.id)}` })),
  ];
}

function AuditControls({
  onAudit,
  pending,
  error,
  done,
  initialRunId = "",
}: {
  onAudit: (id: string) => void;
  pending: boolean;
  error: Error | null;
  done: boolean;
  initialRunId?: string;
}) {
  const runs = useAuditableRuns();
  const [runId, setRunId] = useState(initialRunId);
  return (
    <div className="flex flex-col gap-3">
      <SelectField label="Saved run (pyrolysis, gasification or flowsheet)" value={runId} onChange={setRunId} options={runOptions(runs.data, runs.isPending)} />
      {runs.data && runs.data.length === 0 && <p className="text-[12px] text-text-secondary">No pyrolysis, gasification or flowsheet run saved yet.</p>}
      <Button variant="primary" icon={<Calculator className="size-3.5" />} loading={pending} disabled={!runId} onClick={() => onAudit(runId)}>
        {pending ? "Calculating…" : "Audit balances"}
      </Button>
      <p aria-live="polite" className="text-[12px]">
        {!runId ? (
          <span className="text-text-secondary">Select a saved run.</span>
        ) : error ? (
          <span className="text-error">{error instanceof ApiError ? (Object.values(error.fieldErrors)[0] ?? error.message) : error.message}</span>
        ) : done ? (
          <span className="text-accent">Calculated by backend</span>
        ) : (
          <span className="text-text-secondary">Ready to audit.</span>
        )}
      </p>
    </div>
  );
}

function OperationControls({
  form,
  setForm,
  errors,
  onRun,
  pending,
  status,
}: {
  form: OperationForm;
  setForm: (f: (x: OperationForm) => OperationForm) => void;
  errors: FieldErrors;
  onRun: () => void;
  pending: boolean;
  status: ReactNode;
}) {
  const runs = useAuditableRuns();
  const [runId, setRunId] = useState("");
  const [streamId, setStreamId] = useState("");
  const streams = useQuery({ queryKey: ["calc-audit", runId], queryFn: () => api.auditRun(runId), enabled: !!runId, retry: false });
  const operable = (streams.data?.streams ?? []).filter((s) => s.operable);
  const run = runs.data?.find((r) => r.id === runId);
  const add = () => {
    const s = operable.find((x) => x.id === streamId);
    if (!s || !run) return;
    setForm((f) =>
      f.sources.some((x) => x.run_id === runId && x.stream_id === s.id)
        ? f
        : { ...f, sources: [...f.sources, { run_id: runId, stream_id: s.id, label: `${s.id} ${s.name} · ${run.name}` }] },
    );
    setStreamId("");
  };
  const e = (k: string) => errors[k] ?? null;
  return (
    <div className="flex flex-col gap-3">
      <Segmented<Operation>
        label="Operation"
        value={form.operation}
        onChange={(v) => setForm((f) => ({ ...f, operation: v }))}
        options={[
          { value: "mix", label: "Mix gas streams" },
          { value: "heat", label: "Heat or cool one stream" },
        ]}
      />
      <SelectField label="Run" value={runId} onChange={(v) => {
          setRunId(v);
          setStreamId("");
        }} options={runOptions(runs.data, runs.isPending)} />
      <SelectField
        label="Gas stream"
        value={streamId}
        onChange={setStreamId}
        options={[
          { value: "", label: !runId ? "Select a run first" : streams.isPending ? "Loading…" : operable.length ? "Select a gas stream" : "No gas stream can enter an operation" },
          ...operable.map((s) => ({ value: s.id, label: `${s.id} ${s.name} · ${s.temperature_c.toFixed(1)} °C` })),
        ]}
      />
      {runId && streams.data && operable.length < streams.data.streams.length && (
        <p className="text-[11.5px] text-text-secondary">
          Not offered: {streams.data.streams.filter((s) => !s.operable).map((s) => s.id).join(", ")} (solids, tar or liquid water have no temperature-dependent enthalpy in the engine).
        </p>
      )}
      <Button variant="ghost" icon={<Plus className="size-3.5" />} disabled={!streamId} onClick={add}>
        Add stream
      </Button>
      <div className="flex flex-col gap-1" aria-label="Selected streams">
        <span className="label">Selected streams</span>
        {form.sources.length === 0 ? (
          <span className="text-[12px] text-text-secondary">None yet.</span>
        ) : (
          form.sources.map((s, i) => (
            <div key={`${s.run_id}/${s.stream_id}`} className="flex items-center gap-2 rounded-md border border-border bg-inset/80 px-2 py-1 text-[12px]">
              <span className="min-w-0 flex-1 truncate" title={s.label}>
                {s.label}
              </span>
              <button type="button" aria-label={`Remove ${s.stream_id}`} className="text-text-secondary hover:text-error" onClick={() => setForm((f) => ({ ...f, sources: f.sources.filter((_, j) => j !== i) }))}>
                <X className="size-3.5" />
              </button>
            </div>
          ))
        )}
        {e("sources") && <span className="text-[11.5px] text-error">{e("sources")}</span>}
      </div>
      <NumberField
        label={form.operation === "mix" ? "Outlet temperature (empty = adiabatic)" : "Outlet temperature"}
        unit="°C"
        value={form.outlet_temperature_c}
        placeholder={form.operation === "mix" ? "adiabatic" : "required"}
        onChange={(v) => setForm((f) => ({ ...f, outlet_temperature_c: v }))}
        error={e("outlet_temperature_c") ?? e("temperature_c")}
      />
      <NumberField
        label="Outlet pressure (empty = lowest inlet)"
        unit="kPa"
        value={form.outlet_pressure_kpa}
        placeholder="lowest inlet"
        onChange={(v) => setForm((f) => ({ ...f, outlet_pressure_kpa: v }))}
        error={e("outlet_pressure_kpa")}
      />
      <Button variant="primary" icon={<Calculator className="size-3.5" />} loading={pending} onClick={onRun}>
        {pending ? "Calculating…" : "Calculate"}
      </Button>
      <p aria-live="polite" className="text-[12px]">
        {status}
      </p>
    </div>
  );
}

export function CalculationsPage() {
  const [mode, setMode] = useState<Mode>("audit");
  const audit = useMutation({ mutationFn: api.auditRun });
  const anomaly = useQuery({
    queryKey: ["calc-anomaly", audit.data?.run_id],
    queryFn: () => api.checkAnomalies(audit.data!.run_id),
    enabled: !!audit.data?.run_id,
    retry: false,
  });
  // Opened from a saved run (?run=<id>): audit it straight away. The audit only reads the run.
  const [params] = useSearchParams();
  const linked = params.get("run") ?? "";
  const autoAudited = useRef("");
  useEffect(() => {
    if (linked && autoAudited.current !== linked) {
      autoAudited.current = linked;
      setMode("audit");
      audit.mutate(linked);
    }
  }, [linked, audit]);
  const op = useMutation({ mutationFn: api.operate });
  const [form, setFormState] = useState<OperationForm>(EMPTY_OPERATION);
  const [tried, setTried] = useState(false);
  const built = useMemo(() => buildOperation(form), [form]);
  const setForm = (f: (x: OperationForm) => OperationForm) => setFormState(f);
  const serverErrors: FieldErrors = op.error instanceof ApiError ? op.error.fieldErrors : {};
  const errors: FieldErrors = { ...serverErrors, ...(tried && !built.ok ? built.errors : {}) };
  const stale = !!op.data && (!built.ok || JSON.stringify(built.request) !== JSON.stringify(op.variables));
  const runOp = () => {
    setTried(true);
    if (built.ok) op.mutate(built.request);
  };
  const opStatus =
    tried && !built.ok ? (
      <span className="text-error">{Object.values(built.errors)[0]}</span>
    ) : op.isError ? (
      <span className="text-error">{Object.values(serverErrors)[0] ?? op.error.message}</span>
    ) : stale ? (
      <span className="text-text-secondary">Inputs changed: calculate again.</span>
    ) : op.data ? (
      <span className="text-accent">Calculated by backend</span>
    ) : (
      <span className="text-text-secondary">Add gas streams of saved runs and calculate.</span>
    );

  return (
    <div>
      <PageHeader
        code="ENG-05 · M5"
        title="Engineering calculations"
        description="Mass, element (C, H, O, N, S, ash) and energy balances of saved runs, recomputed stream by stream from the actual outputs of M1–M4, with unit and overall closure checks; mixing, heating and cooling of gas streams. Missing properties are listed, never estimated."
        status={<ModuleStatusBadge status="live" milestone="M5" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <Panel code="ENG-IN" title="Calculation">
          <div className="flex flex-col gap-4">
            <Segmented<Mode>
              label="Calculation"
              value={mode}
              onChange={setMode}
              options={[
                { value: "audit", label: "Balance audit of a saved run" },
                { value: "operation", label: "Stream mixing and enthalpy" },
              ]}
            />
            {mode === "audit" ? (
              <AuditControls key={linked} initialRunId={linked} onAudit={(id) => audit.mutate(id)} pending={audit.isPending} error={audit.error} done={audit.isSuccess} />
            ) : (
              <OperationControls form={form} setForm={setForm} errors={errors} onRun={runOp} pending={op.isPending} status={opStatus} />
            )}
          </div>
        </Panel>
        <Panel code="ENG-MD" title="Method">
          <ul className="flex flex-col gap-2 text-[12px] text-text-secondary">
            <li>Streams are rebuilt from the saved run's inputs and checked against its stored outputs.</li>
            <li>Elements and energy are recomputed from each component's own data: M1 analysis and HHV, M2 product data, M4 species (NASA Glenn), route C char data.</li>
            <li>Energy: chemical (HHV) + sensible and latent, relative to combustion products at 25 °C.</li>
            <li>Unknown product compositions are not estimated: their element flows are derived by difference and labelled.</li>
            <li>Operations: ideal gas, 25–1200 °C, no condensation (water dew point from IAPWS SR1-86).</li>
            <li>Tolerances: mass and elements 10⁻⁸, energy 10⁻⁶ (relative).</li>
          </ul>
        </Panel>
      </div>
      <div className="mt-5">
        {mode === "audit" ? (
          audit.data ? (
            <div className="flex flex-col gap-5">
              <AuditResults a={audit.data} />
              {anomaly.data && (
                <Panel
                  code="ENG-ANM"
                  title="Physics-based anomaly diagnostics"
                  actions={
                    <Badge tone={anomaly.data.status === "normal" ? "ok" : anomaly.data.status === "warning" ? "warn" : "error"}>
                      {anomaly.data.status === "normal" ? "No anomalies" : anomaly.data.status}
                    </Badge>
                  }
                >
                  <p className="mb-3 text-[12px] text-text-secondary">
                    {anomaly.data.note} Evaluated {anomaly.data.checks_evaluated} deterministic check(s).
                  </p>
                  {anomaly.data.findings.length === 0 ? (
                    <p className="text-[12.5px] text-ok">All physical conservation, thermodynamic and validity checks passed.</p>
                  ) : (
                    <ul className="flex flex-col gap-2 text-[12px]">
                      {anomaly.data.findings.map((f, idx) => (
                        <li key={`${f.code}-${idx}`} className="flex flex-wrap items-start gap-2 rounded-md border border-border bg-inset/60 px-3 py-2">
                          <Badge tone={f.severity === "anomaly" ? "error" : f.severity === "warning" ? "warn" : "cyan"}>{f.severity}</Badge>
                          <span className="num text-text-secondary">{f.code}</span>
                          <span className="flex-1 text-text-primary">{f.message}</span>
                          {f.threshold && <span className="num text-[11px] text-text-secondary">limit: {f.threshold}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              )}
            </div>
          ) : (
            <Panel code="ENG-R" title="Results">
              <EmptyState title="No audit yet">Select a saved pyrolysis, gasification or flowsheet run and audit its balances.</EmptyState>
            </Panel>
          )
        ) : op.data ? (
          <div className={`transition-opacity ${stale ? "opacity-45" : ""}`}>
            <OperationResults r={op.data} />
          </div>
        ) : (
          <Panel code="ENG-R" title="Results">
            <EmptyState title="No operation yet">Add gas streams from saved runs, choose mixing or heating/cooling and calculate.</EmptyState>
          </Panel>
        )}
      </div>
    </div>
  );
}
