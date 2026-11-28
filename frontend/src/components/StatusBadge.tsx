import type { ModuleStatus } from "../app/modules";
import { Badge } from "./ui/Badge";

export function ModuleStatusBadge({ status, milestone }: { status: ModuleStatus; milestone: string }) {
  if (status === "live") return <Badge tone="accent">Live</Badge>;
  if (status === "partial") return <Badge tone="warn" title="Interface works; the engineering model is not built yet">Model pending · {milestone}</Badge>;
  return <Badge tone="neutral">Planned · {milestone}</Badge>;
}
