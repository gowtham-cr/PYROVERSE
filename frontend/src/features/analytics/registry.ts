/**
 * Chart registry for recorded runs. Each entry declares what data it needs;
 * a chart is generated only when the runs contain that data, so the number of
 * charts follows the available results rather than a fixed layout.
 */
import type { EChartsCoreOption } from "echarts/core";
import type { CharacterizationOut, RunOut } from "../../api/client";
import { COMPONENT_COLORS } from "../../charts/echarts";
import { vanKrevelenOption, vkPointFrom } from "../biomass/charts";
import { asCharacterization } from "../biomass/model";

export interface ChartSpec {
  id: string;
  title: string;
  kind: string;
  description: string;
  build: (runs: RunOut[]) => EChartsCoreOption | null;
}

const bio = (runs: RunOut[]) =>
  runs.filter((r) => r.kind === "biomass_characterization").map((r) => ({ run: r, c: asCharacterization(r) }));

const label = (r: RunOut) => r.name;

function stackedByRun(rows: { run: RunOut; c: CharacterizationOut }[], basis: "db" | "daf", components: string[], names: Record<string, string>) {
  const data = rows.filter((x) => x.c.proximate[basis]);
  if (data.length === 0) return null;
  return {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: unknown) => `${Number(v).toFixed(2)} wt%` },
    legend: { top: 0, right: 0 },
    grid: { left: 48, right: 16, top: 30, bottom: 56 },
    xAxis: { type: "category", data: data.map((x) => label(x.run)), axisLabel: { rotate: 25, width: 90, overflow: "truncate" } },
    yAxis: { type: "value", max: 100, name: `wt% (${basis})` },
    series: components.map((k) => ({
      name: names[k],
      type: "bar",
      stack: "s",
      barMaxWidth: 26,
      itemStyle: { color: COMPONENT_COLORS[k] },
      data: data.map((x) => x.c.proximate[basis]?.[k]?.value ?? 0),
    })),
  };
}

export const CHARTS: ChartSpec[] = [
  {
    id: "vk",
    title: "Van Krevelen diagram",
    kind: "Scatter",
    description: "Molar H/C against O/C for runs with an ultimate analysis.",
    build: (runs) =>
      vanKrevelenOption(
        bio(runs)
          .map((x) => vkPointFrom(label(x.run), x.c))
          .filter((p) => p !== null),
      ),
  },
  {
    id: "prox-db",
    title: "Proximate composition (dry basis)",
    kind: "Stacked bar",
    description: "Volatile matter, fixed carbon and ash per run.",
    build: (runs) =>
      stackedByRun(bio(runs), "db", ["volatile_matter", "fixed_carbon", "ash"], {
        volatile_matter: "Volatile matter",
        fixed_carbon: "Fixed carbon",
        ash: "Ash",
      }),
  },
  {
    id: "moisture",
    title: "As-received moisture",
    kind: "Bar",
    description: "Moisture for runs that reported it.",
    build: (runs) => {
      const rows = bio(runs).filter((x) => x.c.proximate.ar?.moisture);
      if (rows.length === 0) return null;
      return {
        tooltip: { trigger: "axis", valueFormatter: (v: unknown) => `${Number(v).toFixed(2)} wt%` },
        grid: { left: 48, right: 16, top: 24, bottom: 56 },
        xAxis: { type: "category", data: rows.map((x) => label(x.run)), axisLabel: { rotate: 25, width: 90, overflow: "truncate" } },
        yAxis: { type: "value", name: "wt% (ar)" },
        series: [{ type: "bar", barMaxWidth: 26, itemStyle: { color: COMPONENT_COLORS.moisture }, data: rows.map((x) => x.c.proximate.ar!.moisture!.value) }],
      };
    },
  },
  {
    id: "ash-vm",
    title: "Ash vs volatile matter",
    kind: "Scatter",
    description: "Dry-basis ash against dry ash-free volatile matter.",
    build: (runs) => {
      const rows = bio(runs);
      if (rows.length < 2) return null;
      return {
        tooltip: {
          trigger: "item",
          formatter: (p: { data: [number, number, string] }) => `${p.data[2]}<br/>VM ${p.data[0].toFixed(2)} wt% daf · Ash ${p.data[1].toFixed(2)} wt% db`,
        },
        grid: { left: 52, right: 16, top: 24, bottom: 40 },
        xAxis: { type: "value", name: "VM (wt% daf)", nameLocation: "middle", nameGap: 26, scale: true },
        yAxis: { type: "value", name: "Ash (wt% db)", nameLocation: "middle", nameGap: 36, scale: true },
        series: [
          {
            type: "scatter",
            symbolSize: 9,
            itemStyle: { color: COMPONENT_COLORS.ash },
            data: rows.map((x) => [x.c.proximate.daf!.volatile_matter!.value, x.c.proximate.db!.ash!.value, label(x.run)]),
          },
        ],
      };
    },
  },
  {
    id: "elements",
    title: "Elemental composition (dry ash-free)",
    kind: "Grouped bar",
    description: "C, H, O, N, S per run with an ultimate analysis.",
    build: (runs) => {
      const rows = bio(runs).filter((x) => x.c.ultimate.daf);
      if (rows.length === 0) return null;
      const els = ["carbon", "hydrogen", "oxygen", "nitrogen", "sulfur"].filter((k) => rows.some((x) => x.c.ultimate.daf?.[k]));
      const sym: Record<string, string> = { carbon: "C", hydrogen: "H", oxygen: "O", nitrogen: "N", sulfur: "S" };
      return {
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: unknown) => (v == null ? "not reported" : `${Number(v).toFixed(2)} wt%`) },
        legend: { top: 0, right: 0 },
        grid: { left: 48, right: 16, top: 30, bottom: 56 },
        xAxis: { type: "category", data: rows.map((x) => label(x.run)), axisLabel: { rotate: 25, width: 90, overflow: "truncate" } },
        yAxis: { type: "value", name: "wt% (daf)" },
        series: els.map((k) => ({
          name: sym[k],
          type: "bar",
          barMaxWidth: 12,
          itemStyle: { color: COMPONENT_COLORS[k] },
          data: rows.map((x) => x.c.ultimate.daf?.[k]?.value ?? null),
        })),
      };
    },
  },
];

export function buildCharts(runs: RunOut[]) {
  return CHARTS.map((spec) => ({ spec, option: spec.build(runs) })).filter(
    (x): x is { spec: ChartSpec; option: EChartsCoreOption } => x.option !== null,
  );
}
