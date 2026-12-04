/**
 * Chart chrome colours. They mirror the theme tokens in src/theme/theme.css because ECharts cannot read CSS
 * variables. Data colours (series, components, streams) live with the data, not here.
 */
export const CHART_CHROME = {
  /** Axis lines and ticks. */
  axis: "#2c3f5e",
  /** Split lines. */
  grid: "#16243b",
  /** Secondary text: axis labels, data labels, legends (token text-secondary). */
  text: "#93a6c3",
  /** Primary text on charts: titles, Sankey node labels, marker lines that must stand out. */
  strong: "#d3e1f5",
  /** Quiet reference lines, e.g. ± interval bands (token border-strong). */
  muted: "#5f7699",
};
