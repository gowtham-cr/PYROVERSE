/**
 * Theme colour tokens at runtime, for renderers that cannot read CSS variables (three.js materials, canvas
 * textures). theme.css stays the single source of truth; the fallbacks only apply outside a browser.
 */
export function tokenColor(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim() || fallback;
}

/** Colours shared by the 3D scenes (process diagram and Digital Twin). */
export function scenePalette() {
  return {
    base: tokenColor("base", "#03060c"),
    panel: tokenColor("panel", "#070e1b"),
    accent: tokenColor("accent", "#3d9dff"),
    accent2: tokenColor("accent-2", "#22d3ee"),
    muted: tokenColor("border-strong", "#5f7699"),
    border: tokenColor("border", "#16243b"),
    /** Major grid lines: accent, darkened towards the floor. */
    section: "#1d4f8f",
  };
}
export type ScenePalette = ReturnType<typeof scenePalette>;
