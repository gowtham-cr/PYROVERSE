import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "../../test/fetchMock";
import { JobsPanel } from "./JobsPanel";

const base = {
  kind: "biomass_batch",
  code_version: "c",
  created_at: "2026-11-28T10:00:00Z",
  started_at: null,
  finished_at: null,
  run_id: null,
  result: null,
  error: null,
  message: null,
};

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <JobsPanel />
    </QueryClientProvider>,
  );
}

describe("JobsPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows status, progress and outcome for each job", async () => {
    mockApi({
      "GET /api/v1/jobs": [
        { ...base, id: "11111111-aaaa", status: "succeeded", progress: 1, result: { created_run_ids: ["a", "b"], failed: [{}] } },
        { ...base, id: "22222222-bbbb", status: "failed", progress: 0, error: { type: "QueueUnavailable", message: "The job queue could not be reached" } },
      ],
    });
    renderPanel();
    expect(await screen.findByText("2 saved, 1 rejected")).toBeInTheDocument();
    expect(screen.getByText("The job queue could not be reached")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: /11111111/ })).toHaveAttribute("aria-valuenow", "100");
  });

  it("shows an empty state when there are no jobs", async () => {
    mockApi({ "GET /api/v1/jobs": [] });
    renderPanel();
    expect(await screen.findByText("No background jobs")).toBeInTheDocument();
  });
});
