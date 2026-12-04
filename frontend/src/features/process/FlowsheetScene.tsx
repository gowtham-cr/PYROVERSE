/**
 * 3D process flow diagram of the integrated flowsheet (M3): glass equipment on a plant floor, glass pipelines routed
 * nozzle to nozzle, and light pulses that show the flow direction. Conceptual layout, not to scale; pulse speed
 * carries no meaning. The only numbers shown are those of the last solve (FlowsheetOut), never estimates.
 *
 * Cost: one canvas, no shadow maps, no post-processing. Glass and glow are cheap shaders; the render loop runs
 * continuously only while flow animation is on and the canvas is on screen, otherwise frames are drawn on demand.
 */
import { Grid, Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type ComponentRef, memo, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { FlowsheetOut } from "../../api/client";
import { fmt } from "../../components/ui/Readout";
import { type ScenePalette, scenePalette } from "../../theme/tokens";
import { innerRadius } from "../twin/ReactorScene";
import type { Route } from "./flowsheetModel";
import { ROUTE_UNITS } from "./flowsheetModel";
import {
  labelAnchor,
  type PfdTarget,
  type PfdUnit,
  type Pipe,
  PIPES,
  pipeInRoute,
  pipeStream,
  STREAM_COLOR,
  TERMINALS,
  terminalInRoute,
  terminalY,
  trimPolyline,
  type UnitShape,
  unitAriaLabel,
  unitById,
  UNITS,
  type ViewCommand,
  type ViewPreset,
} from "./pfd";
import { prefersReducedMotion } from "./webgl";

type Controls = ComponentRef<typeof OrbitControls>;
type Uniform<T> = { value: T };

// ---- Theme ---------------------------------------------------------------------------------------------------------

// Chrome colours come from the theme tokens (theme.css), read once per scene, so the 3D view follows the design system.
type Palette = ScenePalette;

// ---- Shaders -------------------------------------------------------------------------------------------------------

const VIEW_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec2 vUv;
varying float vY;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vUv = uv;
  vY = (modelMatrix * vec4(position, 1.0)).y;
  gl_Position = projectionMatrix * mv;
}`;

/** Glass: faint body tint lit from above, bright fresnel rim; `uScan` adds slow scan bands on the selected unit. */
const GLASS_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform vec3 uRim;
uniform float uOpacity;
uniform float uHi;
uniform float uScan;
uniform float uTime;
varying vec3 vN;
varying vec3 vV;
varying float vY;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  float f = pow(1.0 - clamp(abs(dot(n, normalize(vV))), 0.0, 1.0), 2.4);
  float sky = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  float scan = uScan * smoothstep(0.93, 1.0, sin(vY * 7.0 - uTime * 1.8));
  vec3 col = uTint * (0.16 + 0.3 * sky + 0.25 * uHi) + uRim * f * (1.0 + 0.9 * uHi) + uRim * scan * 0.5;
  float a = uOpacity + f * (0.42 + 0.35 * uHi) + scan * 0.18;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
  #include <colorspace_fragment>
}`;

/**
 * Pipe core: the stream colour, with travelling pulses whose bright head leads (so they read as direction) when
 * `uFlow` is 1. `uDash` cuts a static dash pattern for streams of unmodelled units.
 */
