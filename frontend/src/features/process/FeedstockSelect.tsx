import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../api/client";
import { SelectField } from "../../components/ui/Fields";
import { shortId } from "../history/RunTable";

/** Downstream modules take their feedstock from a saved characterization run. */
export function FeedstockSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const runs = useQuery({ queryKey: ["runs", "biomass_characterization"], queryFn: () => api.allRuns("biomass_characterization"), retry: false });
  if (runs.data && runs.data.length === 0) {
    return (
      <div className="flex flex-col gap-1">
        <span className="label">Feedstock</span>
        <p className="text-[12px] text-text-secondary">
          No characterized feedstock.{" "}
          <Link to="/biomass" className="text-accent-2 hover:underline">
            Save a biomass run
          </Link>{" "}
          first.
        </p>
      </div>
    );
  }
  return (
    <SelectField
      label="Feedstock (characterization run)"
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: runs.isPending ? "Loading…" : "Select a saved run" },
        ...(runs.data ?? []).map((r) => ({ value: r.id, label: `${r.name} · ${shortId(r.id)}` })),
      ]}
    />
  );
}
