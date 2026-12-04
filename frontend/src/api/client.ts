import type { components } from "./schema";

type S = components["schemas"];
export type HealthOut = S["HealthOut"];
export type BiomassSampleIn = S["BiomassSampleIn"];
export type CharacterizationOut = S["CharacterizationOut"];
export type HeatingValueOut = S["HeatingValueOut"];
export type PyrolysisIn = S["PyrolysisIn"];
export type PyrolysisOut = S["PyrolysisOut"];
export type GasificationIn = S["GasificationIn"];
export type GasificationOut = S["GasificationOut"];
export type FlowsheetIn = S["FlowsheetIn"];
export type FlowsheetOut = S["FlowsheetOut"];
export type AuditOut = S["AuditOut"];
export type UnitBalanceOut = S["UnitBalanceOut"];
export type EngineStreamOut = S["EngineStreamOut"];
export type OperationIn = S["OperationIn"];
export type OperationOut = S["OperationOut"];
export type TwinOut = S["TwinOut"];
export type TwinUnit = S["TwinUnit"];
export type TwinStream = S["TwinStream"];
export type TwinTimeline = S["TwinTimeline"];
export type TwinWhatIfOut = S["TwinWhatIfOut"];
export type SankeyOut = S["SankeyOut"];
export type SensitivityIn = S["SensitivityIn"];
export type SensitivityOut = S["SensitivityOut"];
export type G1StateIn = S["G1StateIn"];
export type G1StateOut = S["G1StateOut"];
export type MlDatasetsOut = S["DatasetsOut"];
export type MlModelsOut = S["ModelsOut"];
export type HhvPredictIn = S["HhvPredictIn"];
export type HhvPredictOut = S["HhvPredictOut"];
export type HhvProximatePredictIn = S["HhvProximatePredictIn"];
export type HhvProximatePredictOut = S["HhvProximatePredictOut"];
export type MlTrainedModel = S["TrainedModelOut"];
export type MlEvaluation = S["EvaluationOut"];
export type QuantityOut = S["QuantityOut"];
export type RunSummary = S["RunSummary"];
export type RunOut = S["RunOut"];
export type OverviewOut = S["OverviewOut"];

/** Field-level validation errors keyed by input name. */
export type FieldErrors = Record<string, string>;

export type JobOut = S["JobOut"];
export type JobKindOut = S["JobKindOut"];
export type ReferenceOut = S["ReferenceOut"];
export type FeedstockLibraryOut = S["FeedstockLibraryOut"];
export type FeedstockRecordOut = S["FeedstockRecordOut"];

/** Every API failure is an RFC 9457 problem (see backend app/core/errors.py). */
interface ProblemBody {
  title?: string;
  detail?: string;
  status?: number;
  request_id?: string | null;
  errors?: { field: string | null; loc: string[]; message: string }[] | null;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly fieldErrors: FieldErrors = {},
    public readonly requestId: string | null = null,
    public readonly title: string | null = null,
  ) {
    super(message);
  }
}

export async function toApiError(res: Response): Promise<ApiError> {
  const headerId = res.headers.get("x-request-id");
  try {
    const body = (await res.json()) as ProblemBody;
    const fieldErrors: FieldErrors = {};
    for (const e of body.errors ?? []) if (e.field) fieldErrors[e.field] ??= e.message;
    const message = body.detail || body.title || `${res.status} ${res.statusText}`;
    return new ApiError(res.status, message, fieldErrors, body.request_id ?? headerId, body.title ?? null);
  } catch {
    return new ApiError(res.status, `${res.status} ${res.statusText || "Request failed"}`, {}, headerId);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { Accept: "application/json", "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError(0, "The backend could not be reached. Check that it is running.");
  }
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/** Largest pages the run endpoints serve (backend app/api/v1/runs.py). */
export const RUN_PAGE = 500;
export const RUN_FULL_PAGE = 200;

function runsQuery(kind: string | undefined, limit: number, offset: number): string {
  const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (kind) q.set("kind", kind);
  return q.toString();
}

/**
 * Every stored run, read page by page (newest first). The list endpoints cap a single response, so reading one
 * page would silently drop the oldest runs once there are more. A page that adds no new run ends the loop, which
 * also covers a backend that ignores `offset`.
 */
export async function readAllPages<T extends { id: string }>(page: (offset: number) => Promise<T[]>, size: number): Promise<T[]> {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let offset = 0; ; offset += size) {
    const rows = await page(offset);
    let added = 0;
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push(r);
      added++;
    }
    if (rows.length < size || added === 0) return out;
  }
}

