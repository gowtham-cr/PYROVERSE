import type { EChartsCoreOption } from "echarts/core";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, RotateCcw, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, api, type CharacterizationOut, type FeedstockRecordOut, type FieldErrors } from "../../api/client";
import { Chart } from "../../charts/Chart";
import { Detail } from "../../components/Detail";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { NumberField, Segmented, SelectField, TextField } from "../../components/ui/Fields";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt, Readout } from "../../components/ui/Readout";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { useDebounced } from "../../hooks/useDebounced";
import { shortId } from "../history/RunTable";
import { proximateByBasisOption, ultimateOption, vanKrevelenOption, vkPointFrom } from "./charts";
import { BiomassImport } from "./BiomassImport";
import { HeatingValuePanel } from "./HeatingValuePanel";
import { LibraryPicker } from "./LibraryPicker";
import {
  asCharacterization,
  type BiomassForm,
  buildRequest,
  EMPTY_FORM,
  FEEDSTOCK_TYPES,
  FIELD_TAB,
  formFromLibrary,
  formFromRun,
} from "./model";
import { ProximateTable, UltimateTable } from "./ResultTables";

type Tab = "proximate" | "ultimate" | "properties";

function useForm() {
  const [form, setForm] = useState<BiomassForm>(EMPTY_FORM);
  const set = <K extends keyof BiomassForm>(k: K) => (v: BiomassForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  return { form, setForm, set };
}

function InputsPanel({
  form,
  set,
  errors,
  tab,
  setTab,
  onLoadLibrary,
}: {
  form: BiomassForm;
  set: <K extends keyof BiomassForm>(k: K) => (v: BiomassForm[K]) => void;
  errors: FieldErrors;
  tab: Tab;
  setTab: (t: Tab) => void;
  onLoadLibrary: (rec: FeedstockRecordOut) => void;
}) {
  const tabHasError = (t: Tab) => Object.keys(errors).some((f) => FIELD_TAB[f] === t);
  const e = (k: string) => errors[k] ?? null;
  const proxUnit = form.proximate_basis === "ar" ? "wt% ar" : "wt% db";
  const ultUnit = form.ultimate_basis === "db" ? "wt% db" : "wt% daf";
  return (
    <>
      <div className="grid grid-cols-2 gap-3 p-4">
        <div className="col-span-2">
          <LibraryPicker value={form.feedstock_id} onLoad={onLoadLibrary} onManual={() => set("feedstock_id")("")} />
        </div>
        <div className="col-span-2">
          <TextField label="Sample name" value={form.name} onChange={set("name")} placeholder={`${form.feedstock_type} sample`} />
        </div>
        <SelectField
          label="Feedstock type"
          value={form.feedstock_type}
          onChange={set("feedstock_type")}
          options={FEEDSTOCK_TYPES.map((t) => ({ value: t, label: t }))}
          hint="Label only; no default composition is assumed."
        />
        <TextField label="Data source" value={form.data_source} onChange={set("data_source")} placeholder="Citation / lab record" />
      </div>
      <Tabs
        id="bio-analysis"
        label="Analysis"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "proximate", label: "Proximate", alert: tabHasError("proximate") },
          { value: "ultimate", label: "Ultimate", alert: tabHasError("ultimate") },
          { value: "properties", label: "Properties", alert: tabHasError("properties") },
        ]}
      />
      <TabPanel id="bio-analysis" value={tab} className="p-4 outline-none">
        {tab === "proximate" && (
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Segmented
                label="Reported basis"
                value={form.proximate_basis}
                onChange={set("proximate_basis")}
                options={[
                  { value: "ar", label: "As-received" },
                  { value: "db", label: "Dry" },
                ]}
              />
            </div>
            <NumberField
              label="Moisture"
              unit="wt% ar"
              value={form.moisture_ar}
              onChange={set("moisture_ar")}
              error={e("moisture_ar")}
              hint={form.proximate_basis === "ar" ? "Required on as-received basis" : "Optional; enables as-received values"}
            />
            <NumberField label="Volatile matter" unit={proxUnit} value={form.volatile_matter} onChange={set("volatile_matter")} error={e("volatile_matter")} />
            <NumberField
              label="Fixed carbon"
              unit={proxUnit}
              value={form.fixed_carbon}
              onChange={set("fixed_carbon")}
              error={e("fixed_carbon")}
              placeholder="by difference"
              hint="Leave empty to calculate by difference"
            />
            <NumberField label="Ash" unit={proxUnit} value={form.ash} onChange={set("ash")} error={e("ash")} />
            <NumberField
              label="Closure tolerance"
              unit="± wt%"
              value={form.closure_tolerance}
              onChange={set("closure_tolerance")}
              error={e("closure_tolerance")}
              hint="Allowed deviation of a reported analysis from 100 %"
            />
          </div>
        )}
        {tab === "ultimate" && (
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Segmented
                label="Reported basis"
                value={form.ultimate_basis}
                onChange={set("ultimate_basis")}
                options={[
                  { value: "db", label: "Dry" },
                  { value: "daf", label: "Dry ash-free" },
                ]}
              />
            </div>
            <NumberField label="Carbon (C)" unit={ultUnit} value={form.carbon} onChange={set("carbon")} error={e("carbon")} />
            <NumberField label="Hydrogen (H)" unit={ultUnit} value={form.hydrogen} onChange={set("hydrogen")} error={e("hydrogen")} />
            <NumberField label="Nitrogen (N)" unit={ultUnit} value={form.nitrogen} onChange={set("nitrogen")} error={e("nitrogen")} />
            <NumberField label="Sulfur (S)" unit={ultUnit} value={form.sulfur} onChange={set("sulfur")} error={e("sulfur")} hint="When available" />
            <NumberField
              label="Oxygen (O)"
              unit={ultUnit}
              value={form.oxygen}
              onChange={set("oxygen")}
              error={e("oxygen")}
              placeholder="by difference"
              hint="Leave empty to calculate by difference"
            />
            <p className="col-span-2 text-[11px] leading-snug text-text-secondary">
              Dry and dry ash-free ultimate analyses exclude moisture hydrogen and oxygen. Dry-basis closure includes ash
              from the proximate analysis.
            </p>
          </div>
        )}
        {tab === "properties" && (
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Particle size" unit="mm" value={form.particle_size_mm} onChange={set("particle_size_mm")} error={e("particle_size_mm")} />
            <NumberField label="Bulk density" unit="kg/m³" value={form.bulk_density_kg_m3} onChange={set("bulk_density_kg_m3")} error={e("bulk_density_kg_m3")} />
            <NumberField label="Feed rate" unit="kg/h" value={form.feed_rate_kg_h} onChange={set("feed_rate_kg_h")} error={e("feed_rate_kg_h")} />
            <NumberField
              label="HHV (measured)"
              unit={`MJ/kg ${form.hhv_basis}`}
              value={form.hhv_measured_mj_kg}
              onChange={set("hhv_measured_mj_kg")}
              error={e("hhv_measured_mj_kg")}
              hint="Gross calorific value from a calorimeter"
            />
            <SelectField
              label="HHV basis"
              value={form.hhv_basis}
              onChange={set("hhv_basis")}
              options={[
                { value: "db", label: "Dry" },
                { value: "ar", label: "As-received" },
                { value: "daf", label: "Dry ash-free" },
              ]}
            />
            <SelectField
              label="Measurement condition"
              value={form.hhv_condition}
              onChange={set("hhv_condition")}
              options={[
                { value: "constant_volume", label: "Bomb (constant volume)" },
                { value: "constant_pressure", label: "Constant pressure" },
                { value: "not_stated", label: "Not stated" },
              ]}
              hint="Not stated is treated as constant volume"
            />
            <div className="col-span-2">
              <TextField label="HHV source" value={form.hhv_source} onChange={set("hhv_source")} placeholder="Lab report, standard or publication" error={e("hhv_source")} />
            </div>
            <div className="col-span-2">
              <Segmented
                label="Correlation estimate (optional)"
                value={form.hhv_estimate_method}
                onChange={set("hhv_estimate_method")}
                options={[
                  { value: "none", label: "Off" },
                  { value: "channiwala_parikh_2002", label: "Channiwala & Parikh (2002)" },
                ]}
              />
            </div>
            <p className="col-span-2 text-[11px] leading-snug text-text-secondary">
              A measured HHV is always used when entered. The correlation gives an estimate, labelled as such, never a
              measured value. LHV is calculated from the HHV, hydrogen and moisture. Particle size, bulk density and feed
              rate are stored with the run for downstream modules.
            </p>
          </div>
        )}
      </TabPanel>
    </>
  );
}

