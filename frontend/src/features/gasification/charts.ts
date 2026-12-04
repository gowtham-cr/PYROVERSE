import type { EChartsCoreOption } from "echarts/core";
import type { GasificationOut } from "../../api/client";
import { CHART_CHROME } from "../../charts/chrome";
import { SPECIES_LABEL } from "./model";

export const SPECIES_COLORS: Record<string, string> = { H2: "#56B4E9", CO: "#E69F00", CO2: "#94A3B8", CH4: "#CC79A7" };
const CONV_COLOR = "#2EC4A0";

/** Equilibrium dry-gas composition and carbon conversion versus temperature (same feed and agent). */
export function compositionVsTemperatureOption(r: GasificationOut): EChartsCoreOption {
  const s = r.sweep;
  const t = s.temperature_c ?? [];
  const species = ["H2", "CO", "CO2", "CH4"].map((k) => ({
    name: `${SPECIES_LABEL[k]} (dry)`,
    type: "line",
    showSymbol: false,
    lineStyle: { width: 2, color: SPECIES_COLORS[k] },
    itemStyle: { color: SPECIES_COLORS[k] },
    data: t.map((x, i) => [x, 100 * (s[k]?.[i] ?? 0)]),
  }));
  return {
    tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? v.toFixed(2) : String(v)) },
    legend: { top: 0, right: 0 },
    grid: { left: 64, right: 64, top: 34, bottom: 40 },
    xAxis: { type: "value", name: "°C", nameLocation: "end", nameGap: 6, min: t[0], max: t[t.length - 1] },
    yAxis: [
      { type: "value", min: 0, name: "mol% (dry)", nameLocation: "middle", nameGap: 40 },
      { type: "value", min: 0, max: 100, name: "carbon conversion %", nameLocation: "middle", nameGap: 40, splitLine: { show: false } },
    ],
    series: [
      ...species.map((sp, i) =>
        i === 0
          ? {
              ...sp,
              markLine: {
                symbol: "none",
                label: { formatter: "operating T" },
                lineStyle: { type: "dashed", color: CHART_CHROME.strong },
                data: [{ xAxis: r.temperature_c.value }],
              },
            }
          : sp,
      ),
      {
        name: "Carbon conversion",
        type: "line",
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { width: 1.5, type: "dashed", color: CONV_COLOR },
        itemStyle: { color: CONV_COLOR },
        data: t.map((x, i) => [x, 100 * (s.carbon_conversion?.[i] ?? 0)]),
      },
    ],
  };
}