const CORE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uLen;
uniform float uFlow;
uniform float uActive;
uniform float uHi;
uniform float uDash;
varying vec3 vN;
varying vec3 vV;
varying vec2 vUv;
void main() {
  float s = vUv.x * uLen;
  if (uDash > 0.5 && fract(s / 0.32) > 0.55) discard;
  float ph = fract((s - uTime * 0.85) / 1.15);
  float pulse = pow(ph, 7.0) * uFlow;
  float f = 1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float body = mix(0.22, 0.7, uActive) + 0.45 * uHi;
  vec3 col = uColor * (body * (1.0 - 0.35 * f)) + uColor * pulse * 1.6 + vec3(pulse * 0.45);
  float a = mix(0.35, 1.0, uActive);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

function glassMaterial(time: Uniform<number>) {
  return new THREE.ShaderMaterial({
    vertexShader: VIEW_VERT,
    fragmentShader: GLASS_FRAG,
    uniforms: {
      uTint: { value: new THREE.Color() },
      uRim: { value: new THREE.Color() },
      uOpacity: { value: 0.06 },
      uHi: { value: 0 },
      uScan: { value: 0 },
      uTime: time,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// ---- Shared resources ----------------------------------------------------------------------------------------------

/** Soft radial blob drawn under equipment as a contact shadow (one small canvas texture for the whole scene). */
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

interface Shared {
  time: Uniform<number>;
  steel: THREE.MeshStandardMaterial;
  pad: THREE.MeshStandardMaterial;
  shadow: THREE.MeshBasicMaterial;
  palette: Palette;
}

function useShared(): Shared {
  const shared = useMemo<Shared>(() => {
    const palette = scenePalette();
    return {
      time: { value: 0 },
      palette,
      steel: new THREE.MeshStandardMaterial({ color: "#2b3d58", metalness: 0.55, roughness: 0.42, emissive: "#081426" }),
      pad: new THREE.MeshStandardMaterial({ color: "#0a1424", metalness: 0.4, roughness: 0.6 }),
      shadow: new THREE.MeshBasicMaterial({ map: radialTexture("rgba(0,0,0,0.85)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false }),
    };
  }, []);
  useEffect(
    () => () => {
      shared.steel.dispose();
      shared.pad.dispose();
      shared.shadow.map?.dispose();
      shared.shadow.dispose();
    },
    [shared],
  );
  return shared;
}

// ---- Equipment -----------------------------------------------------------------------------------------------------

interface UnitMats {
  shell: THREE.ShaderMaterial;
  inner: THREE.ShaderMaterial;
  rim: THREE.MeshBasicMaterial;
  steel: THREE.MeshStandardMaterial;
}

/** Plan-view radius of each equipment type: pad, contact shadow and selection ring. */
const FOOTPRINT: Record<UnitShape, number> = {
  hopper: 1.05,
  splitter: 0.6,
  kiln: 1.8,
  cyclone: 0.8,
  screw: 1.05,
  exchanger: 1.45,
  tank: 0.8,
  combustor: 0.95,
  gasifier: 1.1,
};

const H = Math.PI / 2;

/** Glowing flange ring. Vertical axis by default; `axis="x"` for horizontal vessels. */
function Rim({ m, r, at, axis = "y", tube = 0.012 }: { m: UnitMats; r: number; at: [number, number, number]; axis?: "x" | "y" | "z"; tube?: number }) {
  const rot: [number, number, number] = axis === "y" ? [H, 0, 0] : axis === "x" ? [0, H, 0] : [0, 0, 0];
  return (
    <mesh material={m.rim} position={at} rotation={rot} raycast={() => null}>
      <torusGeometry args={[r, tube, 6, 56]} />
    </mesh>
  );
}

function Glass({ m, inner = false, at, rot, scale, children }: { m: UnitMats; inner?: boolean; at: [number, number, number]; rot?: [number, number, number]; scale?: [number, number, number]; children: ReactNode }) {
  return (
    <mesh material={inner ? m.inner : m.shell} position={at} rotation={rot} scale={scale}>
      {children}
    </mesh>
  );
}

function Steel({ m, at, rot, children }: { m: UnitMats; at: [number, number, number]; rot?: [number, number, number]; children: ReactNode }) {
  return (
    <mesh material={m.steel} position={at} rotation={rot}>
      {children}
    </mesh>
  );
}

function Legs({ m, r, h, n = 4, offset = Math.PI / 4 }: { m: UnitMats; r: number; h: number; n?: number; offset?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const a = offset + (i / n) * Math.PI * 2;
        return (
          <Steel key={i} m={m} at={[Math.cos(a) * r, h / 2, Math.sin(a) * r]}>
            <boxGeometry args={[0.07, h, 0.07]} />
          </Steel>
        );
      })}
    </>
  );
}

/** Spinning internals (kiln drum, cyclone vortex, screw flight): turn only while flow animation runs. */
function Spin({ axis, speed, on, children }: { axis: "x" | "y"; speed: number; on: boolean; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (!on || !ref.current) return;
    ref.current.rotation[axis] += Math.min(dt, 0.05) * speed;
  });
  return <group ref={ref}>{children}</group>;
}

/** Helix tube (cyclone vortex, screw flight) along y, from y0 to y1, radius r0 → r1. */
function useHelix(y0: number, y1: number, r0: number, r1: number, turns: number, tube: number) {
  return useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const n = Math.round(turns * 40);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = t * turns * Math.PI * 2;
      const r = r0 + (r1 - r0) * t;
      pts.push(new THREE.Vector3(Math.cos(a) * r, y0 + (y1 - y0) * t, Math.sin(a) * r));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, tube, 5, false);
  }, [y0, y1, r0, r1, turns, tube]);
}

function Hopper({ m }: { m: UnitMats }) {
  return (
    <group>
      <Glass m={m} at={[0, 0.85, 0]}>
        <cylinderGeometry args={[0.5, 0.5, 0.9, 40]} />
      </Glass>
      <Glass m={m} at={[0, 1.775, 0]}>
        <cylinderGeometry args={[0.95, 0.5, 0.95, 40, 1, true]} />
      </Glass>
      <Glass m={m} at={[0, 2.4, 0]}>
        <cylinderGeometry args={[0.95, 0.95, 0.3, 40, 1, true]} />
      </Glass>
      <Rim m={m} r={0.5} at={[0, 0.4, 0]} />
      <Rim m={m} r={0.5} at={[0, 1.3, 0]} />
      <Rim m={m} r={0.95} at={[0, 2.25, 0]} />
      <Rim m={m} r={0.95} at={[0, 2.55, 0]} tube={0.016} />
      <Steel m={m} at={[0, 1.55, 0]}>
        <cylinderGeometry args={[0.035, 0.035, 2.1, 8]} />
      </Steel>
      <Steel m={m} at={[0, 2.72, 0]}>
        <boxGeometry args={[0.32, 0.26, 0.32]} />
      </Steel>
      {[0.85, 1.5].map((y) => (
        <Steel key={y} m={m} at={[0, y, 0]} rot={[0, y, 0]}>
          <boxGeometry args={[y > 1 ? 1.0 : 0.7, 0.04, 0.08]} />
        </Steel>
      ))}
      <Legs m={m} r={0.38} h={0.4} />
    </group>
  );
}

function Splitter({ m }: { m: UnitMats }) {
  const box = useMemo(() => new THREE.BoxGeometry(0.62, 0.7, 0.62), []);
  const edges = useMemo(() => new THREE.EdgesGeometry(box), [box]);
  return (
    <group>
      <mesh material={m.shell} geometry={box} position={[0, 0.9, 0]} />
      <lineSegments geometry={edges} material={m.rim} position={[0, 0.9, 0]} raycast={() => null} />
      <Steel m={m} at={[0, 0.9, 0]} rot={[0, 0, 0.62]}>
        <boxGeometry args={[0.035, 0.6, 0.54]} />
      </Steel>
      <Glass m={m} at={[0, 1.4, 0]}>
        <cylinderGeometry args={[0.12, 0.3, 0.3, 24]} />
      </Glass>
      <Steel m={m} at={[0, 1.66, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.22, 16]} />
      </Steel>
      <Steel m={m} at={[0, 0.28, 0]}>
        <cylinderGeometry args={[0.07, 0.07, 0.55, 12]} />
      </Steel>
    </group>
  );
}

function Kiln({ m, spin }: { m: UnitMats; spin: boolean }) {
  const hood = useMemo(() => new THREE.BoxGeometry(0.3, 0.95, 0.95), []);
  const hoodEdges = useMemo(() => new THREE.EdgesGeometry(hood), [hood]);
  return (
    <group>
      <Glass m={m} at={[0, 1.05, 0]} rot={[0, 0, H]}>
        <cylinderGeometry args={[0.62, 0.62, 1.7, 48, 1, true]} />
      </Glass>
      <Rim m={m} r={0.62} at={[-0.85, 1.05, 0]} axis="x" tube={0.016} />
      <Rim m={m} r={0.62} at={[0.85, 1.05, 0]} axis="x" tube={0.016} />
      <Rim m={m} r={0.62} at={[0, 1.05, 0]} axis="x" />
      <group position={[0, 1.05, 0]}>
        <Spin axis="x" speed={0.5} on={spin}>
          <Glass m={m} inner at={[0, 0, 0]} rot={[0, 0, H]}>
            <cylinderGeometry args={[0.42, 0.42, 2.7, 36, 1, true]} />
          </Glass>
          {Array.from({ length: 6 }, (_, i) => {
            const a = (i / 6) * Math.PI * 2;
            return (
              <Steel key={i} m={m} at={[0, Math.cos(a) * 0.36, Math.sin(a) * 0.36]} rot={[a, 0, 0]}>
                <boxGeometry args={[2.5, 0.025, 0.09]} />
              </Steel>
            );
          })}
          {[-1.02, 1.02].map((x) => (
            <Steel key={x} m={m} at={[x, 0, 0]} rot={[0, H, 0]}>
              <torusGeometry args={[0.46, 0.045, 8, 40]} />
            </Steel>
          ))}
        </Spin>
      </group>
      {[-1.35, 1.35].map((x) => (
        <group key={x} position={[x, 1.0, 0]}>
          <mesh material={m.shell} geometry={hood} />
          <lineSegments geometry={hoodEdges} material={m.rim} raycast={() => null} />
        </group>
      ))}
      {[-1.02, 1.02].map((x) => (
        <group key={x}>
          {[-0.3, 0.3].map((z) => (
            <Steel key={z} m={m} at={[x, 0.56, z]} rot={[0, 0, H]}>
              <cylinderGeometry args={[0.08, 0.08, 0.2, 14]} />
            </Steel>
          ))}
          <Steel m={m} at={[x, 0.24, 0]}>
            <boxGeometry args={[0.32, 0.48, 0.92]} />
          </Steel>
        </group>
      ))}
      {[-0.5, 0.5].map((x) => (
        <Steel key={x} m={m} at={[x, 0.22, 0]}>
          <boxGeometry args={[0.12, 0.44, 1.1]} />
        </Steel>
      ))}
    </group>
  );
}

function Cyclone({ m, spin }: { m: UnitMats; spin: boolean }) {
  const vortex = useHelix(2.75, 1.1, 0.44, 0.1, 4.5, 0.012);
  return (
    <group>
      <Glass m={m} at={[0, 2.45, 0]}>
        <cylinderGeometry args={[0.55, 0.55, 0.9, 40]} />
      </Glass>
      <Glass m={m} at={[0, 1.475, 0]}>
        <cylinderGeometry args={[0.55, 0.13, 1.05, 40, 1, true]} />
      </Glass>
      <Glass m={m} inner at={[0, 2.775, 0]}>
        <cylinderGeometry args={[0.17, 0.17, 0.85, 24, 1, true]} />
      </Glass>
      <Glass m={m} at={[-0.5, 2.35, 0]}>
        <boxGeometry args={[0.24, 0.36, 0.26]} />
      </Glass>
      <Steel m={m} at={[0, 0.87, 0]}>
        <cylinderGeometry args={[0.1, 0.1, 0.16, 14]} />
      </Steel>
      <Rim m={m} r={0.55} at={[0, 2.9, 0]} tube={0.016} />
      <Rim m={m} r={0.55} at={[0, 2.0, 0]} />
      <Rim m={m} r={0.13} at={[0, 0.95, 0]} />
      <Rim m={m} r={0.17} at={[0, 3.2, 0]} />
      <Spin axis="y" speed={-2.2} on={spin}>
        <mesh geometry={vortex} material={m.rim} raycast={() => null} />
      </Spin>
      <Steel m={m} at={[0, 1.9, 0]} rot={[H, 0, 0]}>
        <torusGeometry args={[0.62, 0.035, 6, 40]} />
      </Steel>
      <Legs m={m} r={0.62} h={1.9} />
    </group>
  );
}

function Screw({ m, spin }: { m: UnitMats; spin: boolean }) {
  const flight = useHelix(-0.76, 0.76, 0.22, 0.22, 6, 0.018);
  return (
    <group>
      <Glass m={m} at={[0, 0.5, 0]} rot={[0, 0, H]}>
        <cylinderGeometry args={[0.3, 0.3, 1.6, 32]} />
      </Glass>
      <Rim m={m} r={0.3} at={[-0.8, 0.5, 0]} axis="x" tube={0.014} />
      <Rim m={m} r={0.3} at={[0.8, 0.5, 0]} axis="x" tube={0.014} />
      <group position={[0, 0.5, 0]} rotation={[0, 0, -H]}>
        <Spin axis="y" speed={2.4} on={spin}>
          <mesh geometry={flight} material={m.steel} />
          <Steel m={m} at={[0, 0, 0]}>
            <cylinderGeometry args={[0.035, 0.035, 1.7, 8]} />
          </Steel>
        </Spin>
      </group>
      <Steel m={m} at={[-1.0, 0.5, 0]}>
        <boxGeometry args={[0.32, 0.3, 0.3]} />
      </Steel>
      {[-0.4, 0.4].map((x) => (
        <Steel key={x} m={m} at={[x, 0.84, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.12, 10]} />
        </Steel>
      ))}
      {[-0.55, 0.55].map((x) => (
        <Steel key={x} m={m} at={[x, 0.11, 0]}>
          <boxGeometry args={[0.07, 0.22, 0.4]} />
        </Steel>
      ))}
    </group>
  );
}

function Exchanger({ m }: { m: UnitMats }) {
  const tubes = useMemo(() => [[0, 0], ...Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * Math.PI * 2) * 0.2, Math.sin((i / 6) * Math.PI * 2) * 0.2])], []);
  return (
    <group>
      <Glass m={m} at={[0, 1.2, 0]} rot={[0, 0, H]}>
        <cylinderGeometry args={[0.45, 0.45, 2.1, 40, 1, true]} />
      </Glass>
      {[-1.05, 1.05].map((x) => (
        <Glass key={x} m={m} at={[x, 1.2, 0]} scale={[0.44, 1, 1]}>
          <sphereGeometry args={[0.45, 32, 16, x < 0 ? Math.PI : 0, Math.PI]} />
        </Glass>
      ))}
      <Rim m={m} r={0.45} at={[-1.05, 1.2, 0]} axis="x" tube={0.016} />
      <Rim m={m} r={0.45} at={[1.05, 1.2, 0]} axis="x" tube={0.016} />
      {tubes.map(([y, z], i) => (
        <Steel key={i} m={m} at={[0, 1.2 + y!, z!]} rot={[0, 0, H]}>
          <cylinderGeometry args={[0.022, 0.022, 2.2, 6]} />
        </Steel>
      ))}
      {[-0.6, 0.6].map((x) => (
        <Steel key={x} m={m} at={[x, 1.74, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.24, 12]} />
        </Steel>
      ))}
      {[-0.7, 0.7].map((x) => (
        <Steel key={x} m={m} at={[x, 0.39, 0]}>
          <boxGeometry args={[0.16, 0.78, 0.66]} />
        </Steel>
      ))}
    </group>
  );
}

