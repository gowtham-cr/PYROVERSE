import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router";
import { api } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { buildCharts, CHARTS } from "./registry";

export function AnalyticsPage() {
  // Every chart is built from biomass characterizations; read all of them, not only the newest page.
  const runs = useQuery({ queryKey: ["runsFull", "biomass_characterization", "all"], queryFn: () => api.allRunsFull("biomass_characterization"), retry: false });
  const charts = useMemo(() => buildCharts(runs.data ?? []), [runs.data]);
  const skipped = CHARTS.filter((c) => !charts.some((x) => x.spec.id === c.id));

  return (
    <div>
      <PageHeader
        code="ANL-05"
        title="Analytics"
        description="Charts generated automatically from recorded runs. A chart appears only when the runs contain the data it needs; nothing is plotted from placeholder values."
        status={<ModuleStatusBadge status="live" milestone="M5" />}
        actions={
          runs.data && (
            <span className="label">
              {charts.length} chart{charts.length === 1 ? "" : "s"} from {runs.data.length} biomass run{runs.data.length === 1 ? "" : "s"}
            </span>
          )
        }
      />
      {runs.isError && <EmptyState title="Runs unavailable">The database could not be reached.</EmptyState>}
      {runs.data && runs.data.length === 0 && (
        <EmptyState title="No biomass runs recorded">
          <Link to="/biomass" className="text-accent-2 hover:underline">
            Save a biomass characterization
          </Link>{" "}
          to generate charts.
        </EmptyState>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        {charts.map(({ spec, option }) => (
          <Panel key={spec.id} code={spec.kind} title={spec.title}>
            <p className="mb-2 text-[11.5px] text-text-secondary">{spec.description}</p>
            <Chart option={option} height={280} label={spec.title} />
          </Panel>
        ))}
      </div>
      {runs.data && runs.data.length > 0 && skipped.length > 0 && (
        <Panel code="ANL-N" title="Charts not generated" className="mt-5">
          <ul className="flex flex-col gap-1.5 text-[12px] text-text-secondary">
            {skipped.map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                <Badge>Insufficient data</Badge> {c.title}: {c.description}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