function Results({ r, savedPoints }: { r: CharacterizationOut; savedPoints: ReturnType<typeof vkPointFrom>[] }) {
  const prox = proximateByBasisOption(r);
  const ult = ultimateOption(r);
  const current = vkPointFrom("Current sample", r, true);
  const vk = vanKrevelenOption([...savedPoints.filter((p) => p !== null), ...(current ? [current] : [])]);
  const charts = [
    prox && { key: "prox", title: "Proximate composition by basis", option: prox, h: 200 },
    ult && { key: "ult", title: "Ultimate composition (dry basis)", option: ult, h: 230 },
    vk && current && { key: "vk", title: "Van Krevelen diagram", option: vk, h: 230 },
  ].filter(Boolean) as { key: string; title: string; option: EChartsCoreOption; h: number }[];

  return (
    <div className="flex flex-col gap-5">
      <div className="panel grid grid-cols-2 gap-5 p-4 md:grid-cols-3 2xl:grid-cols-6">
        <Readout label="Volatile matter" value={fmt(r.proximate.daf?.volatile_matter?.value)} unit="wt% daf" />
        <Readout label="Fixed carbon" value={fmt(r.proximate.daf?.fixed_carbon?.value)} unit="wt% daf" />
        <Readout label="Ash" value={fmt(r.proximate.db?.ash?.value)} unit="wt% db" />
        <Readout label="H/C" value={fmt(r.atomic_ratios["H/C"]?.value, 3)} unit="mol/mol" tone="cyan" />
        <Readout label="O/C" value={fmt(r.atomic_ratios["O/C"]?.value, 3)} unit="mol/mol" tone="cyan" />
        <Readout label="Empirical formula" value={<span className="text-[15px]">{r.empirical_formula ?? "—"}</span>} sub={r.empirical_formula ? "per C atom, daf" : "needs ultimate analysis"} />
      </div>

      <div className="grid gap-5 2xl:grid-cols-2">
        <Panel code="BIO-R1" title="Composition by basis">
          <ProximateTable r={r} />
        </Panel>
        <Panel code="BIO-R2" title="Elemental composition">
          {Object.keys(r.ultimate).length ? (
            <UltimateTable r={r} />
          ) : (
            <EmptyState title="No ultimate analysis">Enter C and H (and N, S, O when available) to add elemental results.</EmptyState>
          )}
        </Panel>
      </div>

      <Panel code="BIO-H" title="Heating value">
        <HeatingValuePanel hv={r.heating_value} />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        {charts.map((c) => (
          <Panel key={c.key} code="BIO-G" title={c.title}>
            <Chart option={c.option} height={c.h} label={c.title} />
          </Panel>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel code="BIO-Q" title="Closure & data quality">
          <ul className="flex flex-col gap-2 text-[12.5px]">
            {r.checks.length === 0 && (
              <li className="text-text-secondary">No closure check: one component was calculated by difference.</li>
            )}
            {r.checks.map((c) => (
              <li key={c.name} className="flex items-center justify-between gap-3">
                <span className="text-text-secondary">{c.name}</span>
                <span className="flex items-center gap-2">
                  <span className="num">
                    {fmt(c.total, 3)} <span className="text-text-secondary">/ 100 ± {c.tolerance}</span>
                  </span>
                  <Badge tone={c.passed ? "ok" : "error"}>{c.passed ? "Pass" : "Fail"}</Badge>
                </span>
              </li>
            ))}
            {r.warnings.map((w) => (
              <li key={w} className="flex gap-2 text-warn">
                <span aria-hidden>▲</span>
                {w}
              </li>
            ))}
          </ul>
        </Panel>
        <Panel code="BIO-T" title="Traceability">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
            <dt className="label">Model</dt>
            <dd className="num">
              {r.model_id} {r.model_version}
            </dd>
            <dt className="label">Assumptions</dt>
            <dd className="text-text-secondary">{r.assumptions.join(" ")}</dd>
            <Detail tag="model_detail">
              {Object.entries(r.references).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="label">{k}</dt>
                  <dd className="text-text-secondary">{v}</dd>
                </div>
              ))}
            </Detail>
          </dl>
        </Panel>
      </div>
    </div>
  );
}

export function BiomassPage() {
  const { form, setForm, set } = useForm();
  const [tab, setTab] = useState<Tab>("proximate");
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();

  // Load a saved run's inputs when opened from history (?run=<id>).
  const runId = params.get("run");
  const loaded = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId!), enabled: !!runId });
  useEffect(() => {
    if (loaded.data) setForm(formFromRun(loaded.data));
  }, [loaded.data, setForm]);

  const built = useMemo(() => buildRequest(form), [form]);
  const request = useDebounced(built.ok ? built.request : null, 250);
  const calc = useQuery({
    queryKey: ["characterize", request],
    queryFn: () => api.characterize(request!),
    enabled: request !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const saved = useQuery({ queryKey: ["runsFull", "biomass_characterization", "all"], queryFn: () => api.allRunsFull("biomass_characterization"), retry: false });
  const savedPoints = useMemo(
    () => (saved.data ?? []).map((run) => vkPointFrom(run.name, asCharacterization(run))),
    [saved.data],
  );

  const save = useMutation({
    mutationFn: () => api.saveBiomassRun(built.ok ? built.request : (undefined as never)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["runsFull"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });

  const serverErrors = calc.error instanceof ApiError ? calc.error.fieldErrors : {};
  const errors: FieldErrors = { ...(built.ok ? {} : built.errors), ...(request && calc.isError ? serverErrors : {}) };
  const result = calc.data;
  // The debounced request lags the form by 250 ms; until it catches up, the shown
  // result belongs to the previous inputs and must not be reported or saved as current.
  const pending = built.ok && JSON.stringify(request) !== JSON.stringify(built.request);
  const current = calc.isSuccess && !calc.isPlaceholderData && !pending;
  const resultStale = calc.isError || !built.ok || calc.isPlaceholderData || pending;
  const canSave = built.ok && current;

  const required = form.proximate_basis === "ar" ? "moisture, volatile matter, ash" : "volatile matter, ash";
  const status = !built.ok
    ? built.incomplete
      ? { tone: "neutral" as const, text: `Awaiting required inputs (${required})` }
      : { tone: "error" as const, text: "Fix highlighted inputs" }
    : pending || calc.isFetching
      ? { tone: "neutral" as const, text: "Calculating…" }
      : calc.isError
        ? { tone: "error" as const, text: calc.error instanceof ApiError ? calc.error.message : "Calculation failed" }
        : current
          ? { tone: "accent" as const, text: "Calculated by backend" }
          : { tone: "neutral" as const, text: "Calculating…" };

  return (
    <div>
      <PageHeader
        code="BIO-01 · M1"
        title="Biomass characterization"
        description="Enter a measured proximate and ultimate analysis. The backend converts it between as-received, dry and dry ash-free bases (ASTM D3180 relations), checks closure, and derives atomic ratios. Missing values are never estimated."
        status={<ModuleStatusBadge status="live" milestone="M1" />}
        actions={
          <>
            <Button
              variant="ghost"
              icon={<RotateCcw className="size-3.5" />}
              onClick={() => {
                setForm(EMPTY_FORM);
                save.reset();
                if (runId) setParams({});
              }}
            >
              Clear
            </Button>
            <Button
              variant="primary"
              icon={<Save className="size-3.5" />}
              loading={save.isPending}
              disabled={!canSave}
              onClick={() => save.mutate()}
            >
              {save.isPending ? "Saving…" : "Save run"}
            </Button>
          </>
        }
      />

      {loaded.data && (
        <p className="mb-4 text-[12px] text-text-secondary">
          Loaded inputs from run <span className="num text-accent-2">{shortId(loaded.data.id)}</span> ({loaded.data.name}). Saving creates a new run.
        </p>
      )}
      <Detail tag="explanation">
        <div className="panel mb-4 border-accent-2/35 bg-accent-2/5 px-4 py-3 text-[12px] leading-relaxed text-text-secondary">
          <strong className="text-text-primary">Student guide — Proximate, ultimate &amp; bases:</strong> Proximate
          analysis splits biomass into moisture, volatile matter (gases/tars driven off on heating), fixed carbon
          (solid char), and inert ash. Ultimate analysis gives elemental C, H, O, N, S. Converting between as-received
          (ar), dry (db), and dry ash-free (daf) lets you compare different feedstocks fairly using ASTM D3180
          relations.
        </div>
      </Detail>
      {save.isSuccess && (
        <div role="status" className="mb-4 flex items-center gap-3 rounded-md border border-ok/35 bg-ok/[0.07] px-4 py-2 text-[12.5px]">
          <Badge tone="ok">Saved</Badge>
          Run <span className="num text-accent-2">{shortId(save.data.id)}</span> recorded with model {save.data.model_version}, code{" "}
          {save.data.code_version}.
          <Link to={`/reports?run=${save.data.id}`} className="label ml-auto hover:!text-accent-2">
            Open report →
          </Link>
        </div>
      )}
      {save.isError && (
        <div role="alert" className="mb-4 border border-error/40 bg-error/10 px-4 py-2 text-[12.5px] text-error">
          Save failed: {save.error.message}
          {save.error instanceof ApiError && save.error.requestId && <span className="num ml-2 text-text-secondary">request {save.error.requestId}</span>}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[400px_1fr]">
        {/* Sticky on wide screens; capped to the visible area (viewport minus top and status bars).
            The body scrolls inside the panel, so lower inputs stay reachable while the header and
            panel corners stay in place. */}
        <Panel
          code="BIO-IN"
          title="Sample definition"
          bodyClassName="p-0 xl:min-h-0 xl:overflow-y-auto"
          className="xl:sticky xl:top-0 xl:max-h-[calc(100vh-84px)]"
        >
          <InputsPanel
            form={form}
            set={set}
            errors={errors}
            tab={tab}
            setTab={setTab}
            onLoadLibrary={(rec) => {
              setForm(formFromLibrary(rec));
              save.reset();
            }}
          />
          <div className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-[11.5px]" aria-live="polite">
            <Calculator className="size-3.5 text-text-secondary" aria-hidden />
            <span className={status.tone === "error" ? "text-error" : status.tone === "accent" ? "text-accent" : "text-text-secondary"}>
              {status.text}
            </span>
          </div>
        </Panel>

        <div className={`transition-opacity duration-(--duration-base) ${resultStale && result ? "opacity-45" : ""}`}>
          {result ? (
            <Results r={result} savedPoints={savedPoints} />
          ) : (
            <Panel code="BIO-R" title="Results">
              {status.tone === "error" ? (
                <EmptyState title="No results for these inputs">
                  {calc.isError ? `The backend rejected the inputs: ${status.text}.` : "Some inputs are invalid."} Results
                  appear once the highlighted inputs are corrected.
                </EmptyState>
              ) : (
                <EmptyState title="No results yet">
                  Results are calculated by the backend as soon as moisture (for as-received data), volatile matter and ash
                  are entered.
                </EmptyState>
              )}
            </Panel>
          )}
        </div>
      </div>

      <BiomassImport />
    </div>
  );
}