function Tank({ m }: { m: UnitMats }) {
  return (
    <group>
      <Glass m={m} at={[0, 1.075, 0]}>
        <cylinderGeometry args={[0.62, 0.62, 1.65, 40, 1, true]} />
      </Glass>
      <Glass m={m} at={[0, 1.9, 0]} scale={[1, 0.36, 1]}>
        <sphereGeometry args={[0.62, 40, 12, 0, Math.PI * 2, 0, H]} />
      </Glass>
      <Glass m={m} at={[0, 0.25, 0]} rot={[-H, 0, 0]}>
        <circleGeometry args={[0.62, 40]} />
      </Glass>
      <Rim m={m} r={0.62} at={[0, 1.9, 0]} tube={0.016} />
      <Rim m={m} r={0.62} at={[0, 0.25, 0]} />
      <Steel m={m} at={[0.7, 1.08, 0]}>
        <cylinderGeometry args={[0.025, 0.025, 1.3, 6]} />
      </Steel>
      <Legs m={m} r={0.5} h={0.25} />
    </group>
  );
}

function Combustor({ m }: { m: UnitMats }) {
  return (
    <group>
      <Glass m={m} at={[0, 1.4, 0]}>
        <cylinderGeometry args={[0.72, 0.72, 2.6, 44, 1, true]} />
      </Glass>
      <Glass m={m} at={[0, 2.875, 0]}>
        <cylinderGeometry args={[0.25, 0.72, 0.35, 44, 1, true]} />
      </Glass>
      <Glass m={m} inner at={[0, 1.35, 0]}>
        <cylinderGeometry args={[0.55, 0.55, 2.3, 36, 1, true]} />
      </Glass>
      <Rim m={m} r={0.72} at={[0, 2.7, 0]} tube={0.016} />
      <Rim m={m} r={0.72} at={[0, 1.4, 0]} />
      <Rim m={m} r={0.72} at={[0, 0.1, 0]} tube={0.016} />
      <Rim m={m} r={0.25} at={[0, 3.05, 0]} />
      <Steel m={m} at={[-0.62, 1.2, 0]} rot={[0, 0, H]}>
        <cylinderGeometry args={[0.1, 0.12, 0.3, 14]} />
      </Steel>
    </group>
  );
}

