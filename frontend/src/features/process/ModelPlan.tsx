import type { ReactNode } from "react";
import { Badge } from "../../components/ui/Badge";
import { Panel } from "../../components/ui/Panel";

export interface PlanItem {
  label: string;
  detail: string;
  state: "done" | "pending" | "planned";
}

/** States exactly what exists and what is missing for a module's model. */
export function ModelPlan({ code, items, footer }: { code: string; items: PlanItem[]; footer?: ReactNode }) {
  return (
    <Panel code={code} title="Model status">
      <ol className="flex flex-col gap-3">
        {items.map((it, i) => (
          <li key={it.label} className="grid grid-cols-[22px_1fr_auto] items-start gap-2 text-[12.5px]">
            <span className="num text-[11px] text-text-secondary">{String(i + 1).padStart(2, "0")}</span>
            <span>
              <span className="text-text-primary">{it.label}</span>
              <span className="block text-[11.5px] text-text-secondary">{it.detail}</span>
            </span>
            <Badge tone={it.state === "done" ? "accent" : it.state === "pending" ? "warn" : "neutral"}>
              {it.state === "done" ? "Done" : it.state === "pending" ? "Awaiting approval" : "Planned"}
            </Badge>
          </li>
        ))}
      </ol>
      {footer && <div className="mt-4 border-t border-border pt-3 text-[11.5px] text-text-secondary">{footer}</div>}
    </Panel>
  );
}
