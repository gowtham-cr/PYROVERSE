/**
 * ECharts setup: tree-shaken modules and the single PYROVERSE dark theme.
 * Every chart in the app uses this theme so styling stays consistent.
 */
import { BarChart, LineChart, PieChart, SankeyChart, ScatterChart } from "echarts/charts";
import {
  DatasetComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TitleComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  SankeyChart,
  ScatterChart,
  DatasetComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TitleComponent,
  TooltipComponent,
  SVGRenderer,
]);

/** Okabe–Ito palette, blue lightened for dark backgrounds; colour-blind safe. */
export const SERIES_COLORS = ["#56B4E9", "#E69F00", "#2EC4A0", "#F0E442", "#5AA9E6", "#D55E00", "#CC79A7", "#B0BEC5"];

/** Fixed colours for composition components across every chart. */
export const COMPONENT_COLORS: Record<string, string> = {
  moisture: "#56B4E9",
  volatile_matter: "#E69F00",
  fixed_carbon: "#94A3B8",
  ash: "#CC79A7",
  carbon: "#94A3B8",
  hydrogen: "#56B4E9",
  oxygen: "#E69F00",
  nitrogen: "#2EC4A0",
  sulfur: "#F0E442",
};

const AXIS = "#3a4659";
const TEXT = "#94a3b8";
const MONO = "JetBrains Mono Variable, ui-monospace, monospace";

echarts.registerTheme("pyroverse", {
  color: SERIES_COLORS,
  backgroundColor: "transparent",
  textStyle: { color: TEXT, fontFamily: MONO, fontSize: 11 },
  title: { textStyle: { color: "#e8eef6", fontSize: 12 } },
  legend: { textStyle: { color: TEXT, fontSize: 11 }, itemWidth: 12, itemHeight: 8, icon: "rect" },
  tooltip: {
    backgroundColor: "#111a29",
    borderColor: "#64748b",
    borderWidth: 1,
    textStyle: { color: "#e8eef6", fontFamily: MONO, fontSize: 11 },
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: AXIS } },
    axisTick: { lineStyle: { color: AXIS } },
    axisLabel: { color: TEXT },
    splitLine: { show: false },
    nameTextStyle: { color: TEXT },
  },
  valueAxis: {
    axisLine: { show: true, lineStyle: { color: AXIS } },
    axisTick: { show: true, lineStyle: { color: AXIS } },
    axisLabel: { color: TEXT },
    splitLine: { lineStyle: { color: "#1a2535", type: "dashed" } },
    nameTextStyle: { color: TEXT },
  },
});

export { echarts };