export const api = {
  health: () => request<HealthOut>("/api/v1/health"),
  overview: () => request<OverviewOut>("/api/v1/overview"),
  characterize: (s: BiomassSampleIn) =>
    request<CharacterizationOut>("/api/v1/biomass/characterize", { method: "POST", body: JSON.stringify(s) }),
  saveBiomassRun: (s: BiomassSampleIn) =>
    request<RunOut>("/api/v1/runs/biomass", { method: "POST", body: JSON.stringify(s) }),
  simulatePyrolysis: (b: PyrolysisIn) =>
    request<PyrolysisOut>("/api/v1/pyrolysis/simulate", { method: "POST", body: JSON.stringify(b) }),
  savePyrolysisRun: (b: PyrolysisIn) =>
    request<RunOut>("/api/v1/runs/pyrolysis", { method: "POST", body: JSON.stringify(b) }),
  simulateGasification: (b: GasificationIn) =>
    request<GasificationOut>("/api/v1/gasification/simulate", { method: "POST", body: JSON.stringify(b) }),
  saveGasificationRun: (b: GasificationIn) =>
    request<RunOut>("/api/v1/runs/gasification", { method: "POST", body: JSON.stringify(b) }),
  solveFlowsheet: (b: FlowsheetIn) =>
    request<FlowsheetOut>("/api/v1/flowsheets/solve", { method: "POST", body: JSON.stringify(b) }),
  saveFlowsheetRun: (b: FlowsheetIn) =>
    request<RunOut>("/api/v1/runs/flowsheet", { method: "POST", body: JSON.stringify(b) }),
  auditRun: (runId: string) =>
    request<AuditOut>("/api/v1/calc/audit", { method: "POST", body: JSON.stringify({ run_id: runId }) }),
  operate: (b: OperationIn) =>
    request<OperationOut>("/api/v1/calc/operations", { method: "POST", body: JSON.stringify(b) }),
  twin: (runId: string) => request<TwinOut>(`/api/v1/twin/${encodeURIComponent(runId)}`),
  /** Unsaved what-if state: solved by M3 and audited by M5, never stored (D-DT-9). */
  twinWhatIf: (b: FlowsheetIn) =>
    request<TwinWhatIfOut>("/api/v1/twin/what-if", { method: "POST", body: JSON.stringify(b) }),
  twinSensitivity: (b: SensitivityIn) =>
    request<SensitivityOut>("/api/v1/twin/sensitivity", { method: "POST", body: JSON.stringify(b) }),
  twinObjectives: (b: G1StateIn) =>
    request<G1StateOut>("/api/v1/twin/objectives", { method: "POST", body: JSON.stringify(b) }),
  mlDatasets: () => request<MlDatasetsOut>("/api/v1/ml/datasets"),
  mlModels: () => request<MlModelsOut>("/api/v1/ml/models"),
  predictHhv: (b: HhvPredictIn) =>
    request<HhvPredictOut>("/api/v1/ml/hhv/predict", { method: "POST", body: JSON.stringify(b) }),
  predictHhvProximate: (b: HhvProximatePredictIn) =>
    request<HhvProximatePredictOut>("/api/v1/ml/hhv-proximate/predict", { method: "POST", body: JSON.stringify(b) }),
  runs: (kind?: string) => request<RunSummary[]>(`/api/v1/runs${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),
  runsFull: (kind?: string) =>
    request<RunOut[]>(`/api/v1/runs/full${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),
  /** All stored runs (summaries), across as many pages as needed. */
  allRuns: (kind?: string) =>
    readAllPages((o) => request<RunSummary[]>(`/api/v1/runs?${runsQuery(kind, RUN_PAGE, o)}`), RUN_PAGE),
  /** All stored runs with inputs and outputs, across as many pages as needed. */
  allRunsFull: (kind?: string) =>
    readAllPages((o) => request<RunOut[]>(`/api/v1/runs/full?${runsQuery(kind, RUN_FULL_PAGE, o)}`), RUN_FULL_PAGE),
  run: (id: string) => request<RunOut>(`/api/v1/runs/${encodeURIComponent(id)}`),
  jobs: (status?: "active" | "queued" | "running" | "succeeded" | "failed") =>
    request<JobOut[]>(`/api/v1/jobs${status ? `?status=${status}` : ""}`),
  job: (id: string) => request<JobOut>(`/api/v1/jobs/${encodeURIComponent(id)}`),
  jobKinds: () => request<JobKindOut[]>("/api/v1/jobs/kinds"),
  submitJob: (kind: string, params: Record<string, unknown>) =>
    request<JobOut>("/api/v1/jobs", { method: "POST", body: JSON.stringify({ kind, params }) }),
  references: () => request<ReferenceOut[]>("/api/v1/references"),
  feedstockLibrary: () => request<FeedstockLibraryOut>("/api/v1/feedstocks"),
};