function Gasifier({ m }: { m: UnitMats }) {
  // Same conceptual vessel profile (refractory lining with throat) as the Digital Twin, mapped so the throat sits at
  // the agent nozzle height (1.7).
  const lining = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 40; i++) {
      const y = 0.3 + (3.7 * i) / 40;
      pts.push(new THREE.Vector2(innerRadius(y) * 0.6, 0.47 + 0.6 * y));
    }
    return new THREE.LatheGeometry(pts, 48);
  }, []);
  return (
    <group>
      <Glass m={m} at={[0, 1.95, 0]}>
        <cylinderGeometry args={[0.72, 0.72, 2.7, 48, 1, true]} />
      </Glass>
      <Glass m={m} at={[0, 3.475, 0]}>
        <cylinderGeometry args={[0.3, 0.72, 0.35, 48, 1, true]} />
      </Glass>
      <Glass m={m} at={[0, 3.825, 0]}>
        <cylinderGeometry args={[0.3, 0.3, 0.35, 32]} />
      </Glass>
      <Glass m={m} at={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.72, 0.3, 0.3, 48, 1, true]} />
      </Glass>
      <mesh geometry={lining} material={m.inner} />
      <Rim m={m} r={0.72} at={[0, 3.3, 0]} tube={0.018} />
      <Rim m={m} r={0.72} at={[0, 0.6, 0]} tube={0.018} />
      <Rim m={m} r={0.72} at={[0, 2.4, 0]} />
      <Rim m={m} r={0.3} at={[0, 3.65, 0]} />
      <Rim m={m} r={0.3} at={[0, 4.0, 0]} />
      {/* Agent distribution ring and nozzles at the throat */}
      <Rim m={m} r={0.5} at={[0, 1.7, 0]} tube={0.03} />
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return (
          <Steel key={i} m={m} at={[Math.cos(a) * 0.42, 1.7, Math.sin(a) * 0.42]} rot={[0, -a, H]}>
            <cylinderGeometry args={[0.025, 0.025, 0.18, 8]} />
          </Steel>
        );
      })}
      <mesh material={m.rim} position={[0, 0.75, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
        <ringGeometry args={[0.12, 0.58, 24, 2]} />
      </mesh>
      {/* Access platform with hand rail */}
      <mesh material={m.steel} position={[0, 2.4, 0]} rotation={[-H, 0, 0]}>
        <ringGeometry args={[0.74, 1.02, 48, 1]} />
      </mesh>
      <Steel m={m} at={[0, 2.85, 0]} rot={[H, 0, 0]}>
        <torusGeometry args={[1.02, 0.018, 6, 56]} />
      </Steel>
      <Legs m={m} r={0.66} h={0.6} />
    </group>
  );
}

