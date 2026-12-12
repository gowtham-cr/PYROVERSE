/**
 * Conceptual downdraft gasifier geometry (not to scale, no simulation data), shared by the 3D scenes: the Digital
 * Twin plant draws R-301 with this lining profile and zone outline, the process flow diagram its gasifier.
 * Zone colours identify zones; they do not encode temperature.
 *
 * The stand-alone conceptual gasifier view that used this module was replaced by the plant view on 2026-12-05
 * (D-DT-12): with no run selected, the twin now shows the whole plant, R-301 included, with its zones.
 */
export type ZoneKey = "drying" | "pyrolysis" | "oxidation" | "reduction";

export const ZONES: { key: ZoneKey; label: string; y0: number; y1: number; color: string }[] = [
  { key: "reduction", label: "Reduction", y0: 0.75, y1: 1.85, color: "#10b981" },
  { key: "oxidation", label: "Oxidation", y0: 1.85, y1: 2.35, color: "#f59e0b" },
  { key: "pyrolysis", label: "Pyrolysis", y0: 2.35, y1: 3.15, color: "#a78bfa" },
  { key: "drying", label: "Drying", y0: 3.15, y1: 3.95, color: "#38bdf8" },
];

/** Inner radius of the vessel as a function of height (throat at y ≈ 2.0–2.2). */
export function innerRadius(y: number): number {
  if (y <= 1.6) return 1.0;
  if (y <= 1.9) return 1.0 - ((y - 1.6) / 0.3) * 0.45;
  if (y <= 2.2) return 0.55;
  if (y <= 2.6) return 0.55 + ((y - 2.2) / 0.4) * 0.45;
  return 1.0;
}
