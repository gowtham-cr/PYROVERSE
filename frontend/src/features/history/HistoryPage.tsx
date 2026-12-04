import { useQuery } from "@tanstack/react-query";
import { GitCompareArrows } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../api/client";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Button } from "../../components/ui/Button";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { JobsPanel } from "../jobs/JobsPanel";
import { KIND_LABEL, RunTable } from "./RunTable";

export function HistoryPage() {
  const [kind, setKind] = useState<string>("all");
  const runs = useQuery({ queryKey: ["runs", kind], queryFn: () => api.allRuns(kind === "all" ? undefined : kind), retry: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div>
      <PageHeader
        code="HIS-10"
        title="Run history"
        description="Every recorded run with the model version and code version that produced it. Open a report, reload inputs into the workspace, or compare runs."
        status={<ModuleStatusBadge status="live" milestone="M0" />}
        actions={
          <Button
            variant="primary"
            icon={<GitCompareArrows className="size-3.5" />}
            disabled={selected.size < 2 || selected.size > 4}
            title={selected.size < 2 ? "Select 2–4 runs" : undefined}
            onClick={() => navigate(`/scenarios?runs=${[...selected].join(",")}`)}
          >
            Compare {selected.size > 0 ? `(${selected.size})` : ""}
          </Button>
        }
      />
      <Panel
        code="HIS-01"
        title="Recorded runs"
        bodyClassName="p-0"
        actions={
          <select
            aria-label="Run type"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="num h-6 cursor-pointer rounded-md border border-border-strong/50 bg-inset/80 px-2 text-[11px] text-text-primary"
          >
            {[["all", "All run types"], ...Object.entries(KIND_LABEL)].map(([value, label]) => (
              <option key={value} value={value} className="bg-panel">
                {label}
              </option>
            ))}
          </select>
        }
      >
        {runs.isError && (
          <div className="p-4">
            <EmptyState title="Runs unavailable">The database could not be reached.</EmptyState>
          </div>
        )}
        {runs.data?.length === 0 && (
          <div className="p-4">
            <EmptyState title="No runs recorded" />
          </div>
        )}
        {runs.data && runs.data.length > 0 && <RunTable runs={runs.data} selected={selected} onToggle={toggle} />}
      </Panel>
      <p className="mt-2 text-[11px] text-text-secondary">Select 2–4 runs to compare. Comparison currently supports biomass characterization runs.</p>
      <div className="mt-5">
        <JobsPanel />
      </div>
    </div>
  );
}
