import { CheckCircle2, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import type { BiomassImportPreviewOut, DetectedColumnOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";

const CORE_REQUIRED: { key: string; label: string; hint: string }[] = [
  {
    key: "name",
    label: "Sample / feedstock name (name)",
    hint: "Map a column such as 'Feedstock', 'Biomass', 'Material', or 'Sample Name', or add a sample name column to your file.",
  },
  {
    key: "volatile_matter",
    label: "Volatile matter (volatile_matter, wt%)",
    hint: "Map a column such as 'VM', 'Volatile Matter (%)', or 'volatile_matter_percent', or add it to your file.",
  },
  {
    key: "ash",
    label: "Ash content (ash, wt%)",
    hint: "Map a column such as 'Ash', 'Ash Content (%)', or 'ash_percent', or add it to your file.",
  },
];

interface Props {
  preview: BiomassImportPreviewOut;
  mapping: Record<string, string>;
  onChangeMapping: (colName: string, targetField: string) => void;
}

/**
 * Shows confidently auto-mapped columns as compact read-only chips (no manual effort needed),
 * and surfaces a simple manual mapping table (Original column | Sample values | Expected PYROVERSE field)
 * whenever a match is uncertain or a required field is missing.
 */
export function ColumnMappingSection({ preview, mapping, onChangeMapping }: Props) {
  const [showAll, setShowAll] = useState(false);

  const labelByKey = new Map<string, string>();
  for (const tf of preview.target_fields ?? []) {
    labelByKey.set(tf.key, `${tf.label}${tf.unit ? ` (${tf.unit})` : ""}`);
  }

  const mappedTargets = new Set(Object.values(mapping).filter(Boolean));
  const missingCore = CORE_REQUIRED.filter((req) => !mappedTargets.has(req.key));

  const confidentCols: DetectedColumnOut[] = [];
  const attentionCols: DetectedColumnOut[] = [];

  for (const col of preview.columns) {
    const current = mapping[col.name] ?? "";
    const isConfidentAuto =
      col.match_confidence === "high" && current !== "" && current === (col.suggested_field ?? "");
    const isUncertain = col.match_confidence === "medium";
    const isUnmapped = current === "";

    if (isConfidentAuto) {
      confidentCols.push(col);
    } else if (isUncertain || (missingCore.length > 0 && isUnmapped) || showAll) {
      attentionCols.push(col);
    }
  }

  const columnsInTable = showAll ? preview.columns : attentionCols;
  const targetOptions = [
    { value: "", label: "— Ignore column —" },
    ...(preview.target_fields ?? []).map((f) => ({
      value: f.key,
      label: `${f.label}${f.required ? " *" : ""}${f.unit ? ` (${f.unit})` : ""}`,
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* Confidently auto-mapped columns summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          {missingCore.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-ok">
              <CheckCircle2 className="size-3.5" aria-hidden />
              All required columns identified automatically ({confidentCols.length} auto-mapped)
            </span>
          ) : (
            <span className="font-medium text-warn">
              Manual confirmation needed: {missingCore.length} required field{missingCore.length === 1 ? "" : "s"} not yet mapped
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11.5px] text-accent-2 hover:underline"
        >
          <SlidersHorizontal className="size-3" aria-hidden />
          {showAll ? "Show only uncertain / unmapped columns" : "Edit all column mappings"}
        </button>
      </div>

      {confidentCols.length > 0 && !showAll && (
        <div className="flex flex-wrap gap-1.5" aria-label="Auto-mapped columns">
          {confidentCols.map((c) => {
            const target = mapping[c.name] ?? "";
            return (
              <span
                key={c.index}
                className="inline-flex items-center gap-1.5 rounded-sm border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11.5px] text-text-primary"
                title={c.match_reason ?? undefined}
              >
                <span className="text-text-secondary">{c.name}</span>
                <span className="text-accent">→</span>
                <span className="font-medium">{labelByKey.get(target) ?? target}</span>
                {c.detected_unit && <Badge tone="cyan">{c.detected_unit}</Badge>}
              </span>
            );
          })}
        </div>
      )}

      {/* Clear actionable explanation if any required field is genuinely missing */}
      {missingCore.length > 0 && (
        <div
          role="alert"
          className="rounded-md border border-warn/50 bg-warn/10 px-3.5 py-2.5 text-[12px] text-text-primary"
        >
          {preview.dataset_kind_hint === "syngas_timeseries" && (
            <p className="mb-2 font-medium text-error">
              Detected a syngas / plant sensor time-series dataset (time, gas species H₂/CO/CO₂/CH₄, flow or temperature), not a solid biomass feedstock characterization table. Solid biomass characterization (M1–M4, M8) requires feedstock name, volatile matter (wt%) and ash (wt%).
            </p>
          )}
          <div className="font-medium text-warn">
            Missing required biomass field{missingCore.length === 1 ? "" : "s"}:{" "}
            {missingCore.map((m) => m.key).join(", ")}
          </div>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-text-secondary">
            {missingCore.map((m) => (
              <li key={m.key}>
                <span className="text-text-primary">{m.label}:</span> {m.hint}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Simple manual mapping table (only shown for uncertain/unmapped columns or when editing all) */}
      {columnsInTable.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-[12px]" aria-label="Manual column mapping">
            <thead className="bg-panel">
              <tr className="label border-b border-border text-left">
                <th className="px-3 py-2 font-medium">Original column name</th>
                <th className="px-3 py-2 font-medium">Sample values</th>
                <th className="px-3 py-2 font-medium">Expected PYROVERSE field</th>
              </tr>
            </thead>
            <tbody>
              {columnsInTable.map((c) => {
                const current = mapping[c.name] ?? "";
                const isUncertain = c.match_confidence === "medium";
                return (
                  <tr key={c.index} className="border-b border-border/70 last:border-0">
                    <td className="px-3 py-2 align-middle">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-text-primary">{c.name}</span>
                        <Badge tone={c.detected_type === "number" ? "cyan" : "neutral"}>{c.detected_type}</Badge>
                        {isUncertain && <Badge tone="warn">Check match</Badge>}
                      </div>
                    </td>
                    <td className="num max-w-[240px] truncate px-3 py-2 align-middle text-[11.5px] text-text-secondary">
                      {c.sample_values.length > 0 ? c.sample_values.join(", ") : "Empty column"}
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <select
                        aria-label={`Map column ${c.name}`}
                        value={current}
                        onChange={(e) => onChangeMapping(c.name, e.target.value)}
                        className="h-8 w-full min-w-[220px] rounded-md border border-border-strong/70 bg-inset px-2 text-[12px] text-text-primary focus:border-accent-2 focus:outline-none"
                      >
                        {targetOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
