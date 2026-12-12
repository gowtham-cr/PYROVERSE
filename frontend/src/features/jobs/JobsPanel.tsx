import { useQuery } from "@tanstack/react-query";
import { api, type JobOut } from "../../api/client";
import { Badge, type Tone } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { formatTime, shortId } from "../history/RunTable";
import { useJobEvents } from "./useJobEvents";

const TONE: Record<JobOut["status"], Tone> = { queued: "neutral", running: "cyan", succeeded: "accent", failed: "error" };
const KIND_LABEL: Record<string, string> = {
  biomass_batch: "Biomass batch",
  optimization_study: "NSGA-II optimization",
  workflow_pipeline: "Automated M0–M8 workflow",
};

function JobRow({ initial }: { initial: JobOut }) {
  const job = useJobEvents(initial);
  const pct = Math.round(job.progress * 100);
  const created = (job.result?.created_run_ids as string[] | undefined)?.length;
  const failed = (job.result?.failed as unknown[] | undefined)?.length;
  return (
    <tr className="border-b border-border last:border-0">
      <td className="num px-4 py-2 text-accent-2">{shortId(job.id)}</td>
      <td className="px-4 py-2">{KIND_LABEL[job.kind] ?? job.kind}</td>
      <td className="px-4 py-2">
        <Badge tone={TONE[job.status]}>{job.status}</Badge>
      </td>
      <td className="w-48 px-4 py-2">
        <div
          role="progressbar"
          aria-label={`Job ${shortId(job.id)} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-1.5 w-full overflow-hidden rounded-xs bg-inset"
        >
          <div className={`h-full transition-[width] duration-(--duration-base) ${job.status === "failed" ? "bg-error" : "bg-accent"}`} style={{ width: `${pct}%` }} />
        </div>
      </td>
      <td className="px-4 py-2 text-[12px] text-text-secondary">
        {job.status === "failed"
          ? String(job.error?.message ?? "Failed")
          : job.status === "succeeded" && created !== undefined
            ? `${created} saved${failed ? `, ${failed} rejected` : ""}`
            : (job.message ?? "Waiting for worker")}
      </td>
      <td className="num px-4 py-2 text-[11px] whitespace-nowrap text-text-secondary">{formatTime(job.created_at)}</td>
    </tr>
  );
}

export function JobsPanel() {
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api.jobs(), retry: false });
  return (
    <Panel code="JOB-01" title="Background jobs" bodyClassName="p-0">
      {jobs.isError && <div className="p-4 text-[12px] text-error">Jobs unavailable: {jobs.error.message}</div>}
      {jobs.data?.length === 0 && (
        <div className="p-4">
          <EmptyState title="No background jobs">Long simulations, sweeps and batch imports run here with live progress.</EmptyState>
        </div>
      )}
      {jobs.data && jobs.data.length > 0 && (
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="label border-b border-border text-left">
              <th className="px-4 py-2 font-medium">Job</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Progress</th>
              <th className="px-4 py-2 font-medium">Detail</th>
              <th className="px-4 py-2 font-medium">Submitted</th>
            </tr>
          </thead>
          <tbody>
            {jobs.data.slice(0, 10).map((j) => (
              <JobRow key={j.id} initial={j} />
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
