import type { EChartsCoreOption } from "echarts/core";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { echarts } from "./echarts";

export function Chart({ option, height = 260, label }: { option: EChartsCoreOption; height?: number; label: string }) {
  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full">
      <ReactEChartsCore
        echarts={echarts}
        option={option}
        theme="pyroverse"
        notMerge
        opts={{ renderer: "svg" }}
        style={{ height: "100%", width: "100%" }}
      />
    </div>
  );
}

/** Shared grid margins so axes line up across panels. */
export const GRID = { left: 52, right: 16, top: 28, bottom: 40, containLabel: false };
