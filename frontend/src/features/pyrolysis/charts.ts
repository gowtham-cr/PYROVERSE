import type { EChartsCoreOption } from "echarts/core";
import type { PyrolysisOut } from "../../api/client";
import { PRODUCT_LABEL } from "./model";

export const PRODUCT_COLORS: Record<string, string> = {
  wood: "#94A3B8",
  gas: "#56B4E9",
  tar: "#E69F00",
  char: "#CC79A7",
};
const TEMP_COLOR = "#2EC4A0";

/** Mass fractions of the reactive (dry ash-free) feed and the temperature along the programme. */
export function yieldsOverTimeOption(r: PyrolysisOut): EChartsCoreOption {
  const s = r.series;
  const line = (key: "wood" | "gas" | "tar" | "char") => ({
    name: PRODUCT_LABEL[key],
    type: "line",
    showSymbol: false,
    lineStyle: { width: 2, color: PRODUCT_COLORS[key] },
    itemStyle: { color: PRODUCT_COLORS[key] },
    data: s.t_min.map((t, i) => [t, s[key][i]]),
  });
  return {
    tooltip: {
      trigger: "axis",
      valueFormatter: (v: unknown) => (typeof v === "number" ? v.toFixed(3) : String(v)),
    },
    legend: { top: 0, right: 0 },
    grid: { left: 64, right: 64, top: 34, bottom: 40 },
    xAxis: { type: "value", name: "min", nameLocation: "end", nameGap: 6 },
    yAxis: [
      { type: "value", min: 0, max: 1, name: "kg/kg daf", nameLocation: "middle", nameGap: 40 },
      { type: "value", name: "°C", nameLocation: "middle", nameGap: 44, splitLine: { show: false } },
    ],
    series: [
      line("wood"),
      line("gas"),
      line("tar"),
      line("char"),
      {
        name: "Temperature",
        type: "line",
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { width: 1.5, type: "dashed", color: TEMP_COLOR },
        itemStyle: { color: TEMP_COLOR },
        data: s.t_min.map((t, i) => [t, s.temperature_c[i]]),
      },
    ],
  };
}
