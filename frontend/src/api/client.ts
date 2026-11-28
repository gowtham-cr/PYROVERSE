import type { components } from "./schema";

type S = components["schemas"];
export type HealthOut = S["HealthOut"];
export type BiomassSampleIn = S["BiomassSampleIn"];
export type CharacterizationOut = S["CharacterizationOut"];
export type QuantityOut = S["QuantityOut"];
export type RunSummary = S["RunSummary"];
export type RunOut = S["RunOut"];
export type OverviewOut = S["OverviewOut"];

/** Field-level validation errors keyed by input name. */
export type FieldErrors = Record<string, string>;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly fieldErrors: FieldErrors = {},
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    let fieldErrors: FieldErrors = {};
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (Array.isArray(body?.detail)) {
        fieldErrors = Object.fromEntries(
          body.detail.map((d: { loc: (string | number)[]; msg: string }) => [String(d.loc[d.loc.length - 1]), d.msg]),
        );
        message = body.detail.map((d: { msg: string }) => d.msg).join("; ");
      } else if (typeof body?.detail === "string") {
        message = body.detail;
      }
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, message, fieldErrors);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => request<HealthOut>("/api/v1/health"),
  overview: () => request<OverviewOut>("/api/v1/overview"),
  characterize: (s: BiomassSampleIn) =>
    request<CharacterizationOut>("/api/v1/biomass/characterize", { method: "POST", body: JSON.stringify(s) }),
  saveBiomassRun: (s: BiomassSampleIn) =>
    request<RunOut>("/api/v1/runs/biomass", { method: "POST", body: JSON.stringify(s) }),
  runs: (kind?: string) => request<RunSummary[]>(`/api/v1/runs${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),
  runsFull: (kind?: string) =>
    request<RunOut[]>(`/api/v1/runs/full${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),
  run: (id: string) => request<RunOut>(`/api/v1/runs/${encodeURIComponent(id)}`),
};