function Shape({ shape, m, spin }: { shape: UnitShape; m: UnitMats; spin: boolean }) {
  switch (shape) {
    case "hopper":
      return <Hopper m={m} />;
    case "splitter":
      return <Splitter m={m} />;
    case "kiln":
      return <Kiln m={m} spin={spin} />;
    case "cyclone":
      return <Cyclone m={m} spin={spin} />;
    case "screw":
      return <Screw m={m} spin={spin} />;
    case "exchanger":
      return <Exchanger m={m} />;
    case "tank":
      return <Tank m={m} />;
    case "combustor":
      return <Combustor m={m} />;
    case "gasifier":
      return <Gasifier m={m} />;
  }
}

type UnitState = "active" | "idle" | "ghost";

/** Selection or hover ring on the floor; the selection ring breathes while frames run. */
function FloorRing({ r, color, strong, time }: { r: number; color: string; strong: boolean; time: Uniform<number> }) {
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    if (mat.current && strong) mat.current.opacity = 0.65 + 0.3 * Math.sin(time.value * 3);
  });
  return (
    <mesh position={[0, 0.07, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
      <ringGeometry args={[r + 0.12, r + (strong ? 0.22 : 0.17), 64]} />
      <meshBasicMaterial ref={mat} color={color} transparent opacity={strong ? 0.9 : 0.45} toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

interface UnitProps {
  unit: PfdUnit;
  state: UnitState;
  selected: boolean;
  hovered: boolean;
  spin: boolean;
  ready: boolean;
  shared: Shared;
  onSelect: (t: PfdTarget) => void;
  onHover: (t: PfdTarget | null) => void;
  onFocus: (id: string) => void;
}

const UnitModel = memo(function UnitModel({ unit, state, selected, hovered, spin, ready, shared, onSelect, onHover, onFocus }: UnitProps) {
  const { invalidate } = useThree();
  const p = shared.palette;
  const mats = useMemo<UnitMats>(
    () => ({
      shell: glassMaterial(shared.time),
      inner: glassMaterial(shared.time),
      rim: new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false, depthWrite: false }),
      steel: shared.steel,
    }),
    [shared],
  );
  useEffect(
    () => () => {
      mats.shell.dispose();
      mats.inner.dispose();
      mats.rim.dispose();
    },
    [mats],
  );
  useLayoutEffect(() => {
    const hi = selected ? 1 : hovered ? 0.55 : 0;
    const tint = state === "active" ? p.accent : p.muted;
    const rim = state === "active" ? p.accent2 : state === "idle" ? p.accent : p.muted;
    const s = mats.shell.uniforms;
    s.uTint!.value.set(tint);
    s.uRim!.value.set(rim);
    s.uOpacity!.value = state === "active" ? 0.07 : state === "idle" ? 0.04 : 0.02;
    s.uHi!.value = state === "ghost" ? hi * 0.5 : hi;
    s.uScan!.value = selected ? 1 : 0;
    const i = mats.inner.uniforms;
    i.uTint!.value.set(state === "active" ? p.accent2 : p.muted);
    i.uRim!.value.set(state === "active" ? p.accent : p.muted);
    i.uOpacity!.value = state === "active" ? 0.1 : 0.04;
    i.uHi!.value = hi * 0.6;
    mats.rim.color.set(rim);
    mats.rim.opacity = (state === "active" ? 0.95 : state === "idle" ? 0.5 : 0.28) + (hi > 0 ? 0.05 : 0);
    invalidate();
  }, [mats, state, selected, hovered, p, invalidate]);

  const r = FOOTPRINT[unit.at.shape];
  const target: PfdTarget = { kind: "unit", id: unit.id };
  const inRoute = state === "active";
  return (
    <group
      position={[unit.at.x, 0, unit.at.z]}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(target);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        onHover(null);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(target);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onFocus(unit.id);
      }}
    >
      <mesh material={shared.shadow} position={[0, 0.012, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
        <planeGeometry args={[r * 2.7, r * 2.7]} />
      </mesh>
      <mesh material={shared.pad} position={[0, 0.03, 0]}>
        <cylinderGeometry args={[r, r, 0.06, 48]} />
      </mesh>
      <Rim m={mats} r={r} at={[0, 0.062, 0]} tube={0.01} />
      <Shape shape={unit.at.shape} m={mats} spin={spin && inRoute} />
      {(selected || hovered) && <FloorRing r={r} color={selected ? p.accent2 : p.accent} strong={selected} time={shared.time} />}
      {ready && (
        <Html position={[0, unit.at.labelY, 0]} center zIndexRange={[40, 0]}>
          <div className="-translate-y-1/2">
            <button
              type="button"
              aria-label={unitAriaLabel(unit, inRoute)}
              aria-pressed={selected}
              onPointerEnter={() => onHover(target)}
              onPointerLeave={() => onHover(null)}
              onFocus={() => onHover(target)}
              onBlur={() => onHover(null)}
              onClick={() => onSelect(target)}
              onDoubleClick={() => onFocus(unit.id)}
              className={`flex items-center gap-1.5 rounded-md border px-1.5 py-[3px] text-[11px] whitespace-nowrap transition-[border-color,box-shadow,opacity] duration-(--duration-fast) ${
                selected
                  ? "border-accent-2 bg-raised/95 shadow-[0_0_16px_-4px_var(--color-accent-2)]"
                  : inRoute
                    ? "border-accent/45 bg-panel/90 hover:border-accent-2 hover:shadow-[0_0_14px_-5px_var(--color-accent)]"
                    : "border-border-strong/40 bg-panel/80 opacity-70 hover:opacity-100"
              } ${unit.modelled ? "" : "border-dashed"}`}
            >
              <span className={`num font-medium ${inRoute || selected ? "text-accent" : "text-text-secondary"}`}>{unit.id}</span>
              {/* Units outside the route show only their tag until pointed at, which keeps the plant readable. */}
              {(inRoute || selected || hovered) && <span className="text-text-primary">{unit.name}</span>}
              {(unit.modelled ? !!unit.module && inRoute : hovered || selected) && (
                <span className="num text-[10px] text-text-secondary">{unit.modelled ? unit.module : "not modelled"}</span>
              )}
            </button>
          </div>
        </Html>
      )}
    </group>
  );
});

// ---- Pipes ---------------------------------------------------------------------------------------------------------

/** Polyline with rounded corners (pipe bends). */
function roundedPath(pts: THREE.Vector3[], radius = 0.3) {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let prev = pts[0]!.clone();
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const d0 = p.clone().sub(pts[i - 1]!);
    const d1 = pts[i + 1]!.clone().sub(p);
    const r = Math.min(radius, d0.length() / 2, d1.length() / 2);
    const a = p.clone().sub(d0.normalize().multiplyScalar(r));
    const b = p.clone().add(d1.normalize().multiplyScalar(r));
    if (prev.distanceTo(a) > 1e-4) path.add(new THREE.LineCurve3(prev, a));
    if (r > 1e-4) path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
    prev = b;
  }
  const last = pts[pts.length - 1]!;
  if (prev.distanceTo(last) > 1e-4) path.add(new THREE.LineCurve3(prev, last));
  return path;
}

