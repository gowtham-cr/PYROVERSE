/**
 * Chart builders for biomass results. Each returns null when its data is not
 * present, so pages only show charts that the results actually support.
 */
import type { EChartsCoreOption } from "echarts/core";
import type { CharacterizationOut } from "../../api/client";
import { CHART_CHROME } from "../../charts/chrome";
import { COMPONENT_COLORS } from "../../charts/echarts";
import { BASIS_LABEL, COMPONENT_LABEL } from "./model";

const PROX_ORDER = ["moisture", "volatile_matter", "fixed_carbon", "ash"];
const ULT_ORDER = ["carbon", "hydrogen", "oxygen", "nitrogen", "sulfur", "ash"];
const pctFmt = (v: unknown) => `${Number(v).toFixed(2)} wt%`;

export function proximateByBasisOption(r: CharacterizationOut): EChartsCoreOption | null {
  const bases = ["ar", "db", "daf"].filter((b) => r.proximate[b]);
  if (bases.length === 0) return null;
  return {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: pctFmt },
    legend: { top: 0, right: 0 },
    grid: { left: 92, right: 16, top: 30, bottom: 34 },
    xAxis: { type: "value", max: 100, name: "wt%", nameLocation: "end", nameGap: 6 },
    yAxis: { type: "category", data: bases.map((b) => BASIS_LABEL[b]), inverse: true },
    series: PROX_ORDER.filter((c) => bases.some((b) => r.proximate[b]?.[c])).map((c) => ({
      name: COMPONENT_LABEL[c],
      type: "bar",
      stack: "total",
      barWidth: 16,
      itemStyle: { color: COMPONENT_COLORS[c] },
      data: bases.map((b) => r.proximate[b]?.[c]?.value ?? 0),
    })),
  };
}

export function ultimateOption(r: CharacterizationOut): EChartsCoreOption | null {
  const db = r.ultimate["db"];
  if (!db) return null;
  const keys = ULT_ORDER.filter((k) => db[k]);
  return {
    tooltip: { trigger: "item", valueFormatter: pctFmt },
    grid: { left: 44, right: 16, top: 24, bottom: 34 },
    xAxis: { type: "category", data: keys.map((k) => (k === "ash" ? "Ash" : COMPONENT_LABEL[k])) },
    yAxis: { type: "value", name: "wt% (dry)", nameGap: 10 },
    series: [
      {
        type: "bar",
        barWidth: 22,
        data: keys.map((k) => ({
          value: db[k]!.value,
          itemStyle: { color: COMPONENT_COLORS[k] },
        })),
        label: { show: true, position: "top", color: CHART_CHROME.text, fontSize: 10, formatter: (p: { value: number }) => p.value.toFixed(1) },
      },
    ],
  };
}

export interface VkPoint {
  name: string;
  hc: number;
  oc: number;
  current?: boolean;
}

export function vanKrevelenOption(points: VkPoint[]): EChartsCoreOption | null {
  if (points.length === 0) return null;
  const saved = points.filter((p) => !p.current);
  const current = points.filter((p) => p.current);
  const fmt = (p: { data: [number, number, string] }) =>
    `${p.data[2]}<br/>O/C ${p.data[0].toFixed(3)} · H/C ${p.data[1].toFixed(3)}`;
  return {
    tooltip: { trigger: "item", formatter: fmt },
    legend: { top: 0, right: 0 },
    grid: { left: 52, right: 16, top: 30, bottom: 40 },
    xAxis: { type: "value", name: "O/C (mol/mol)", nameLocation: "middle", nameGap: 26, scale: true },
    yAxis: { type: "value", name: "H/C (mol/mol)", nameLocation: "middle", nameGap: 36, scale: true },
    series: [
      {
        name: "Saved runs",
        type: "scatter",
        symbolSize: 8,
        itemStyle: { color: "#56B4E9", opacity: 0.85 },
        data: saved.map((p) => [p.oc, p.hc, p.name]),
      },
      {
        name: "Current sample",
        type: "scatter",
        symbol: "diamond",
        symbolSize: 13,
        itemStyle: { color: "#10b981", borderColor: CHART_CHROME.strong, borderWidth: 1 },
        data: current.map((p) => [p.oc, p.hc, p.name]),
      },
    ],
  };
}

export function vkPointFrom(name: string, r: CharacterizationOut, current = false): VkPoint | null {
  const hc = r.atomic_ratios["H/C"]?.value;
  const oc = r.atomic_ratios["O/C"]?.value;
  if (hc === undefined || oc === undefined) return null;
  return { name, hc, oc, current };
}
