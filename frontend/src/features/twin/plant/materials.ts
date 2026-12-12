/**
 * Shared materials of the Digital Twin plant: created once per scene and disposed with it, so 16 pieces of equipment
 * cost a handful of shader programs. Equipment outside the route swaps every material for one ghost material.
 */
import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { NO_TEMPERATURE, temperatureColor } from "../twinModel";

export interface PlantMats {
  /** Bright stainless (flanges, shafts, nozzles). */
  steel: THREE.MeshStandardMaterial;
  /** Equipment body paint (dark industrial blue). */
  paint: THREE.MeshStandardMaterial;
  /** Structural steel (legs, frames, supports). */
  dark: THREE.MeshStandardMaterial;
  /** Aluminium insulation cladding of hot vessels. */
  cladding: THREE.MeshStandardMaterial;
  /** Refractory lining. */
  refractory: THREE.MeshStandardMaterial;
  /** Safety yellow (hand rails, guards). */
  yellow: THREE.MeshStandardMaterial;
  /** Transparent vessel walls (blue glass). */
  glass: THREE.MeshPhysicalMaterial;
  concrete: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  /** Electric-blue accent light strips. */
  led: THREE.MeshBasicMaterial;
}

export function createMats(accent: string, accent2: string): PlantMats {
  const double = THREE.DoubleSide;
  return {
    steel: new THREE.MeshStandardMaterial({ color: "#aab6c6", metalness: 0.9, roughness: 0.28 }),
    paint: new THREE.MeshStandardMaterial({ color: "#3a5d8c", metalness: 0.45, roughness: 0.4, side: double }),
    dark: new THREE.MeshStandardMaterial({ color: "#2a3a52", metalness: 0.6, roughness: 0.48 }),
    cladding: new THREE.MeshStandardMaterial({ color: "#8fa0b6", metalness: 0.8, roughness: 0.34, side: double }),
    refractory: new THREE.MeshStandardMaterial({ color: "#5b5450", metalness: 0.05, roughness: 0.95, side: double }),
    yellow: new THREE.MeshStandardMaterial({ color: "#d9a600", metalness: 0.3, roughness: 0.5 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: accent,
      metalness: 0.1,
      roughness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      side: double,
      envMapIntensity: 1.4,
    }),
    concrete: new THREE.MeshStandardMaterial({ color: "#1d2b42", metalness: 0.15, roughness: 0.85 }),
    rubber: new THREE.MeshStandardMaterial({ color: "#11161f", metalness: 0.1, roughness: 0.9 }),
    led: new THREE.MeshBasicMaterial({ color: accent2, toneMapped: false }),
  };
}

/** Every material of an inactive piece of equipment: one translucent blue ghost. */
export function ghostMats(ghost: THREE.MeshStandardMaterial, ghostGlass: THREE.MeshPhysicalMaterial, ghostLine: THREE.MeshBasicMaterial): PlantMats {
  return {
    steel: ghost,
    paint: ghost,
    dark: ghost,
    cladding: ghost,
    refractory: ghost,
    yellow: ghost,
    glass: ghostGlass,
    concrete: ghost,
    rubber: ghost,
    led: ghostLine,
  };
}

export interface SceneMats {
  live: PlantMats;
  ghost: PlantMats;
  /** Floor and pads. */
  floor: THREE.MeshStandardMaterial;
  /** Soft contact shadow under equipment (used when shadow maps are off). */
  blob: THREE.MeshBasicMaterial;
  /** Additive glow of hot process volumes. */
  glowTexture: THREE.Texture;
}

function radialTexture(inner: string, outer: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function useSceneMats(accent: string, accent2: string): SceneMats {
  const mats = useMemo<SceneMats>(() => {
    const live = createMats(accent, accent2);
    const ghost = ghostMats(
      new THREE.MeshStandardMaterial({ color: "#1d3352", metalness: 0.3, roughness: 0.6, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
      new THREE.MeshPhysicalMaterial({ color: "#1d3352", transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: "#2a4670", transparent: true, opacity: 0.5, toneMapped: false }),
    );
    return {
      live,
      ghost,
      floor: new THREE.MeshStandardMaterial({ color: "#0b1526", metalness: 0.35, roughness: 0.5 }),
      blob: new THREE.MeshBasicMaterial({ map: radialTexture("rgba(0,0,0,0.75)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false }),
      glowTexture: radialTexture("rgba(255,255,255,0.9)", "rgba(255,255,255,0)"),
    };
  }, [accent, accent2]);
  useEffect(
    () => () => {
      const seen = new Set<THREE.Material>();
      for (const set of [mats.live, mats.ghost]) for (const m of Object.values(set)) seen.add(m);
      seen.add(mats.floor);
      seen.add(mats.blob);
      for (const m of seen) m.dispose();
      mats.blob.map?.dispose();
      mats.glowTexture.dispose();
    },
    [mats],
  );
  return mats;
}

/**
 * Material of a unit's process volume (bed, vortex, heater elements): the unit's computed outlet temperature on the
 * fixed inferno scale (D-DT-2, D-DT-4), or neutral grey without a temperature. Emissive, so hot units glow.
 */
export function useHotMaterial(t: number | null, scale: readonly [number, number], opacity = 0.62) {
  const mat = useMemo(
    () => new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.6, metalness: 0, side: THREE.DoubleSide }),
    [],
  );
  useEffect(() => () => mat.dispose(), [mat]);
  const invalidate = useThree((st) => st.invalidate);
  const color = temperatureColor(t, scale);
  // Glow grows with temperature; a unit without a computed temperature does not glow.
  const glow = t === null || !Number.isFinite(t) ? 0.05 : 0.25 + 1.1 * Math.min(1, Math.max(0, (t - scale[0]) / (scale[1] - scale[0])));
  useLayoutEffect(() => {
    mat.color.set(color);
    mat.emissive.set(color === NO_TEMPERATURE ? "#1a2638" : color);
    mat.emissiveIntensity = glow;
    mat.opacity = opacity;
    invalidate();
  }, [mat, color, glow, opacity, invalidate]);
  return { mat, color, glow };
}