const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);

function buildPipe(pipe: Pipe) {
  const trimmed = trimPolyline(pipe.points, pipe.trim);
  const pts = trimmed.map((q) => new THREE.Vector3(...q));
  const path = roundedPath(pts);
  const len = path.getLength();
  const segs = Math.min(260, Math.max(12, Math.round(len * 14)));
  const start = pts[0]!;
  const end = pts[pts.length - 1]!;
  const startDir = pts[1]!.clone().sub(start).normalize();
  const endDir = end.clone().sub(pts[pts.length - 2]!).normalize();
  return {
    core: new THREE.TubeGeometry(path, segs, 0.034, 8, false),
    shell: new THREE.TubeGeometry(path, segs, 0.082, 12, false),
    len,
    start,
    end,
    startQ: new THREE.Quaternion().setFromUnitVectors(Z, startDir),
    endQ: new THREE.Quaternion().setFromUnitVectors(Z, endDir),
    arrowQ: new THREE.Quaternion().setFromUnitVectors(Y, endDir),
    arrowAt: end.clone().sub(endDir.clone().multiplyScalar(0.16)),
    label: labelAnchor(trimmed),
  };
}

interface PipeProps {
  pipe: Pipe;
  active: boolean;
  selected: boolean;
  hovered: boolean;
  flow: boolean;
  label: string | null;
  shared: Shared;
  ready: boolean;
  onSelect: (t: PfdTarget) => void;
  onHover: (t: PfdTarget | null) => void;
}

const PipeModel = memo(function PipeModel({ pipe, active, selected, hovered, flow, label, shared, ready, onSelect, onHover }: PipeProps) {
  const { invalidate } = useThree();
  const p = shared.palette;
  const color = STREAM_COLOR[pipe.type];
  const g = useMemo(() => buildPipe(pipe), [pipe]);
  const mats = useMemo(() => {
    const core = new THREE.ShaderMaterial({
      vertexShader: VIEW_VERT,
      fragmentShader: CORE_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uTime: shared.time,
        uLen: { value: g.len },
        uFlow: { value: 0 },
        uActive: { value: 0 },
        uHi: { value: 0 },
        uDash: { value: pipe.routes.length === 0 ? 1 : 0 },
      },
      transparent: true,
    });
    const shell = glassMaterial(shared.time);
    const solid = new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false });
    return { core, shell, solid };
  }, [color, g, pipe.routes.length, shared.time]);
  useEffect(
    () => () => {
      g.core.dispose();
      g.shell.dispose();
      mats.core.dispose();
      mats.shell.dispose();
      mats.solid.dispose();
    },
    [g, mats],
  );
  useLayoutEffect(() => {
    const hi = selected ? 1 : hovered ? 0.6 : 0;
    const c = mats.core.uniforms;
    c.uFlow!.value = flow && active ? 1 : 0;
    c.uActive!.value = active ? 1 : 0;
    c.uHi!.value = hi;
    const s = mats.shell.uniforms;
    s.uTint!.value.set(active ? p.accent : p.muted);
    s.uRim!.value.set(active ? p.accent : p.muted);
    s.uOpacity!.value = active ? 0.05 : 0.015;
    s.uHi!.value = hi;
    mats.solid.opacity = active ? 0.95 : 0.35;
    invalidate();
  }, [mats, active, selected, hovered, flow, p, invalidate]);

  const target: PfdTarget = { kind: "pipe", id: pipe.id };
  return (
    <group>
      <mesh geometry={g.core} material={mats.core} raycast={() => null} />
      <mesh
        geometry={g.shell}
        material={mats.shell}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(target);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          onHover(null);
          document.body.style.cursor = "";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(target);
        }}
      />
      {[
        { at: g.start, q: g.startQ },
        { at: g.end, q: g.endQ },
      ].map((f, i) => (
        <mesh key={i} position={f.at} quaternion={f.q} material={shared.steel} raycast={() => null}>
          <torusGeometry args={[0.1, 0.026, 6, 20]} />
        </mesh>
      ))}
      <mesh position={g.arrowAt} quaternion={g.arrowQ} material={mats.solid} raycast={() => null}>
        <coneGeometry args={[0.11, 0.24, 14]} />
      </mesh>
      {ready && label && (
        <Html position={g.label} center zIndexRange={[20, 0]} pointerEvents="none">
          <span
            className={`num flex items-center gap-1 rounded-sm border bg-base/80 px-1 py-px text-[10px] whitespace-nowrap ${selected || hovered ? "border-accent-2/70 text-text-primary" : "border-border-strong/30 text-text-secondary"}`}
          >
            <span aria-hidden className="inline-block size-1.5 rounded-full" style={{ background: color }} />
            {label}
          </span>
        </Html>
      )}
    </group>
  );
});

// ---- Boundary terminals --------------------------------------------------------------------------------------------

