import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";

const TASKS = [
  { task: "Gas composition", targets: "H₂, CO, CO₂, CH₄, gas yield, LHV", candidates: "Random Forest, XGBoost, ANN (MLP), linear baseline, equilibrium-residual hybrid" },
  { task: "Pyrolysis products", targets: "Char, bio-oil, gas yields", candidates: "Random Forest, XGBoost, ANN (MLP), linear baseline" },
  { task: "Anomaly detection", targets: "Flags with reasons", candidates: "Physics-based checks first; Isolation Forest on labelled data later" },
];

export function AiPage() {
  return (
    <div>
      <PageHeader
        code="AIM-07 · M7"
        title="AI models"
        description="Prediction models are trained only on curated, published experimental data and validated on held-out studies. No model is registered yet, so no predictions are available anywhere in the platform."
        status={<ModuleStatusBadge status="planned" milestone="M7" />}
      />
      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <Panel code="AIM-01" title="Planned prediction tasks" bodyClassName="p-0">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="label border-b border-border text-left">
                <th className="px-4 py-2 font-normal">Task</th>
                <th className="px-4 py-2 font-normal">Targets</th>
                <th className="px-4 py-2 font-normal">Candidate algorithms</th>
                <th className="px-4 py-2 font-normal">Status</th>
              </tr>
            </thead>
            <tbody>
              {TASKS.map((t) => (
                <tr key={t.task} className="border-b border-border last:border-0">
                  <td className="px-4 py-2.5">{t.task}</td>
                  <td className="px-4 py-2.5 text-text-secondary">{t.targets}</td>
                  <td className="px-4 py-2.5 text-text-secondary">{t.candidates}</td>
                  <td className="px-4 py-2.5">
                    <Badge>Not trained</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel code="AIM-REG" title="Model registry">
            <EmptyState title="No models registered">Models appear here with their dataset hash, cross-validation results and applicability domain.</EmptyState>
          </Panel>
          <Panel code="AIM-DATA" title="Validation rules">
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] text-text-secondary">
              <li>Every dataset row carries its DOI, units, basis and data origin.</li>
              <li>Splits are grouped by source study to prevent leakage.</li>
              <li>Held-out studies are never used for training or tuning.</li>
              <li>Synthetic or simulated data is labelled and never counted as experimental validation.</li>
              <li>Predictions show uncertainty and an out-of-domain warning.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
