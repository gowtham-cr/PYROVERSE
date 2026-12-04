import { useQuery } from "@tanstack/react-query";
import { api, type FeedstockRecordOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { SelectField } from "../../components/ui/Fields";

const MISSING = "missing:";

/** Choose a published feedstock composition (or manual entry) and show its provenance. */
export function LibraryPicker({
  value,
  onLoad,
  onManual,
}: {
  value: string;
  onLoad: (rec: FeedstockRecordOut) => void;
  onManual: () => void;
}) {
  const lib = useQuery({ queryKey: ["feedstockLibrary"], queryFn: api.feedstockLibrary, staleTime: Infinity, retry: false });
  const records = lib.data?.records ?? [];
  const selected = records.find((r) => r.id === value);

  if (lib.isError) {
    return (
      <p role="alert" className="text-[12px] text-error">
        Feedstock library unavailable: {lib.error.message}
      </p>
    );
  }

  const options = [
    { value: "", label: lib.isPending ? "Loading library…" : "Manual entry (no library record)" },
    ...records.map((r) => ({ value: r.id, label: r.label })),
    ...(lib.data?.no_verified_record ?? []).map((m) => ({
      value: `${MISSING}${m.feedstock_type}`,
      label: `${m.feedstock_type} — no verified published record yet`,
      disabled: true,
    })),
  ];

  return (
    <div className="flex flex-col gap-2">
      <SelectField
        label="Published composition"
        value={selected ? value : ""}
        onChange={(v) => {
          if (v === "") return onManual();
          const rec = records.find((r) => r.id === v);
          if (rec) onLoad(rec);
        }}
        options={options}
        hint={
          selected
            ? undefined
            : "Load a cited literature composition, or enter your own measured values."
        }
      />
      {selected && (
        <div className="rounded-md border border-border bg-inset/80 px-3 py-2 text-[11.5px] leading-snug" data-testid="library-provenance">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge tone="cyan">Literature data</Badge>
            {selected.check.passes ? (
              <Badge tone="accent" title="Inputs pass PYROVERSE closure checks exactly as published">
                Closes as published
                {selected.check.proximate_total !== null && selected.check.proximate_total !== undefined
                  ? ` · Σ ${selected.check.proximate_total.toFixed(2)}`
                  : ""}
              </Badge>
            ) : (
              <Badge tone="error">Fails closure</Badge>
            )}
          </div>
          <p className="text-text-secondary">
            {selected.reference.citation}{" "}
            {selected.reference.doi && (
              <a
                className="text-accent-2 hover:underline"
                href={`https://doi.org/${selected.reference.doi}`}
                target="_blank"
                rel="noreferrer"
              >
                doi:{selected.reference.doi}
              </a>
            )}{" "}
            — {selected.location}
          </p>
          <p className="mt-1">
            <span className="text-text-secondary">Basis: </span>
            {selected.basis_note}
          </p>
          {selected.notes.length > 0 && (
            <ul className="mt-1 list-disc pl-4 text-text-secondary">
              {selected.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