function TerminalMarker({ id, name, x, z, active, ready, palette }: { id: string; name: string; x: number; z: number; active: boolean; ready: boolean; palette: Palette }) {
  const y = terminalY({ id, name, x, z, routes: [] }) ?? 1;
  const color = active ? palette.accent2 : palette.muted;
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.03, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.34, 0.34, 0.05, 6]} />
        <meshBasicMaterial color={color} transparent opacity={active ? 0.25 : 0.1} toneMapped={false} />
      </mesh>
      <mesh position={[0, y / 2, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.012, 0.012, y, 6]} />
        <meshBasicMaterial color={color} transparent opacity={active ? 0.6 : 0.2} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh position={[0, y, 0]} raycast={() => null}>
        <octahedronGeometry args={[0.16, 0]} />
        <meshBasicMaterial color={color} transparent opacity={active ? 0.95 : 0.35} toneMapped={false} />
      </mesh>
      {id === "stack" && (
        <mesh position={[0, 2.2, 0]} raycast={() => null}>
          <cylinderGeometry args={[0.16, 0.2, 4.4, 20, 1, true]} />
          <meshBasicMaterial color={palette.muted} transparent opacity={0.12} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
      {ready && active && (
        <Html position={[0, -0.05, 0]} center zIndexRange={[10, 0]} pointerEvents="none">
          <span className="block translate-y-3 text-[10px] whitespace-nowrap text-accent-2">{name}</span>
        </Html>
      )}
    </group>
  );
}

// ---- Camera --------------------------------------------------------------------------------------------------------

/** View directions (from the target towards the camera) of the camera presets. */
const PRESET_DIR: Record<ViewPreset, THREE.Vector3> = {
  iso: new THREE.Vector3(0.34, 0.82, 0.62).normalize(),
  plan: new THREE.Vector3(0, 1, 0.002).normalize(),
  elevation: new THREE.Vector3(0, 0.14, 1).normalize(),
};

/** Points the camera keeps in view: every unit's footprint at floor and label height, and every terminal. */
const FIT_POINTS: THREE.Vector3[] = (() => {
  const pts: THREE.Vector3[] = [];
  for (const u of UNITS) {
    const r = FOOTPRINT[u.at.shape];
    for (const dx of [-r, r]) for (const dz of [-r, r]) pts.push(new THREE.Vector3(u.at.x + dx, 0, u.at.z + dz), new THREE.Vector3(u.at.x + dx, u.at.labelY + 0.3, u.at.z + dz));
  }
  for (const t of TERMINALS) pts.push(new THREE.Vector3(t.x, 0, t.z), new THREE.Vector3(t.x, (terminalY(t) ?? 1) + 0.3, t.z));
  return pts;
})();
const FIT_CENTER = new THREE.Box3().setFromPoints(FIT_POINTS).getCenter(new THREE.Vector3());

/**
 * Camera position and target that frame the whole plant from a preset direction at the current aspect ratio. The
 * frustum is narrowed slightly so the toolbar, legend and status line do not cover equipment.
 */
function fitView(preset: ViewPreset, fov: number, aspect: number) {
  const dir = PRESET_DIR[preset];
  const target = FIT_CENTER.clone();
  const f = dir.clone().negate();
  const up = new THREE.Vector3().crossVectors(new THREE.Vector3().crossVectors(f, preset === "plan" ? new THREE.Vector3(0, 0, -1) : Y).normalize(), f);
  const right = new THREE.Vector3().crossVectors(f, up);
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * 0.8;
  const tanH = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect * 0.93;
  const q = new THREE.Vector3();
  let d = MIN_DIST;
  // Near equipment projects larger than far equipment, so a box centred in the world is not centred on screen:
  // fit the distance, then move the target to centre the projected box, a few times.
  for (let iter = 0; iter < 4; iter++) {
    d = MIN_DIST;
    for (const p of FIT_POINTS) {
      const along = q.copy(p).sub(target).dot(f);
      d = Math.max(d, Math.abs(q.dot(right)) / tanH - along, Math.abs(q.dot(up)) / tanV - along);
    }
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of FIT_POINTS) {
      const depth = q.copy(p).sub(target).dot(f) + d;
      const x = q.dot(right) / depth;
      const y = q.dot(up) / depth;
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
    }
    // Centre slightly above the middle: the legend, status line and terminal labels need more room below.
    target.addScaledVector(right, ((x0 + x1) / 2) * d).addScaledVector(up, ((y0 + y1) / 2 - 0.05 * tanV) * d);
  }
  return { pos: target.clone().add(dir.clone().multiplyScalar(Math.min(d, MAX_DIST))), target };
}
const MIN_DIST = 4;
const MAX_DIST = 80;

/** Eases the camera to a goal (preset, zoom step, focus on a unit). Any drag by the user cancels the move. */
function CameraRig({ command, controls, cancel }: { command: ViewCommand | null; controls: RefObject<Controls | null>; cancel: RefObject<() => void> }) {
  const { camera, invalidate, size } = useThree();
  const fov = (camera as THREE.PerspectiveCamera).fov;
  const aspect = size.width / Math.max(1, size.height);
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const instant = useMemo(prefersReducedMotion, []);
  useLayoutEffect(() => {
    cancel.current = () => (goal.current = null);
  }, [cancel]);

  // Frame the plant once, at the size the canvas first gets.
  const framed = useRef(false);
  useLayoutEffect(() => {
    const c = controls.current;
    if (framed.current || !c || size.width === 0) return;
    framed.current = true;
    const v = fitView("iso", fov, aspect);
    camera.position.copy(v.pos);
    c.target.copy(v.target);
    c.update();
    invalidate();
  });

  // React only to requests made while this view is shown, not to one left over from the other view.
  const seen = useRef(command);
  useEffect(() => {
    const c = controls.current;
    if (!command || !c || command === seen.current) return;
    seen.current = command;
    const target = c.target.clone();
    const offset = camera.position.clone().sub(target);
    switch (command.type) {
      case "reset":
      case "preset": {
        goal.current = fitView(command.type === "preset" ? command.preset : "iso", fov, aspect);
        break;
      }
      case "zoomIn":
      case "zoomOut": {
        const len = THREE.MathUtils.clamp(offset.length() * (command.type === "zoomIn" ? 0.7 : 1 / 0.7), MIN_DIST, MAX_DIST);
        goal.current = { pos: target.clone().add(offset.setLength(len)), target };
        break;
      }
      case "focus": {
        const u = unitById(command.id);
        if (!u) return;
        const t = new THREE.Vector3(u.at.x, Math.min(2, u.at.labelY / 2), u.at.z);
        goal.current = { pos: t.clone().add(offset.setLength(Math.min(offset.length(), 9))), target: t };
        break;
      }
    }
    invalidate();
    // Aspect and fov are read when a command arrives; resizing alone does not move the camera.
  }, [command, camera, controls, invalidate]);

  useFrame((_, dt) => {
    const g = goal.current;
    const c = controls.current;
    if (!g || !c) return;
    const k = instant ? 1 : 1 - Math.exp(-Math.min(dt, 1 / 30) * 7);
    camera.position.lerp(g.pos, k);
    c.target.lerp(g.target, k);
    c.update();
    if (camera.position.distanceTo(g.pos) < 0.005 && c.target.distanceTo(g.target) < 0.005) goal.current = null;
    else invalidate();
  });
  return null;
}

