import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Play, Save, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  api,
  type CandidateOut,
  type FieldErrors,
  type JobOut,
  type OptimizeCatalogOut,
  type RunOut,
  type StudyCreateIn,
  type StudyOut,
  type StudySummaryOut,
} from "../../api/client";
import { Chart } from "../../charts/Chart";
import { SERIES_COLORS } from "../../charts/echarts";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField, TextField } from "../../components/ui/Fields";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { RunLinks } from "../history/RunLinks";
import { formatTime, shortId } from "../history/RunTable";

const ACTIVE_STATUSES = new Set(["queued", "running", "verifying"]);

const FLAG_HELP: Record<string, string> = {
  "at bound": "A decision variable sits within 0.1 % of a search bound; the bound, not the physics, limits the optimum.",
  "at constraint": "An active constraint is within 0.1 % of its physical scale from zero.",
  "locally dominated": "A ±1 % neighbour evaluation dominates this candidate; search had not fully converged there.",
  "failure-adjacent": "A solver or integrity failure occurred within the ±1 % neighbourhood.",
  "not checked": "Local neighbour check was skipped because the study time budget was reached.",
};

function statusTone(status: string): "accent" | "cyan" | "warn" | "error" | "neutral" {
  if (status === "completed") return "accent";
  if (status === "running" || status === "verifying" || status === "queued") return "cyan";
  if (status === "stopped" || status === "cancelled") return "warn";
  if (status === "failed") return "error";
  return "neutral";
}

function feedHhvInfo(run: RunOut | undefined): { ok: boolean; estimated: boolean; label: string } {
  if (!run) return { ok: false, estimated: false, label: "Select a saved biomass run" };
  const hv = (run.outputs as Record<string, unknown> | undefined)?.heating_value as
    | { hhv_db?: { value?: number; provenance?: string }; method?: string | null }
    | undefined;
  const val = hv?.hhv_db?.value;
  if (val === undefined || val === null) {
    return { ok: false, estimated: false, label: "No HHV recorded — save a run with measured or estimated HHV" };
  }
  const estimated = hv?.method === "channiwala_parikh_2002" || hv?.hhv_db?.provenance === "estimated_correlation";
  return {
    ok: true,
    estimated,
    label: estimated
      ? `HHV ${val.toFixed(2)} MJ/kg db · estimated feed HHV (Channiwala & Parikh correlation)`
      : `HHV ${val.toFixed(2)} MJ/kg db · measured`,
  };
}

function numVal(obj: Record<string, unknown> | null | undefined, key: string): number | undefined {
  const entry = obj?.[key] as { value?: unknown } | undefined;
  return typeof entry?.value === "number" ? entry.value : undefined;
}

function isEst(obj: Record<string, unknown> | null | undefined, key: string): boolean {
  const entry = obj?.[key] as { provenance?: unknown } | undefined;
  return entry?.provenance === "estimated_correlation";
}

function CorrTag({ show }: { show: boolean }) {
  return show ? (
    <Badge tone="warn" title="Depends on estimated feed HHV (Channiwala & Parikh correlation)">
      Corr
    </Badge>
  ) : null;
}