/** Advances the shared shader clock (flow pulses, scan bands). */
function Clock({ time, on }: { time: Uniform<number>; on: boolean }) {
  useFrame((_, dt) => {
    if (on) time.value += Math.min(dt, 0.1);
  });
  return null;
}

// ---- Scene ---------------------------------------------------------------------------------------------------------

export interface FlowsheetSceneProps {
  route: Route;
  /** The last solve, only when it is for the route shown; never estimated values. */
  values: FlowsheetOut | null;
  selected: PfdTarget | null;
  hovered: PfdTarget | null;
  animate: boolean;
  streamLabels: boolean;
  command: ViewCommand | null;
  onSelect: (t: PfdTarget) => void;
  onHover: (t: PfdTarget | null) => void;
}

function SceneContent(p: FlowsheetSceneProps & { ready: boolean; visible: boolean }) {
  const shared = useShared();
  const pal = shared.palette;
  const controls = useRef<Controls>(null);
  const cancel = useRef<() => void>(() => {});
  const inRoute = useMemo(() => new Set(ROUTE_UNITS[p.route]), [p.route]);
  // The latest camera request wins: a toolbar command from the parent, or a double-click focus from the scene.
  const [command, setCommand] = useState<ViewCommand | null>(p.command);
  useEffect(() => setCommand(p.command), [p.command]);
  const onFocus = useCallback((id: string) => setCommand({ type: "focus", id, nonce: -1 }), []);
  const glow = useMemo(() => radialTexture("rgba(61,157,255,0.22)", "rgba(61,157,255,0)"), []);
  useEffect(() => () => glow.dispose(), [glow]);

  const isSel = (kind: PfdTarget["kind"], id: string) => p.selected?.kind === kind && p.selected.id === id;
  const isHov = (kind: PfdTarget["kind"], id: string) => p.hovered?.kind === kind && p.hovered.id === id;

  return (
    <>
      <color attach="background" args={[pal.base]} />
      <hemisphereLight args={["#9cc8ff", pal.base, 0.75]} />
      <directionalLight position={[6, 12, 8]} intensity={1.5} color="#d6e8ff" />
      <directionalLight position={[-9, 5, -7]} intensity={0.7} color={pal.accent2} />
      <Clock time={shared.time} on={p.animate && p.visible} />

      <mesh position={[-0.6, 0.004, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
        <planeGeometry args={[38, 26]} />
        <meshBasicMaterial map={glow} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <Grid
        position={[0, 0.002, 0]}
        args={[80, 80]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor={pal.border}
        sectionSize={4}
        sectionThickness={1}
        sectionColor={pal.section}
        fadeDistance={75}
        fadeStrength={1.6}
        infiniteGrid
      />

      {UNITS.map((u) => (
        <UnitModel
          key={u.id}
          unit={u}
          state={!u.modelled ? "ghost" : inRoute.has(u.id) ? "active" : "idle"}
          selected={isSel("unit", u.id)}
          hovered={isHov("unit", u.id)}
          spin={p.animate && p.visible}
          ready={p.ready}
          shared={shared}
          onSelect={p.onSelect}
          onHover={p.onHover}
          onFocus={onFocus}
        />
      ))}
      {PIPES.map((pipe) => {
        const active = pipeInRoute(pipe, p.route);
        const s = active ? pipeStream(p.values, pipe) : undefined;
        const label = p.streamLabels && active ? (s ? `${pipe.label} · ${fmt(s.mass_kg_h, 1)} kg/h` : pipe.label) : null;
        return (
          <PipeModel
            key={pipe.id}
            pipe={pipe}
            active={active}
            selected={isSel("pipe", pipe.id)}
            hovered={isHov("pipe", pipe.id)}
            flow={p.animate}
            label={label}
            shared={shared}
            ready={p.ready}
            onSelect={p.onSelect}
            onHover={p.onHover}
          />
        );
      })}
      {TERMINALS.map((t) => (
        <TerminalMarker key={t.id} {...t} active={terminalInRoute(t, p.route)} ready={p.ready && p.streamLabels} palette={pal} />
      ))}

      <OrbitControls
        ref={controls}
        makeDefault
        target={FIT_CENTER}
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning
        minDistance={MIN_DIST}
        maxDistance={MAX_DIST}
        maxPolarAngle={Math.PI * 0.47}
        onStart={() => cancel.current()}
      />
      <CameraRig command={command} controls={controls} cancel={cancel} />
    </>
  );
}

export const FlowsheetScene = memo(function FlowsheetScene(p: FlowsheetSceneProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  // Mount HTML labels only after the WebGL context exists (see ReactorScene: StrictMode loses the first label).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.02 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => () => void (document.body.style.cursor = ""), []);

  return (
    <div ref={wrap} className="absolute inset-0" data-testid="pfd-3d">
      <Canvas
        frameloop={p.animate && visible ? "always" : "demand"}
        dpr={[1, 1.75]}
        gl={{ antialias: true, powerPreference: "default" }}
        camera={{ position: [6, 26, 30], fov: 30, near: 0.1, far: 250 }}
        onCreated={() => setReady(true)}
      >
        <SceneContent {...p} ready={ready} visible={visible} />
      </Canvas>
    </div>
  );
});