function optNum(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

interface FormState {
  name: string;
  feed_run_id: string;
  agent: "air" | "oxygen";
  t_lo: string;
  t_hi: string;
  er_lo: string;
  er_hi: string;
  min_xc: string;
  max_q: string;
  min_q: string;
  min_lhv: string;
  pop_size: string;
  n_gen: string;
  seed: string;
  repeats: string;
  grid_check_side: string;
}

const INITIAL_FORM: FormState = {
  name: "G1 gasification Pareto study",
  feed_run_id: "",
  agent: "air",
  t_lo: "600",
  t_hi: "1200",
  er_lo: "0.01",
  er_hi: "0.99",
  min_xc: "",
  max_q: "",
  min_q: "",
  min_lhv: "",
  pop_size: "40",
  n_gen: "50",
  seed: "42",
  repeats: "1",
  grid_check_side: "",
};

/**
 * Live job SSE subscription that re-subscribes after the existing jobs stream's
 * max_s timeout event (MSD docs/methodology/optimization.md §14.4).
 */
function useStudyJobStream(jobId: string | null | undefined, active: boolean): JobOut | null {
  const [job, setJob] = useState<JobOut | null>(null);
  const [reconnectKey, setReconnectKey] = useState(0);

  useEffect(() => {
    if (!jobId || !active || typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/v1/jobs/${encodeURIComponent(jobId)}/events?max_s=3600`);
    es.addEventListener("status", (e) => {
      try {
        const j = JSON.parse((e as MessageEvent<string>).data) as JobOut;
        setJob(j);
        if (j.status === "succeeded" || j.status === "failed") es.close();
      } catch {
        // Ignore malformed frame
      }
    });
    es.addEventListener("timeout", () => {
      es.close();
      setReconnectKey((k) => k + 1);
    });
    return () => es.close();
  }, [jobId, active, reconnectKey]);

  return active ? job : null;
}

function StudyDetail({
  study,
  candidates,
  failedVerification,
  liveJob,
  onCancel,
  cancelling,
  onSaveCandidate,
  savingId,
  saveError,
}: {
  study: StudyOut;
  candidates: CandidateOut[];
  failedVerification: CandidateOut[];
  liveJob: JobOut | null;
  onCancel: () => void;
  cancelling: boolean;
  onSaveCandidate: (cand: CandidateOut) => void;
  savingId: string | null;
  saveError: string | null;
}) {
  const active = ACTIVE_STATUSES.has(study.status);
  const estHhv = study.hhv_provenance === "estimated_correlation";
  const cfg = study.config as {
    agent?: string;
    labels?: string[];
    feed_run_name?: string;
    bounds?: { temperature_c?: [number, number]; equivalence_ratio?: [number, number] };
  };
  const labels = cfg.labels ?? [];
  const summary = study.summary as {
    front_size?: number;
    verified_count?: number;
    verification_failed_count?: number;
    flag_counts?: Record<string, number>;
    grid_check?: {
      status?: string;
      points_evaluated?: number;
      n_t?: number;
      n_er?: number;
      igd?: number | null;
      igd_plus?: number | null;
      resolution_r?: number | null;
      grid_dominates_nsga2?: number;
      note?: string;
    };
    elapsed_s?: number;
    mean_eval_s?: number;
    status_note?: string | null;
  } | null;

  const hv = study.hypervolume_history as {
    feasible?: boolean;
    margin?: number;
    reference_point_physical?: { cge?: number; q_plus?: number } | null;
    history?: { batch: number; hypervolume: number; front_size: number }[];
  } | null;

  const sortedFront = useMemo(
    () =>
      [...candidates].sort(
        (a, b) => (numVal(a.objectives, "q_plus") ?? 0) - (numVal(b.objectives, "q_plus") ?? 0),
      ),
    [candidates],
  );

  const paretoOption = useMemo(() => {
    if (!sortedFront.length) return null;
    const hhvTag = estHhv ? " [estimated feed HHV]" : "";
    return {
      tooltip: {
        trigger: "item",
        formatter: (p: { data: { value: [number, number]; t: number; er: number; lhv?: number; xc?: number } }) => {
          const d = p.data;
          return [
            `<b>T = ${d.t.toFixed(1)} °C, ER = ${d.er.toFixed(3)}</b>`,
            `CGE (LHV): ${d.value[1].toFixed(4)}${hhvTag}`,
            `Q⁺: ${d.value[0].toFixed(3)} MJ/kg dry${hhvTag}`,
            d.lhv !== undefined ? `Gas LHV: ${d.lhv.toFixed(2)} MJ/Nm³` : "",
            d.xc !== undefined ? `X_C: ${d.xc.toFixed(4)}` : "",
          ]
            .filter(Boolean)
            .join("<br/>");
        },
      },
      grid: { left: 62, right: 20, top: 24, bottom: 44 },
      xAxis: {
        type: "value",
        name: `External heat demand Q⁺ (MJ/kg dry fuel)${hhvTag}`,
        nameLocation: "middle",
        nameGap: 28,
      },
      yAxis: {
        type: "value",
        name: `Cold gas efficiency CGE (LHV)${hhvTag}`,
        scale: true,
      },
      series: [
        {
          name: "Verified Pareto front",
          type: "scatter",
          symbolSize: 8,
          itemStyle: { color: SERIES_COLORS[0] },
          data: sortedFront.map((c) => ({
            value: [numVal(c.objectives, "q_plus") ?? 0, numVal(c.objectives, "cge") ?? 0],
            t: Number(c.variables.temperature_c ?? 0),
            er: Number(c.variables.equivalence_ratio ?? 0),
            lhv: numVal(c.reported, "gas_lhv_mj_nm3"),
            xc: numVal(c.reported, "carbon_conversion"),
          })),
        },
      ],
    };
  }, [sortedFront, estHhv]);

  const hvOption = useMemo(() => {
    const hist = hv?.history ?? [];
    if (!hist.length) return null;
    return {
      tooltip: { trigger: "axis" },
      grid: { left: 56, right: 16, top: 20, bottom: 36 },
      xAxis: { type: "category", name: "Batch", nameLocation: "middle", nameGap: 24, data: hist.map((h) => String(h.batch)) },
      yAxis: { type: "value", name: "Normalized HV", scale: true },
      series: [
        {
          name: "2D Hypervolume",
          type: "line",
          smooth: false,
          symbolSize: 4,
          itemStyle: { color: SERIES_COLORS[1] },
          data: hist.map((h) => Number(h.hypervolume.toFixed(5))),
        },
      ],
    };
  }, [hv]);

  const progressPct = Math.round(((liveJob?.progress ?? (active ? 0 : 1)) * 100));

  return (
    <div className="flex flex-col gap-5">
      <Panel
        code={`OPT-${shortId(study.id)}`}
        title={study.name}
        actions={
          <div className="flex items-center gap-2">
            <Badge tone={statusTone(study.status)}>{study.status}</Badge>
            {active && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Square className="size-3" />}
                onClick={onCancel}
                loading={cancelling}
                disabled={study.cancel_requested}
              >
                {study.cancel_requested ? "Cancelling…" : "Cancel study"}
              </Button>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {labels.map((lbl) => (
            <Badge
              key={lbl}
              tone={
                lbl.includes("estimated feed HHV") || lbl.includes("oxygen") || lbl.includes("not experimentally")
                  ? "warn"
                  : "neutral"
              }
            >
              {lbl}
            </Badge>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Readout label="Evaluations" value={study.n_evaluations} sub={`${study.n_feasible} feasible`} tone="cyan" />
          <Readout
            label="Verified front"
            value={summary?.verified_count ?? "—"}
            sub={summary ? `of ${summary.front_size ?? 0} front pts` : active ? "pending verification" : "—"}
            tone="accent"
          />
          <Readout
            label="Refused / Failed"
            value={`${study.n_refused} / ${study.n_failed}`}
            sub={study.termination_reason ?? study.status}
          />
          <Readout
            label="Agent & Feed"
            value={cfg.agent === "oxygen" ? "Oxygen" : "Air"}
            sub={cfg.feed_run_name ?? shortId(study.feed_run_id)}
          />
        </div>

        {active && (
          <div className="mt-4 rounded-sm border border-border bg-inset/60 p-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-text-primary">{liveJob?.message || `Study ${study.status}…`}</span>
              <span className="num text-accent-2">{progressPct}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-raised">
              <div className="h-full bg-accent-2 transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] text-text-secondary">
              Runs in the background worker (single-worker queue). Progress re-subscribes automatically past 15 minutes.
            </p>
          </div>
        )}

        {study.error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-sm border border-error/40 bg-error/10 p-3 text-[12px] text-error">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              <strong>{String(study.error.type ?? "Error")}:</strong> {String(study.error.message ?? "")}
            </span>
          </div>
        )}

        {summary?.status_note && (
          <p className="mt-3 text-[12px] text-warn">{summary.status_note}</p>
        )}
      </Panel>

      {summary?.grid_check && (
        <Panel code="OPT-CHK" title="2D Grid verification check">
          <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
            <Badge tone={summary.grid_check.status === "checked" ? "accent" : "warn"}>
              {summary.grid_check.status === "search_incomplete"
                ? "Search incomplete (grid dominated NSGA-II)"
                : summary.grid_check.status ?? "unknown"}
            </Badge>
            <span className="num text-text-secondary">
              Grid: {summary.grid_check.n_t ?? 0} × {summary.grid_check.n_er ?? 0} ({summary.grid_check.points_evaluated ?? 0} pts)
            </span>
            {summary.grid_check.igd_plus !== null && summary.grid_check.igd_plus !== undefined && (
              <span className="num text-text-secondary" title="IGD+ (Ishibuchi et al. 2015): distance to grid front points the search does not reach; the criterion of MSD §16 Q7(b), amended 2026-12-08">
                IGD⁺: {summary.grid_check.igd_plus.toFixed(5)}
              </span>
            )}
            {summary.grid_check.igd !== null && summary.grid_check.igd !== undefined && (
              <span className="num text-text-secondary">
                IGD: {summary.grid_check.igd.toFixed(5)}
                {summary.grid_check.resolution_r !== null && summary.grid_check.resolution_r !== undefined
                  ? ` (grid r = ${summary.grid_check.resolution_r.toFixed(5)})`
                  : ""}
              </span>
            )}
            <span className="num text-text-secondary">
              Grid points dominating NSGA-II front: {summary.grid_check.grid_dominates_nsga2 ?? 0}
            </span>
            {summary.grid_check.note && <span className="text-text-secondary">{summary.grid_check.note}</span>}
          </div>
        </Panel>
      )}

      {(paretoOption || hvOption) && (
        <div className="grid gap-5 2xl:grid-cols-2">
          <Panel code="OPT-PF" title={`Pareto front (CGE vs Q⁺)${estHhv ? " · estimated feed HHV" : ""}`}>
            {paretoOption ? (
              <Chart option={paretoOption} height={300} label="G1 Verified Pareto front: Cold gas efficiency vs external heat demand Q+" />
            ) : (
              <EmptyState title="No verified Pareto points" />
            )}
          </Panel>
          <Panel code="OPT-HV" title="Hypervolume convergence (indicator only)">
            {hvOption ? (
              <>
                <Chart option={hvOption} height={270} label="Normalized 2D hypervolume history per batch" />
                <p className="mt-2 text-[11px] text-text-secondary">
                  Post-run 2D hypervolume against fixed archive reference (margin {Math.round((hv?.margin ?? 0.1) * 100)} %). Progress indicator only, not a global optimality proof.
                </p>
              </>
            ) : (
              <EmptyState title="No hypervolume history">Recorded after search completes with feasible candidates.</EmptyState>
            )}
          </Panel>
        </div>
      )}

      <Panel code="OPT-TBL" title={`Verified Pareto candidates (${sortedFront.length})`} bodyClassName="p-0">
        {saveError && (
          <div role="alert" className="border-b border-error/40 bg-error/10 px-4 py-2 text-[12px] text-error">
            {saveError}
          </div>
        )}
        {sortedFront.length === 0 ? (
          <div className="p-4">
            <EmptyState title={active ? "Waiting for verification" : "No verified Pareto candidates"}>
              {active
                ? "Verified Pareto candidates appear here after independent two-call re-evaluation completes."
                : "No feasible candidate passed independent verification."}
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border text-left">
                  <th className="px-3 py-2 font-normal">#</th>
                  <th className="px-3 py-2 text-right font-normal">T (°C)</th>
                  <th className="px-3 py-2 text-right font-normal">ER</th>
                  <th className="px-3 py-2 text-right font-normal">CGE</th>
                  <th className="px-3 py-2 text-right font-normal">Q⁺ (MJ/kg)</th>
                  <th className="px-3 py-2 text-right font-normal">Q (MJ/kg)</th>
                  <th className="px-3 py-2 text-right font-normal">Q⁻ (MJ/kg)</th>
                  <th className="px-3 py-2 text-right font-normal">Gas LHV (MJ/Nm³)</th>
                  <th className="px-3 py-2 text-right font-normal">X_C</th>
                  <th className="px-3 py-2 text-right font-normal">V_dry (Nm³/kg)</th>
                  <th className="px-3 py-2 font-normal">Flags &amp; verification</th>
                  <th className="px-3 py-2 text-right font-normal">Run</th>
                </tr>
              </thead>
              <tbody>
                {sortedFront.map((c) => {
                  const flags = c.flags ?? [];
                  return (
                    <tr key={c.id} className="border-b border-border last:border-0 hover:bg-raised/40">
                      <td className="num px-3 py-2 text-text-secondary">{c.ordinal}</td>
                      <td className="num px-3 py-2 text-right">{fmt(Number(c.variables.temperature_c), 1)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(Number(c.variables.equivalence_ratio), 4)}</td>
                      <td className="num px-3 py-2 text-right">
                        <span className="inline-flex items-center gap-1">
                          {fmt(numVal(c.objectives, "cge"), 4)}
                          <CorrTag show={isEst(c.objectives, "cge")} />
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">
                        <span className="inline-flex items-center gap-1">
                          {fmt(numVal(c.objectives, "q_plus"), 3)}
                          <CorrTag show={isEst(c.objectives, "q_plus")} />
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">
                        <span className="inline-flex items-center gap-1">
                          {fmt(numVal(c.reported, "q"), 3)}
                          <CorrTag show={isEst(c.reported, "q")} />
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">
                        <span className="inline-flex items-center gap-1">
                          {fmt(numVal(c.reported, "q_minus"), 3)}
                          <CorrTag show={isEst(c.reported, "q_minus")} />
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">{fmt(numVal(c.reported, "gas_lhv_mj_nm3"), 2)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(numVal(c.reported, "carbon_conversion"), 4)}</td>
                      <td className="num px-3 py-2 text-right">{fmt(numVal(c.reported, "dry_gas_nm3_per_kg"), 3)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge tone="accent" title="Independently re-evaluated by M4 + M3 route A + M5 audit">
                            <CheckCircle2 className="mr-1 inline size-3" />
                            Verified
                          </Badge>
                          {flags.map((f) => (
                            <Badge key={f} tone={f === "failure-adjacent" || f === "locally dominated" ? "warn" : "neutral"} title={FLAG_HELP[f] ?? f}>
                              {f}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {c.run_id ? (
                          <RunLinks id={c.run_id} kind="gasification" />
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={<Save className="size-3" />}
                            loading={savingId === c.id}
                            onClick={() => onSaveCandidate(c)}
                          >
                            Save as run
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-border px-4 py-2.5 text-[11px] text-text-secondary">
          <strong>Flag meanings (§11.3):</strong>{" "}
          {Object.entries(FLAG_HELP)
            .map(([k, v]) => `${k} — ${v}`)
            .join(" ")}
        </div>
      </Panel>

      {failedVerification.length > 0 && (
        <Panel code="OPT-VFAIL" title={`Failed verification (${failedVerification.length})`} bodyClassName="p-0">
          <table className="w-full text-[12px]">
            <tbody>
              {failedVerification.map((c) => (
                <tr key={c.id} className="border-b border-border last:border-0">
                  <td className="num px-4 py-2">#{c.ordinal}</td>
                  <td className="num px-4 py-2">
                    T = {fmt(Number(c.variables.temperature_c), 1)} °C, ER = {fmt(Number(c.variables.equivalence_ratio), 4)}
                  </td>
                  <td className="px-4 py-2 text-error">
                    {String((c.verification as { reason?: string } | null)?.reason ?? "Re-evaluation did not reproduce archive")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}

export function OptimizationSection({ biomassRuns }: { biomassRuns: RunOut[] }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [selectedStudyId, setSelectedStudyId] = useState<string | null>(null);
  const [savingCandidateId, setSavingCandidateId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const catalog = useQuery<OptimizeCatalogOut>({
    queryKey: ["optimize", "catalog"],
    queryFn: api.optimizeCatalog,
    retry: false,
  });

  const studies = useQuery<StudySummaryOut[]>({
    queryKey: ["optimize", "studies"],
    queryFn: api.optimizeStudies,
    refetchInterval: (q) => ((q.state.data ?? []).some((s) => ACTIVE_STATUSES.has(s.status)) ? 2500 : false),
    retry: false,
  });

  const activeId = selectedStudyId ?? studies.data?.[0]?.id ?? null;

  const studyDetail = useQuery<StudyOut>({
    queryKey: ["optimize", "study", activeId],
    queryFn: () => api.optimizeStudy(activeId!),
    enabled: !!activeId,
    refetchInterval: (q) => (q.state.data && ACTIVE_STATUSES.has(q.state.data.status) ? 2000 : false),
    retry: false,
  });

  const detailActive = !!studyDetail.data && ACTIVE_STATUSES.has(studyDetail.data.status);
  const liveJob = useStudyJobStream(studyDetail.data?.job_id, detailActive);

  useEffect(() => {
    if (liveJob && (liveJob.status === "succeeded" || liveJob.status === "failed") && activeId) {
      qc.invalidateQueries({ queryKey: ["optimize", "study", activeId] });
      qc.invalidateQueries({ queryKey: ["optimize", "studies"] });
      qc.invalidateQueries({ queryKey: ["optimize", "candidates", activeId] });
    }
  }, [liveJob, activeId, qc]);

  const verifiedFront = useQuery({
    queryKey: ["optimize", "candidates", activeId, "verified"],
    queryFn: () => api.optimizeCandidates(activeId!, { on_front: true, verified: true, limit: 500 }),
    enabled: !!activeId && !!studyDetail.data && !detailActive,
    retry: false,
  });

  const failedFront = useQuery({
    queryKey: ["optimize", "candidates", activeId, "failed_ver"],
    queryFn: () => api.optimizeCandidates(activeId!, { on_front: true, verified: false, limit: 200 }),
    enabled: !!activeId && !!studyDetail.data && !detailActive,
    retry: false,
  });

  const createStudy = useMutation({
    mutationFn: api.createOptimizeStudy,
    onSuccess: (res) => {
      setSelectedStudyId(res.study.id);
      qc.invalidateQueries({ queryKey: ["optimize", "studies"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const cancelStudy = useMutation({
    mutationFn: (id: string) => api.cancelOptimizeStudy(id),
    onSuccess: (_res, id) => {
      qc.invalidateQueries({ queryKey: ["optimize", "study", id] });
      qc.invalidateQueries({ queryKey: ["optimize", "studies"] });
    },
  });

  const saveCandidate = useMutation({
    mutationFn: ({ studyId, cand }: { studyId: string; cand: CandidateOut }) =>
      api.saveOptimizeCandidateRun(studyId, cand.id, {
        name: `${studyDetail.data?.name ?? "G1 study"} · #${cand.ordinal} (${Number(cand.variables.temperature_c).toFixed(0)} °C, ER ${Number(cand.variables.equivalence_ratio).toFixed(3)})`,
      }),
    onMutate: ({ cand }) => {
      setSavingCandidateId(cand.id);
      setSaveError(null);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["optimize", "candidates", activeId] });
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (err) => {
      setSaveError(err instanceof Error ? err.message : "Could not save candidate as a run.");
    },
    onSettled: () => setSavingCandidateId(null),
  });

  const selectedFeed = useMemo(
    () => biomassRuns.find((r) => r.id === form.feed_run_id),
    [biomassRuns, form.feed_run_id],
  );
  const feedInfo = useMemo(() => feedHhvInfo(selectedFeed), [selectedFeed]);

  const plannedEvals = useMemo(() => {
    const p = Number(form.pop_size) || 0;
    const g = Number(form.n_gen) || 0;
    const r = Number(form.repeats) || 0;
    return p * g * r;
  }, [form.pop_size, form.n_gen, form.repeats]);

  const refMs = Number((catalog.data?.budget as { estimated_eval_ms_reference?: number } | undefined)?.estimated_eval_ms_reference ?? 50);
  const estMinutes = (plannedEvals * refMs) / 60_000;
  const maxEvals = Number((catalog.data?.algorithm as { limits?: { max_evaluations?: number } } | undefined)?.limits?.max_evaluations ?? 10_000);

  const serverErrors: FieldErrors = createStudy.error instanceof ApiError ? createStudy.error.fieldErrors : {};
  const setField = (k: keyof FormState) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = () => {
    const body: StudyCreateIn = {
      name: form.name.trim() || "G1 gasification Pareto study",
      study_type: "G1",
      feed_run_id: form.feed_run_id,
      agent: form.agent,
      bounds: {
        temperature_c: [Number(form.t_lo), Number(form.t_hi)],
        equivalence_ratio: [Number(form.er_lo), Number(form.er_hi)],
      },
      constraints: {
        min_carbon_conversion: optNum(form.min_xc),
        max_heat_mj_per_kg: optNum(form.max_q),
        min_heat_mj_per_kg: optNum(form.min_q),
        min_gas_lhv_mj_nm3: optNum(form.min_lhv),
      },
      algorithm: {
        pop_size: Number(form.pop_size),
        n_gen: Number(form.n_gen),
        seed: Number(form.seed),
        repeats: Number(form.repeats),
        grid_check_side: form.grid_check_side.trim() ? Number(form.grid_check_side) : null,
      },
    };
    createStudy.mutate(body);
  };

  return (
    <section aria-labelledby="opt-heading" className="mt-8 flex flex-col gap-5 border-t border-border pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="label text-accent">OPT-08 · M8</span>
          <h2 id="opt-heading" className="mt-0.5 text-[20px] font-semibold tracking-tight">
            Multi-objective optimization (NSGA-II)
          </h2>
          <p className="mt-1 max-w-3xl text-[12.5px] text-text-secondary">
            Direct physics-verified Pareto search over the 0-D equilibrium gasifier (G1: specified temperature &amp; ER)
            maximizing cold gas efficiency (CGE) and minimizing external heat demand (Q⁺ = max(Q, 0)). Every Pareto
            candidate is independently re-evaluated through M4, M3 route A, and the M5 balance audit.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="accent">G1 enabled</Badge>
          <Badge tone="neutral" title="Disabled in v1 (PD-3) until G2 robustness scan is approved">
            G2 not enabled
          </Badge>
          <Badge tone="neutral" title="Deferred from M8 v1 (PD-4)">
            P1 not enabled
          </Badge>
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[380px_1fr]">
        <div className="flex flex-col gap-5">
          <Panel code="OPT-NEW" title="New G1 study">
            <div className="flex flex-col gap-3.5">
              <TextField label="Study name" value={form.name} onChange={setField("name")} error={serverErrors["name"]} />
              <div className="flex flex-col gap-1">
                <SelectField
                  label="Feed run (M1 characterization)"
                  value={form.feed_run_id}
                  onChange={setField("feed_run_id")}
                  options={[
                    { value: "", label: "Select a saved biomass run" },
                    ...biomassRuns.map((r) => ({ value: r.id, label: `${r.name} · ${shortId(r.id)}` })),
                  ]}
                  hint={
                    <span className={feedInfo.estimated ? "text-warn" : feedInfo.ok ? "text-accent" : "text-text-secondary"}>
                      {feedInfo.label}
                    </span>
                  }
                />
                {serverErrors["feed_run_id"] && <span className="text-[11.5px] text-error">{serverErrors["feed_run_id"]}</span>}
              </div>

              <Segmented<"air" | "oxygen">
                label="Gasifying agent (v1: air, oxygen; 101.325 kPa, 25 °C)"
                value={form.agent}
                onChange={(v) => setForm((f) => ({ ...f, agent: v }))}
                options={[
                  { value: "air", label: "Air" },
                  { value: "oxygen", label: "Oxygen" },
                ]}
              />
              {form.agent === "oxygen" && (
                <p className="text-[11.5px] text-warn">
                  Note (D-OP-28): the energy to produce the oxygen is not counted. Steam and air + steam are not enabled in v1.
                </p>
              )}

              <div className="rounded-sm border border-border bg-inset/40 p-2.5 text-[11.5px] text-text-secondary">
                <div className="label mb-1">Approved objectives (D-OP-26, Rule 1)</div>
                <div>• O-G1: Maximize cold gas efficiency CGE (LHV basis)</div>
                <div>• O-G4: Minimize external heat demand Q⁺ = max(Q, 0) (MJ/kg dry)</div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label="T lower"
                  unit="°C"
                  value={form.t_lo}
                  onChange={setField("t_lo")}
                  error={serverErrors["bounds.temperature_c"]}
                  hint="Validated & default: 600–1200 °C"
                />
                <NumberField label="T upper" unit="°C" value={form.t_hi} onChange={setField("t_hi")} />
                <NumberField
                  label="ER lower"
                  unit="1"
                  value={form.er_lo}
                  onChange={setField("er_lo")}
                  error={serverErrors["bounds.equivalence_ratio"]}
                  hint="Scanned default: 0.01–0.99"
                />
                <NumberField label="ER upper" unit="1" value={form.er_hi} onChange={setField("er_hi")} />
              </div>

              <div className="border-t border-border pt-3">
                <div className="label mb-2">Optional constraints (no defaults, D-OP-29)</div>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField
                    label="C-G1: Min X_C"
                    unit="1"
                    placeholder="Off"
                    value={form.min_xc}
                    onChange={setField("min_xc")}
                    error={serverErrors["constraints.min_carbon_conversion"]}
                  />
                  <NumberField
                    label="C-G2: Max Q"
                    unit="MJ/kg"
                    placeholder="Off (≥ 0)"
                    value={form.max_q}
                    onChange={setField("max_q")}
                    error={serverErrors["constraints.max_heat_mj_per_kg"]}
                  />
                  <NumberField
                    label="C-G2: Min Q"
                    unit="MJ/kg"
                    placeholder="Off"
                    value={form.min_q}
                    onChange={setField("min_q")}
                    error={serverErrors["constraints.min_heat_mj_per_kg"]}
                  />
                  <NumberField
                    label="C-G3: Min gas LHV"
                    unit="MJ/Nm³"
                    placeholder="Off"
                    value={form.min_lhv}
                    onChange={setField("min_lhv")}
                    error={serverErrors["constraints.min_gas_lhv_mj_nm3"]}
                  />
                </div>
              </div>

              <div className="border-t border-border pt-3">
                <div className="label mb-2">NSGA-II settings (pymoo {String(catalog.data?.algorithm?.pymoo_version ?? "0.6.2")})</div>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField label="Population" value={form.pop_size} onChange={setField("pop_size")} error={serverErrors["algorithm.pop_size"]} hint="12–200" />
                  <NumberField label="Generations" value={form.n_gen} onChange={setField("n_gen")} error={serverErrors["algorithm.n_gen"]} hint="1–500" />
                  <NumberField label="Seed" value={form.seed} onChange={setField("seed")} error={serverErrors["algorithm.seed"]} />
                  <NumberField label="Repeats" value={form.repeats} onChange={setField("repeats")} error={serverErrors["algorithm.repeats"]} hint="1–5" />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11.5px] text-text-secondary">
                  <span className={plannedEvals > maxEvals ? "text-error" : ""}>
                    Planned: <strong className="num">{plannedEvals.toLocaleString()}</strong> / {maxEvals.toLocaleString()} evals
                  </span>
                  <span className="num">~{estMinutes < 1 ? `${Math.round(estMinutes * 60)} s` : `${estMinutes.toFixed(1)} min`} · cap 25 min</span>
                </div>
              </div>

              {createStudy.error && (
                <div role="alert" className="rounded-sm border border-error/40 bg-error/10 p-2.5 text-[12px] text-error">
                  {createStudy.error instanceof Error ? createStudy.error.message : "Could not start study."}
                </div>
              )}

              <Button
                variant="primary"
                icon={<Play className="size-3.5" />}
                onClick={handleSubmit}
                loading={createStudy.isPending}
                disabled={!form.feed_run_id || !feedInfo.ok || plannedEvals > maxEvals || plannedEvals <= 0}
              >
                Start optimization study
              </Button>
            </div>
          </Panel>

          <Panel code="OPT-HIST" title={`Studies (${studies.data?.length ?? 0})`} bodyClassName="p-0">
            {studies.isError && <div className="p-4 text-[12px] text-error">Studies unavailable.</div>}
            {studies.data && studies.data.length === 0 && (
              <div className="p-4">
                <EmptyState title="No studies yet">Configure a G1 study above to run NSGA-II on a saved biomass feed.</EmptyState>
              </div>
            )}
            <ul>
              {(studies.data ?? []).map((s) => {
                const selected = s.id === activeId;
                return (
                  <li key={s.id} className="border-b border-border last:border-0">
                    <button
                      type="button"
                      onClick={() => setSelectedStudyId(s.id)}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-raised/40 ${selected ? "bg-raised/70" : ""}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium text-text-primary">{s.name}</span>
                        <span className="num block text-[10.5px] text-text-secondary">
                          {shortId(s.id)} · {s.n_evaluations} evals · {formatTime(s.created_at)}
                        </span>
                      </span>
                      <Badge tone={statusTone(s.status)}>{s.status}</Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>

        <div>
          {studyDetail.data ? (
            <StudyDetail
              study={studyDetail.data}
              candidates={verifiedFront.data?.items ?? []}
              failedVerification={failedFront.data?.items ?? []}
              liveJob={liveJob}
              onCancel={() => cancelStudy.mutate(studyDetail.data!.id)}
              cancelling={cancelStudy.isPending}
              onSaveCandidate={(cand) => saveCandidate.mutate({ studyId: studyDetail.data!.id, cand })}
              savingId={savingCandidateId}
              saveError={saveError}
            />
          ) : (
            <Panel code="OPT-RES" title="Optimization results">
              <EmptyState title="Select or start a study">
                Results display the verified 2D Pareto front, hypervolume convergence, 2D grid check, interpretation flags,
                and one-click saving of verified candidates as normal gasification runs.
              </EmptyState>
            </Panel>
          )}
        </div>
      </div>
    </section>
  );
}
