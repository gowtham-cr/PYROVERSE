/**
 * 3D equipment of the Digital Twin plant. Conceptual geometry, not to scale (D-DT-3): shapes show what kind of
 * equipment stands there, sizes carry no meaning. Reactors and separators are cutaway with a glass wall over the
 * cut, so their internals stay visible. A modelled unit's process volume (bed, vortex, heater elements) is drawn
 * uniformly in the colour of its computed outlet temperature (D-DT-2); everything else uses fixed materials.
 */
import { Html } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { innerRadius, ZONES } from "../ReactorScene";
import { NO_TEMPERATURE } from "../twinModel";
import { type SceneMats, type PlantMats, useHotMaterial } from "./materials";
import type { Equipment, EquipmentState, ZoneKey } from "./plantModel";

const TAU = Math.PI * 2;
const H = Math.PI / 2;
type Vec = [number, number, number];
type Theta = readonly [number, number];

/** Cutaway of vertical shells: the open quarter faces the default camera (azimuth ≈ 0.5 rad from +z towards +x). */
const CUT_V: Theta = [0.5 + Math.PI / 4, Math.PI * 1.5];
/** Cutaway of horizontal shells along x: the open quarter faces the camera (between +z and +y). */
const CUT_X: Theta = [0.7 + Math.PI / 4, Math.PI * 1.5];
/** Cutaway of horizontal shells along z: the open quarter faces up and towards +x. */
const CUT_Z: Theta = [2.74 + Math.PI / 4, Math.PI * 1.5];

const AXIS_ROT: Record<"x" | "y" | "z", Vec | undefined> = { x: [0, 0, H], y: undefined, z: [H, 0, 0] };
const AXIS_CUT: Record<"x" | "y" | "z", Theta> = { x: CUT_X, y: CUT_V, z: CUT_Z };

// ---- Primitives ----------------------------------------------------------------------------------------------------

function Box({ mat, s, at, rot }: { mat: THREE.Material; s: Vec; at: Vec; rot?: Vec }) {
  return (
    <mesh material={mat} position={at} rotation={rot}>
      <boxGeometry args={s} />
    </mesh>
  );
}

function Cyl({
  mat,
  r = 0.5,
  rTop,
  rBot,
  h,
  at,
  axis = "y",
  seg = 28,
  open = false,
  theta,
}: {
  mat: THREE.Material;
  r?: number;
  rTop?: number;
  rBot?: number;
  h: number;
  at: Vec;
  axis?: "x" | "y" | "z";
  seg?: number;
  open?: boolean;
  theta?: Theta;
}) {
  return (
    <mesh material={mat} position={at} rotation={AXIS_ROT[axis]}>
      <cylinderGeometry args={[rTop ?? r, rBot ?? r, h, seg, 1, open, theta?.[0] ?? 0, theta?.[1] ?? TAU]} />
    </mesh>
  );
}

/** Torus ring around an axis (flanges, tyres, bustle pipes, light strips). */
function Ring({ mat, r, tube = 0.03, at, axis = "y", arc = TAU, seg = 48 }: { mat: THREE.Material; r: number; tube?: number; at: Vec; axis?: "x" | "y" | "z"; arc?: number; seg?: number }) {
  const rot: Vec | undefined = axis === "y" ? [-H, 0, 0] : axis === "x" ? [0, H, 0] : undefined;
  return (
    <mesh material={mat} position={at} rotation={rot}>
      <torusGeometry args={[r, tube, 8, seg, arc]} />
    </mesh>
  );
}

/** Vessel wall. With `cut`, the quarter facing the camera is open and covered by a glass wall. */
function Shell({ m, mat, r = 0.5, rTop, rBot, h, at, axis = "y", cut, seg = 40 }: { m: PlantMats; mat?: THREE.Material; r?: number; rTop?: number; rBot?: number; h: number; at: Vec; axis?: "x" | "y" | "z"; cut: boolean; seg?: number }) {
  const t = rTop ?? r;
  const b = rBot ?? r;
  return (
    <>
      <Cyl mat={mat ?? m.paint} rTop={t} rBot={b} h={h} at={at} axis={axis} seg={seg} open theta={cut ? AXIS_CUT[axis] : undefined} />
      {cut && <Cyl mat={m.glass} rTop={t * 1.012} rBot={b * 1.012} h={h} at={at} axis={axis} seg={seg} open />}
    </>
  );
}

function Legs({ m, r, h, n = 4, offset = Math.PI / 4, s = 0.14, y0 = 0 }: { m: PlantMats; r: number; h: number; n?: number; offset?: number; s?: number; y0?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const a = offset + (i / n) * TAU;
        return <Box key={i} mat={m.dark} s={[s, h, s]} at={[Math.cos(a) * r, y0 + h / 2, Math.sin(a) * r]} />;
      })}
    </>
  );
}

/** Half sphere head; `dir` is the side it bulges to. Squashed along that axis by `depth`. */
function Head({ mat, r, at, dir, depth = 0.4 }: { mat: THREE.Material; r: number; at: Vec; dir: "+x" | "-x" | "+y"; depth?: number }) {
  if (dir === "+y") {
    return (
      <mesh material={mat} position={at} scale={[1, depth, 1]}>
        <sphereGeometry args={[r, 32, 8, 0, TAU, 0, H]} />
      </mesh>
    );
  }
  // sphereGeometry: x = −r·cos(φ)·sin(θ); φ ∈ (−π/2, π/2) is the −x half.
  return (
    <mesh material={mat} position={at} scale={[depth, 1, 1]}>
      <sphereGeometry args={[r, 24, 12, dir === "-x" ? -H : H, Math.PI]} />
    </mesh>
  );
}

/** Moving internals (drum flights, screws, vortex, rotors): turn only while flow animation runs. Not physical. */
function Spin({ axis, speed, on, children }: { axis: "x" | "y" | "z"; speed: number; on: boolean; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (on && ref.current) ref.current.rotation[axis] += Math.min(dt, 0.05) * speed;
  });
  return (
    <group ref={ref} userData={{ noMerge: true }}>
      {children}
    </group>
  );
}

/** Helix tube around an axis (screw flights, cyclone vortex). */
function useHelix(axis: "x" | "y" | "z", a0: number, a1: number, r0: number, r1: number, turns: number, tube: number) {
  const geom = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const n = Math.max(24, Math.round(turns * 28));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = t * turns * TAU;
      const r = r0 + (r1 - r0) * t;
      const u = a0 + (a1 - a0) * t;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      pts.push(axis === "x" ? new THREE.Vector3(u, c, s) : axis === "y" ? new THREE.Vector3(c, u, s) : new THREE.Vector3(c, s, u));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, tube, 5, false);
  }, [axis, a0, a1, r0, r1, turns, tube]);
  useEffect(() => () => geom.dispose(), [geom]);
  return geom;
}

interface ModelProps {
  m: PlantMats;
  hot: THREE.Material;
  cut: boolean;
  spin: boolean;
}

// ---- Feed handling ---------------------------------------------------------------------------------------------------

function Silo({ m }: ModelProps) {
  return (
    <group>
      <Legs m={m} r={1.1} h={2.42} s={0.16} />
      {[-1, 1].map((z) => (
        <Box key={z} mat={m.dark} s={[1.6, 0.06, 0.06]} at={[0, 1.2, z * 0.78]} rot={[0, 0, 0.98]} />
      ))}
      <Ring mat={m.dark} r={1.3} tube={0.07} at={[0, 2.42, 0]} />
      <Cyl mat={m.paint} rTop={1.3} rBot={0.22} h={1.5} at={[0, 1.65, 0]} seg={40} />
      <Cyl mat={m.paint} r={1.3} h={3.4} at={[0, 4.1, 0]} seg={48} />
      <Ring mat={m.steel} r={1.31} tube={0.025} at={[0, 3.3, 0]} />
      <Ring mat={m.steel} r={1.31} tube={0.025} at={[0, 4.6, 0]} />
      <Cyl mat={m.paint} rTop={0.25} rBot={1.3} h={0.5} at={[0, 6.05, 0]} seg={48} />
      <Cyl mat={m.steel} r={0.2} h={0.45} at={[0, 6.45, 0]} />
      <Box mat={m.steel} s={[0.36, 0.34, 0.36]} at={[-0.62, 6.25, 0.2]} />
      <Ring mat={m.yellow} r={1.22} tube={0.022} at={[0, 6.45, 0]} />
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * TAU;
        return <Box key={i} mat={m.yellow} s={[0.035, 0.55, 0.035]} at={[Math.cos(a) * 1.22, 6.15, Math.sin(a) * 1.22]} />;
      })}
      <Ring mat={m.led} r={1.318} tube={0.018} at={[0, 5.75, 0]} />
      <Ring mat={m.led} r={1.318} tube={0.018} at={[0, 2.46, 0]} />
      {/* Ladder on the back */}
      {[-0.2, 0.2].map((x) => (
        <Box key={x} mat={m.yellow} s={[0.04, 5.9, 0.04]} at={[x, 3.25, -1.42]} />
      ))}
      {Array.from({ length: 14 }, (_, i) => (
        <Box key={i} mat={m.yellow} s={[0.4, 0.03, 0.03]} at={[0, 0.6 + i * 0.4, -1.42]} />
      ))}
      {/* Rotary discharge valve */}
      <Box mat={m.steel} s={[0.36, 0.26, 0.36]} at={[0, 0.78, 0]} />
      <Cyl mat={m.steel} r={0.1} h={0.3} at={[0, 0.78, 0.32]} axis="z" />
    </group>
  );
}

/** Tail and head of the belt, relative to the conveyor's plan position (x −14.5). */
const BELT_A: Vec = [-2.5, 0.55, 0];
const BELT_B: Vec = [2.5, 3.0, 0];

function Conveyor({ m }: ModelProps) {
  const dx = BELT_B[0] - BELT_A[0];
  const dy = BELT_B[1] - BELT_A[1];
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const mid: Vec = [(BELT_A[0] + BELT_B[0]) / 2, (BELT_A[1] + BELT_B[1]) / 2, 0];
  return (
    <group>
      <group position={mid} rotation={[0, 0, ang]}>
        <Box mat={m.rubber} s={[len, 0.04, 0.62]} at={[0, 0.02, 0]} />
        {[-0.36, 0.36].map((z) => (
          <Box key={z} mat={m.dark} s={[len, 0.14, 0.05]} at={[0, -0.08, z]} />
        ))}
        {[-0.32, 0.32].map((z) => (
          <Box key={z} mat={m.steel} s={[len - 0.3, 0.12, 0.02]} at={[0, 0.1, z]} />
        ))}
        {Array.from({ length: 9 }, (_, i) => (
          <Cyl key={i} mat={m.steel} r={0.05} h={0.66} at={[-len / 2 + 0.35 + (i * (len - 0.7)) / 8, -0.04, 0]} axis="z" seg={10} />
        ))}
        {[-len / 2, len / 2].map((x) => (
          <Cyl key={x} mat={m.steel} r={0.13} h={0.7} at={[x, -0.05, 0]} axis="z" seg={16} />
        ))}
        <Cyl mat={m.glass} r={0.36} h={len} at={[0, 0.06, 0]} axis="x" open theta={[0, Math.PI]} />
        <Box mat={m.led} s={[len, 0.015, 0.015]} at={[0, 0.17, 0.33]} />
      </group>
      {[0.32, 0.64, 0.94].map((f) => {
        const x = BELT_A[0] + f * dx;
        const y = BELT_A[1] + f * dy - 0.15;
        return (
          <group key={f}>
            {[-0.36, 0.36].map((z) => (
              <Box key={z} mat={m.dark} s={[0.07, y, 0.07]} at={[x, y / 2, z]} />
            ))}
          </group>
        );
      })}
      <Box mat={m.steel} s={[0.36, 0.3, 0.3]} at={[BELT_B[0] + 0.05, BELT_B[1] - 0.18, 0.55]} />
      <Cyl mat={m.steel} r={0.12} h={0.36} at={[BELT_B[0] + 0.05, BELT_B[1] - 0.18, 0.86]} axis="z" seg={16} />
    </group>
  );
}

function Shredder({ m, spin }: ModelProps) {
  return (
    <group>
      <Box mat={m.concrete} s={[1.9, 0.25, 1.6]} at={[0, 0.125, 0]} />
      {/* Housing without its front panel; a glass panel shows the rotor. */}
      <Box mat={m.paint} s={[1.3, 1.0, 0.06]} at={[0, 0.85, -0.52]} />
      <Box mat={m.paint} s={[0.06, 1.0, 1.1]} at={[-0.62, 0.85, 0]} />
      <Box mat={m.paint} s={[0.06, 1.0, 1.1]} at={[0.62, 0.85, 0]} />
      <Box mat={m.paint} s={[1.3, 0.06, 1.1]} at={[0, 0.38, 0]} />
      <Box mat={m.glass} s={[1.3, 1.0, 0.02]} at={[0, 0.85, 0.55]} />
      <group position={[0, 0.85, 0]}>
        <Spin axis="x" speed={5} on={spin}>
          <Cyl mat={m.steel} r={0.22} h={1.1} at={[0, 0, 0]} axis="x" seg={16} />
          {[0, 1, 2, 3].map((i) => {
            const a = (i / 4) * TAU;
            return <Box key={i} mat={m.dark} s={[1.0, 0.07, 0.2]} at={[0, Math.cos(a) * 0.3, Math.sin(a) * 0.3]} rot={[a, 0, 0]} />;
          })}
        </Spin>
      </group>
      <Cyl mat={m.paint} rTop={0.95} rBot={0.5} h={1.0} at={[0, 1.85, 0]} seg={4} open />
      <Cyl mat={m.led} rTop={0.96} rBot={0.96} h={0.025} at={[0, 2.36, 0]} seg={4} open />
      <Cyl mat={m.steel} r={0.24} h={0.55} at={[0.2, 0.75, 0.98]} axis="z" seg={20} />
      <Box mat={m.yellow} s={[0.42, 0.36, 0.26]} at={[-0.35, 0.8, 0.72]} />
      <Box mat={m.steel} s={[0.32, 0.28, 0.44]} at={[0.78, 0.5, 0]} />
    </group>
  );
}

function Dryer({ m, cut, spin }: ModelProps) {
  return (
    <group>
      {[-1.3, 1.3].map((x) => (
        <group key={x}>
          <Box mat={m.concrete} s={[0.6, 0.42, 1.7]} at={[x, 0.21, 0]} />
          {[-0.5, 0.5].map((z) => (
            <group key={z}>
              <Box mat={m.dark} s={[0.36, 0.3, 0.3]} at={[x, 0.57, z]} />
              <Cyl mat={m.steel} r={0.15} h={0.24} at={[x, 0.78, z]} axis="x" seg={16} />
            </group>
          ))}
          <Ring mat={m.steel} r={0.85} tube={0.08} at={[x, 1.75, 0]} axis="x" />
        </group>
      ))}
      <Shell m={m} mat={m.cladding} r={0.8} h={4.0} at={[0, 1.75, 0]} axis="x" cut={cut} seg={48} />
      {[-2, 2].map((x) => (
        <Ring key={x} mat={m.steel} r={0.8} tube={0.04} at={[x, 1.75, 0]} axis="x" />
      ))}
      <Ring mat={m.steel} r={0.9} tube={0.1} at={[-0.3, 1.75, 0]} axis="x" />
      {[-1.75, 1.75].map((x) => (
        <Ring key={x} mat={m.led} r={0.812} tube={0.014} at={[x, 1.75, 0]} axis="x" />
      ))}
      <group position={[0, 1.75, 0]}>
        <Spin axis="x" speed={0.7} on={spin}>
          {Array.from({ length: 6 }, (_, i) => {
            const a = (i / 6) * TAU;
            return <Box key={i} mat={m.steel} s={[3.8, 0.035, 0.16]} at={[0, Math.cos(a) * 0.68, Math.sin(a) * 0.68]} rot={[a, 0, 0]} />;
          })}
        </Spin>
      </group>
      {/* Drive: gearbox, motor and pinion */}
      <Box mat={m.steel} s={[0.5, 0.4, 0.4]} at={[-0.3, 0.42, 1.05]} />
      <Cyl mat={m.steel} r={0.18} h={0.5} at={[-0.85, 0.42, 1.05]} axis="x" seg={18} />
      <Cyl mat={m.steel} r={0.12} h={0.3} at={[-0.3, 0.88, 0.85]} axis="x" seg={14} />
      {/* Feed breeching with burner, discharge hood with exhaust stack */}
      <Box mat={m.paint} s={[0.5, 1.9, 1.9]} at={[-2.35, 1.75, 0]} />
      <Cyl mat={m.steel} r={0.17} h={0.6} at={[-2.35, 2.95, 0]} seg={16} />
      <Cyl mat={m.steel} r={0.28} h={0.55} at={[-2.88, 1.75, 0]} axis="x" seg={20} />
      <Cyl mat={m.dark} r={0.18} h={0.3} at={[-3.3, 1.75, 0]} axis="x" seg={16} />
      <Box mat={m.paint} s={[0.6, 2.2, 1.9]} at={[2.4, 1.6, 0]} />
      <Box mat={m.steel} s={[0.32, 0.25, 0.32]} at={[2.4, 0.38, 0]} />
      <Cyl mat={m.steel} r={0.2} h={1.6} at={[2.4, 3.5, 0]} seg={16} />
      <Cyl mat={m.dark} r={0.27} h={0.12} at={[2.4, 4.33, 0]} seg={16} />
    </group>
  );
}

function Splitter({ m, hot }: ModelProps) {
  const box = useMemo(() => new THREE.BoxGeometry(0.7, 0.62, 0.7), []);
  const edges = useMemo(() => new THREE.EdgesGeometry(box), [box]);
  useEffect(
    () => () => {
      box.dispose();
      edges.dispose();
    },
    [box, edges],
  );
  return (
    <group>
      {[-0.3, 0.3].map((x) => [-0.3, 0.3].map((z) => <Box key={`${x}${z}`} mat={m.dark} s={[0.08, 0.64, 0.08]} at={[x, 0.32, z]} />))}
      <mesh geometry={box} material={m.glass} position={[0, 0.95, 0]} />
      <lineSegments geometry={edges} material={m.led} position={[0, 0.95, 0]} />
      <Box mat={hot} s={[0.6, 0.5, 0.6]} at={[0, 0.95, 0]} />
      <Box mat={m.steel} s={[0.62, 0.55, 0.03]} at={[0, 0.95, 0]} rot={[0.6, 0, 0]} />
      <Cyl mat={m.steel} r={0.16} h={0.36} at={[0, 1.44, 0]} seg={16} />
      {[-0.5, 0.5].map((z) => (
        <Cyl key={z} mat={m.steel} r={0.13} h={0.3} at={[0, 0.85, z]} axis="z" seg={16} />
      ))}
      <Cyl mat={m.yellow} r={0.07} h={0.3} at={[0.5, 0.95, 0]} axis="x" seg={12} />
      <Box mat={m.dark} s={[0.16, 0.16, 0.16]} at={[0.7, 0.95, 0]} />
    </group>
  );
}

// ---- Pyrolysis line ------------------------------------------------------------------------------------------------

function Auger({ m, hot, cut, spin }: ModelProps) {
  const flight = useHelix("x", -2.3, 2.3, 0.4, 0.4, 10, 0.03);
  return (
    <group>
      <Box mat={m.concrete} s={[5.4, 0.18, 1.4]} at={[-0.3, 0.09, 0]} />
      {[-1.5, 1.5].map((x) => (
        <Box key={x} mat={m.dark} s={[0.35, 1.0, 1.0]} at={[x, 0.68, 0]} />
      ))}
      <Shell m={m} mat={m.cladding} r={0.72} h={4.2} at={[0, 1.8, 0]} axis="x" cut={cut} seg={48} />
      {[-2.1, 2.1].map((x) => (
        <Ring key={x} mat={m.steel} r={0.72} tube={0.05} at={[x, 1.8, 0]} axis="x" />
      ))}
      {[-2.12, 2.12].map((x) => (
        <Ring key={x} mat={m.led} r={0.735} tube={0.014} at={[x, 1.8, 0]} axis="x" />
      ))}
      {/* Electric heater bands, in the unit's temperature colour */}
      {[-1.6, -0.8, 0, 0.8, 1.6].map((x) => (
        <Ring key={x} mat={hot} r={0.6} tube={0.045} at={[x, 1.8, 0]} axis="x" seg={36} />
      ))}
      <Cyl mat={m.glass} r={0.48} h={4.8} at={[0, 1.8, 0]} axis="x" open seg={36} />
      {[-2.4, 2.4].map((x) => (
        <group key={x}>
          <Ring mat={m.steel} r={0.5} tube={0.06} at={[x, 1.8, 0]} axis="x" />
          <Cyl mat={m.steel} r={0.52} h={0.06} at={[x + Math.sign(x) * 0.04, 1.8, 0]} axis="x" seg={32} />
        </group>
      ))}
      {/* Process volume: the bed along the screw */}
      <Cyl mat={hot} r={0.42} h={4.5} at={[0, 1.8, 0]} axis="x" seg={28} open theta={[Math.PI, Math.PI]} />
      <Box mat={hot} s={[4.5, 0.01, 0.84]} at={[0, 1.8, 0]} />
      <group position={[0, 1.8, 0]}>
        <Spin axis="x" speed={1.6} on={spin}>
          <Cyl mat={m.steel} r={0.07} h={5.0} at={[0, 0, 0]} axis="x" seg={12} />
          <mesh geometry={flight} material={m.steel} />
        </Spin>
      </group>
      {/* Drive */}
      <Box mat={m.dark} s={[1.2, 1.1, 0.7]} at={[-3.1, 0.65, 0]} />
      <Box mat={m.steel} s={[0.5, 0.55, 0.6]} at={[-2.8, 1.8, 0]} />
      <Cyl mat={m.steel} r={0.22} h={0.6} at={[-3.35, 1.8, 0]} axis="x" seg={20} />
      <Cyl mat={m.yellow} r={0.2} h={0.08} at={[-3.69, 1.8, 0]} axis="x" seg={20} />
      {/* Feed inlet: nozzle, rotary valve, hopper */}
      <Cyl mat={m.steel} r={0.16} h={0.62} at={[-2, 2.59, 0]} seg={16} />
      <Box mat={m.steel} s={[0.38, 0.3, 0.38]} at={[-2, 3.0, 0]} />
      <Cyl mat={m.paint} rTop={0.5} rBot={0.18} h={0.5} at={[-2, 3.4, 0]} seg={24} open />
      {/* Product outlet */}
      <Cyl mat={m.steel} r={0.2} h={0.6} at={[2, 2.6, 0]} seg={16} />
      <Ring mat={m.steel} r={0.22} tube={0.04} at={[2, 2.9, 0]} />
      {[-1, 0, 1].map((x) => (
        <Cyl key={x} mat={m.steel} r={0.04} h={0.25} at={[x, 2.6, -0.3]} seg={8} />
      ))}
    </group>
  );
}

function Cyclone({ m, hot, cut, spin }: ModelProps) {
  const vortex = useHelix("y", 4.3, 2.0, 0.5, 0.13, 5, 0.028);
  return (
    <group>
      <Legs m={m} r={1.02} h={3.3} />
      <Ring mat={m.dark} r={1.0} tube={0.06} at={[0, 3.3, 0]} />
      {[0, 1, 2, 3].map((i) => {
        const a = Math.PI / 4 + (i / 4) * TAU;
        return <Box key={i} mat={m.dark} s={[0.42, 0.08, 0.08]} at={[Math.cos(a) * 0.8, 3.3, Math.sin(a) * 0.8]} rot={[0, -a, 0]} />;
      })}
      <Shell m={m} rTop={0.6} rBot={0.14} h={1.4} at={[0, 2.6, 0]} cut={cut} />
      <Shell m={m} r={0.6} h={1.3} at={[0, 3.95, 0]} cut={cut} />
      <Cyl mat={m.steel} r={0.62} h={0.05} at={[0, 4.62, 0]} theta={cut ? CUT_V : undefined} seg={40} />
      <Cyl mat={m.steel} r={0.2} h={1.0} at={[0, 4.55, 0]} open seg={20} />
      <Cyl mat={m.steel} r={0.2} h={0.3} at={[0, 5.15, 0]} seg={20} />
      <Ring mat={m.steel} r={0.23} tube={0.04} at={[0, 5.3, 0]} />
      <Box mat={m.paint} s={[0.6, 0.42, 0.34]} at={[-0.75, 4.1, 0]} />
      <Box mat={m.steel} s={[0.04, 0.5, 0.42]} at={[-1.05, 4.1, 0]} />
      <Ring mat={m.led} r={0.606} tube={0.013} at={[0, 4.6, 0]} />
      <Ring mat={m.led} r={0.606} tube={0.013} at={[0, 3.3, 0]} />
      {/* Vortex, in the unit's temperature colour (direction of swirl only) */}
      <Spin axis="y" speed={-2.4} on={spin}>
        <mesh geometry={vortex} material={hot} />
      </Spin>
      <Cyl mat={m.steel} r={0.12} h={0.5} at={[0, 1.65, 0]} seg={16} />
      <Box mat={m.steel} s={[0.3, 0.22, 0.3]} at={[0, 1.36, 0]} />
    </group>
  );
}

function CoolingScrew({ m, hot, cut, spin }: ModelProps) {
  const flight = useHelix("z", -0.95, 0.95, 0.15, 0.15, 7, 0.02);
  return (
    <group>
      {[-0.7, 0.7].map((z) => (
        <Box key={z} mat={m.dark} s={[0.5, 0.92, 0.1]} at={[0, 0.46, z]} />
      ))}
      <Shell m={m} mat={m.cladding} r={0.3} h={2.0} at={[0, 1.2, 0]} axis="z" cut={cut} seg={32} />
      <Cyl mat={m.glass} r={0.2} h={2.1} at={[0, 1.2, 0]} axis="z" open seg={24} />
      {/* Process volume: char in the trough */}
      <Cyl mat={hot} r={0.17} h={2.0} at={[0, 1.2, 0]} axis="z" open seg={20} theta={[Math.PI * 1.5, Math.PI]} />
      <group position={[0, 1.2, 0]}>
        <Spin axis="z" speed={2.6} on={spin}>
          <Cyl mat={m.steel} r={0.035} h={2.1} at={[0, 0, 0]} axis="z" seg={8} />
          <mesh geometry={flight} material={m.steel} />
        </Spin>
      </group>
      {[-1.02, 1.02].map((z) => (
        <group key={z}>
          <Cyl mat={m.steel} r={0.32} h={0.05} at={[0, 1.2, z]} axis="z" seg={28} />
          <Ring mat={m.led} r={0.305} tube={0.011} at={[0, 1.2, z * 0.96]} axis="z" />
        </group>
      ))}
      <Box mat={m.steel} s={[0.4, 0.4, 0.35]} at={[0, 1.2, -1.25]} />
      <Cyl mat={m.steel} r={0.15} h={0.4} at={[0, 1.2, -1.62]} axis="z" seg={16} />
      <Cyl mat={m.steel} r={0.14} h={0.35} at={[0, 1.55, -0.85]} seg={16} />
      {[
        [0.32, 0.6],
        [-0.32, -0.6],
      ].map(([x, z]) => (
        <Cyl key={x} mat={m.steel} r={0.05} h={0.22} at={[x!, 1.2, z!]} axis="x" seg={10} />
      ))}
    </group>
  );
}

function Condenser({ m, cut }: ModelProps) {
  const tubes = useMemo(() => [[0, 0], ...Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * TAU) * 0.22, Math.sin((i / 6) * TAU) * 0.22])], []);
  return (
    <group>
      {[-0.85, 0.85].map((x) => (
        <group key={x}>
          {[-0.45, 0.45].map((z) => (
            <Box key={z} mat={m.dark} s={[0.12, 2.6, 0.12]} at={[x, 1.3, z]} />
          ))}
          <Box mat={m.dark} s={[0.14, 0.14, 1.04]} at={[x, 2.55, 0]} />
        </group>
      ))}
      <Shell m={m} mat={m.cladding} r={0.45} h={2.4} at={[0, 3, 0]} axis="x" cut={cut} seg={36} />
      {tubes.map(([y, z], i) => (
        <Cyl key={i} mat={m.steel} r={0.03} h={2.4} at={[0, 3 + y!, z!]} axis="x" seg={6} />
      ))}
      <Head mat={m.paint} r={0.45} at={[-1.2, 3, 0]} dir="-x" />
      <Head mat={m.paint} r={0.45} at={[1.2, 3, 0]} dir="+x" />
      {[-1.05, 1.05].map((x) => (
        <Ring key={x} mat={m.led} r={0.456} tube={0.012} at={[x, 3, 0]} axis="x" />
      ))}
      <Cyl mat={m.steel} r={0.16} h={0.3} at={[-1.45, 3, 0]} axis="x" seg={16} />
      <Cyl mat={m.steel} r={0.07} h={0.3} at={[-0.7, 3.55, 0]} seg={10} />
      <Cyl mat={m.steel} r={0.07} h={0.3} at={[0.7, 2.45, 0]} seg={10} />
      <Cyl mat={m.steel} r={0.06} h={0.25} at={[0.9, 2.45, 0]} seg={10} />
      <Cyl mat={m.steel} r={0.1} h={1.2} at={[1.0, 4.0, 0]} seg={12} />
      <Cyl mat={m.dark} r={0.15} h={0.1} at={[1.0, 4.62, 0]} seg={12} />
    </group>
  );
}

function Receiver({ m }: ModelProps) {
  return (
    <group>
      <Legs m={m} r={0.36} h={0.36} n={3} s={0.08} offset={H} />
      <Cyl mat={m.paint} r={0.5} h={1.2} at={[0, 0.95, 0]} seg={32} />
      <Cyl mat={m.paint} r={0.5} h={0.05} at={[0, 0.36, 0]} seg={32} />
      <Head mat={m.paint} r={0.5} at={[0, 1.55, 0]} dir="+y" />
      <Cyl mat={m.steel} r={0.06} h={0.22} at={[0, 1.78, 0]} seg={10} />
      <Box mat={m.glass} s={[0.06, 0.8, 0.06]} at={[0.52, 0.95, 0]} />
    </group>
  );
}

function CharBin({ m }: ModelProps) {
  return (
    <group>
      <Box mat={m.dark} s={[1.2, 0.14, 1.2]} at={[0, 0.07, 0]} />
      <Cyl mat={m.paint} r={0.55} h={0.85} at={[0, 0.57, 0]} seg={32} />
      <Cyl mat={m.steel} r={0.57} h={0.06} at={[0, 1.02, 0]} seg={32} />
      <Cyl mat={m.steel} r={0.12} h={0.15} at={[0, 1.1, 0]} seg={14} />
      <Ring mat={m.steel} r={0.56} tube={0.02} at={[0, 0.4, 0]} />
      <Ring mat={m.led} r={0.575} tube={0.012} at={[0, 0.98, 0]} />
    </group>
  );
}

// ---- Gasification line ---------------------------------------------------------------------------------------------

/** Height in the plant of a height on the conceptual gasifier profile (ReactorScene: 0.3 … 4.0). */
export const gasifierY = (y: number) => 1.6 + (y - 0.3) * (3.6 / 3.7);
const LINING = 0.88;

function latheBand(y0: number, y1: number, scale: number, theta: Theta | undefined, steps = 24) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((y1 - y0) * i) / steps;
    pts.push(new THREE.Vector2(innerRadius(y) * LINING * scale, gasifierY(y)));
  }
  return new THREE.LatheGeometry(pts, 48, theta?.[0] ?? 0, theta?.[1] ?? TAU);
}

interface GasifierProps extends ModelProps {
  zones: boolean;
  selectedZone: ZoneKey | null;
  onZone: (z: ZoneKey) => void;
  ghost: boolean;
}

function Gasifier({ m, hot, cut, zones, selectedZone, onZone, ghost }: GasifierProps) {
  const theta = cut ? CUT_V : undefined;
  const lining = useMemo(() => latheBand(0.3, 4.0, 1, theta, 40), [theta]);
  const bed = useMemo(() => latheBand(0.75, 3.95, 0.95, theta, 32), [theta]);
  const bands = useMemo(() => ZONES.map((z) => latheBand(z.y0, z.y1, 0.97, theta, 12)), [theta]);
  useEffect(
    () => () => {
      lining.dispose();
      bed.dispose();
      for (const b of bands) b.dispose();
    },
    [lining, bed, bands],
  );
  const zoneMats = useMemo(() => ZONES.map((z) => new THREE.MeshBasicMaterial({ color: z.color, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })), []);
  useEffect(() => () => zoneMats.forEach((x) => x.dispose()), [zoneMats]);
  const ty = gasifierY(2.05);
  const gy = gasifierY(0.72);
  return (
    <group>
      <Legs m={m} r={0.85} h={1.6} s={0.16} />
      <Ring mat={m.dark} r={1.06} tube={0.06} at={[0, 1.6, 0]} />
      <Shell m={m} rTop={1.05} rBot={0.22} h={0.6} at={[0, 1.3, 0]} cut={cut} seg={48} />
      <Shell m={m} mat={m.cladding} r={1.05} h={3.6} at={[0, 3.4, 0]} cut={cut} seg={56} />
      <Shell m={m} rTop={0.42} rBot={1.05} h={0.4} at={[0, 5.4, 0]} cut={cut} seg={48} />
      <mesh geometry={lining} material={m.refractory} />
      <mesh geometry={bed} material={hot} />
      {zones &&
        !ghost &&
        ZONES.map((z, i) => (
          <mesh
            key={z.key}
            geometry={bands[i]}
            material={zoneMats[i]}
            material-opacity={selectedZone === z.key ? 0.5 : 0.22}
            userData={{ noMerge: true }}
            onClick={(e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              onZone(z.key);
            }}
          />
        ))}
      {/* Grate */}
      <Ring mat={m.steel} r={0.55} tube={0.03} at={[0, gy, 0]} />
      {[-0.5, -0.25, 0, 0.25, 0.5].map((z) => (
        <Box key={z} mat={m.steel} s={[2 * Math.sqrt(0.84 * 0.84 - z * z), 0.03, 0.05]} at={[0, gy, z]} />
      ))}
      {/* Gasifying agent: bustle pipe and nozzles at the throat */}
      <Ring mat={m.steel} r={1.22} tube={0.07} at={[0, ty, 0]} />
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * TAU + Math.PI / 4;
        return <Cyl key={i} mat={m.steel} r={0.05} h={0.72} at={[Math.cos(a) * 0.9, ty, Math.sin(a) * 0.9]} axis="x" seg={10} />;
      })}
      {/* Syngas outlet below the grate, ash outlet at the bottom */}
      <Cyl mat={m.steel} r={0.17} h={0.5} at={[1.2, 1.85, 0]} axis="x" seg={18} />
      <Ring mat={m.steel} r={0.2} tube={0.04} at={[1.45, 1.85, 0]} axis="x" />
      <Cyl mat={m.steel} r={0.14} h={0.25} at={[0, 0.88, 0]} seg={16} />
      {/* Feed lock and hopper */}
      <Cyl mat={m.steel} r={0.3} h={0.3} at={[0, 5.75, 0]} seg={24} />
      <Box mat={m.steel} s={[0.42, 0.3, 0.42]} at={[0, 6.05, 0]} />
      <Cyl mat={m.paint} rTop={0.6} rBot={0.25} h={0.7} at={[0, 6.55, 0]} seg={28} open />
      <Ring mat={m.steel} r={0.6} tube={0.03} at={[0, 6.9, 0]} />
      {[1.6, 5.2].map((y) => (
        <group key={y}>
          <Ring mat={m.steel} r={1.08} tube={0.04} at={[0, y, 0]} />
          <Ring mat={m.led} r={1.07} tube={0.016} at={[0, y + (y < 3 ? 0.06 : -0.06), 0]} />
        </group>
      ))}
      {/* Access platform with hand rail (back half) */}
      <mesh material={m.dark} position={[0, 4.3, 0]} rotation={[-H, 0, 0]}>
        <ringGeometry args={[1.1, 1.75, 40, 1, 0, Math.PI]} />
      </mesh>
      <Ring mat={m.yellow} r={1.72} tube={0.025} at={[0, 5.2, 0]} arc={Math.PI} />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const a = f * Math.PI;
        return <Box key={f} mat={m.yellow} s={[0.04, 0.9, 0.04]} at={[Math.cos(a) * 1.72, 4.75, -Math.sin(a) * 1.72]} />;
      })}
    </group>
  );
}

function Blower({ m }: ModelProps) {
  return (
    <group>
      <Box mat={m.concrete} s={[2.1, 0.2, 1.2]} at={[-0.1, 0.1, 0]} />
      <Cyl mat={m.paint} r={0.5} h={0.42} at={[0, 0.72, 0]} axis="x" seg={32} />
      <Box mat={m.paint} s={[0.32, 0.5, 0.36]} at={[0, 1.3, 0]} />
      <Box mat={m.steel} s={[0.4, 0.05, 0.44]} at={[0, 1.56, 0]} />
      <Cyl mat={m.steel} r={0.16} h={0.2} at={[0, 1.66, 0]} seg={16} />
      <Box mat={m.dark} s={[0.5, 0.3, 0.4]} at={[-0.62, 0.35, 0]} />
      <Cyl mat={m.steel} r={0.26} h={0.6} at={[-0.62, 0.72, 0]} axis="x" seg={20} />
      <Cyl mat={m.yellow} r={0.22} h={0.06} at={[-0.95, 0.72, 0]} axis="x" seg={20} />
      <Cyl mat={m.steel} rTop={0.25} rBot={0.35} h={0.3} at={[0.38, 0.72, 0]} axis="x" seg={20} />
      <Box mat={m.dark} s={[0.45, 0.75, 0.75]} at={[0.75, 0.72, 0]} />
      {[-0.22, 0.22].map((x) => (
        <Ring key={x} mat={m.led} r={0.505} tube={0.012} at={[x, 0.72, 0]} axis="x" />
      ))}
    </group>
  );
}

function AshBin({ m }: ModelProps) {
  return (
    <group>
      <Box mat={m.dark} s={[1.0, 0.1, 1.0]} at={[0, 0.05, 0]} />
      <Cyl mat={m.paint} rTop={0.48} rBot={0.42} h={0.5} at={[0, 0.35, 0]} seg={28} />
      <Ring mat={m.steel} r={0.48} tube={0.025} at={[0, 0.6, 0]} />
      <Ring mat={m.led} r={0.43} tube={0.01} at={[0, 0.12, 0]} />
      <Cyl mat={m.steel} r={0.1} h={0.2} at={[0, 0.7, 0]} seg={12} />
    </group>
  );
}

function Scrubber({ m, cut }: ModelProps) {
  return (
    <group>
      <Cyl mat={m.paint} r={0.66} h={0.5} at={[0, 0.25, 0]} seg={32} />
      <Shell m={m} r={0.6} h={4.2} at={[0, 2.6, 0]} cut={cut} />
      <Head mat={m.paint} r={0.6} at={[0, 4.7, 0]} dir="+y" />
      {/* Packed beds on support grids, spray header, demister */}
      {[1.9, 3.3].map((y) => (
        <group key={y}>
          <Cyl mat={m.refractory} r={0.55} h={0.7} at={[0, y, 0]} seg={24} />
          <Cyl mat={m.steel} r={0.57} h={0.04} at={[0, y - 0.37, 0]} seg={24} />
        </group>
      ))}
      <Ring mat={m.steel} r={0.35} tube={0.03} at={[0, 4.2, 0]} />
      <Cyl mat={m.dark} r={0.56} h={0.12} at={[0, 4.5, 0]} seg={24} />
      <Cyl mat={m.steel} r={0.17} h={0.4} at={[-0.75, 1.0, 0]} axis="x" seg={18} />
      <Cyl mat={m.steel} r={0.17} h={0.55} at={[0, 5.05, 0]} seg={18} />
      <Ring mat={m.steel} r={0.2} tube={0.04} at={[0, 5.3, 0]} />
      {/* Scrubbing liquor loop (no computed stream) */}
      <Cyl mat={m.steel} r={0.18} h={0.35} at={[0.95, 0.35, 0.55]} axis="x" seg={16} />
      <Cyl mat={m.steel} r={0.05} h={3.9} at={[0.85, 2.35, 0.45]} seg={8} />
      <Cyl mat={m.steel} r={0.05} h={0.36} at={[0.7, 4.25, 0.45]} axis="x" seg={8} />
      <Ring mat={m.led} r={0.606} tube={0.013} at={[0, 0.52, 0]} />
      <Ring mat={m.led} r={0.606} tube={0.013} at={[0, 4.68, 0]} />
    </group>
  );
}

function Holder({ m }: ModelProps) {
  return (
    <group>
      <Cyl mat={m.concrete} r={1.6} h={0.2} at={[0, 0.1, 0]} seg={48} />
      <Cyl mat={m.paint} r={1.3} h={2.8} at={[0, 1.6, 0]} seg={56} />
      <Head mat={m.paint} r={1.3} at={[0, 3.0, 0]} dir="+y" depth={0.35} />
      {[1.0, 2.0].map((y) => (
        <Ring key={y} mat={m.steel} r={1.31} tube={0.025} at={[0, y, 0]} />
      ))}
      {Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * TAU;
        return <Box key={i} mat={m.dark} s={[0.1, 3.6, 0.1]} at={[Math.cos(a) * 1.45, 1.8, Math.sin(a) * 1.45]} />;
      })}
      <Ring mat={m.dark} r={1.45} tube={0.05} at={[0, 3.6, 0]} />
      <Ring mat={m.led} r={1.315} tube={0.016} at={[0, 2.95, 0]} />
      <Ring mat={m.led} r={1.315} tube={0.016} at={[0, 0.26, 0]} />
      <Cyl mat={m.steel} r={0.17} h={0.4} at={[-1.4, 2.6, 0]} axis="x" seg={18} />
      <Cyl mat={m.steel} r={0.15} h={0.35} at={[1.4, 1.0, 0]} axis="x" seg={18} />
      {/* Outlet valve and battery-limit flange */}
      <Box mat={m.steel} s={[0.26, 0.26, 0.26]} at={[2.1, 1.0, 0]} />
      <Cyl mat={m.steel} r={0.025} h={0.3} at={[2.1, 1.25, 0]} seg={8} />
      <Ring mat={m.yellow} r={0.14} tube={0.02} at={[2.1, 1.4, 0]} />
      <Cyl mat={m.led} r={0.22} h={0.04} at={[3.0, 1.0, 0]} axis="x" seg={24} />
    </group>
  );
}

// ---- Equipment wrapper ---------------------------------------------------------------------------------------------

/** Centre and size of the glow above a hot unit (additive sprite; no light sources, which are costly). */
const GLOW: Partial<Record<string, { at: Vec; scale: [number, number] }>> = {
  "R-201": { at: [0, 1.8, 0], scale: [6, 2.6] },
  "R-301": { at: [0, 3.4, 0], scale: [3.6, 5.6] },
  "S-202": { at: [0, 3.2, 0], scale: [2.2, 3.6] },
};

function Glow({ texture, color, strength, at, scale }: { texture: THREE.Texture; color: string; strength: number; at: Vec; scale: [number, number] }) {
  const mat = useMemo(() => new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), [texture]);
  useEffect(() => () => mat.dispose(), [mat]);
  useLayoutEffect(() => {
    mat.color.set(color);
    mat.opacity = Math.min(0.55, strength * 0.4);
  }, [mat, color, strength]);
  return <sprite material={mat} position={at} scale={[scale[0], scale[1], 1]} raycast={() => null} />;
}

function Model({ shape, ...p }: { shape: Equipment["shape"] } & GasifierProps) {
  switch (shape) {
    case "silo":
      return <Silo {...p} />;
    case "conveyor":
      return <Conveyor {...p} />;
    case "shredder":
      return <Shredder {...p} />;
    case "dryer":
      return <Dryer {...p} />;
    case "splitter":
      return <Splitter {...p} />;
    case "auger":
      return <Auger {...p} />;
    case "cyclone":
      return <Cyclone {...p} />;
    case "coolingScrew":
      return <CoolingScrew {...p} />;
    case "condenser":
      return <Condenser {...p} />;
    case "receiver":
      return <Receiver {...p} />;
    case "charBin":
      return <CharBin {...p} />;
    case "gasifier":
      return <Gasifier {...p} />;
    case "blower":
      return <Blower {...p} />;
    case "ashBin":
      return <AshBin {...p} />;
    case "scrubber":
      return <Scrubber {...p} />;
    case "holder":
      return <Holder {...p} />;
  }
}

/** Plan radius of the selection ring. */
const RING: Partial<Record<Equipment["shape"], number>> = { conveyor: 1.2, auger: 2.8, dryer: 2.6, holder: 1.8, gasifier: 1.5, silo: 1.6 };

export interface EquipmentModelProps {
  eq: Equipment;
  state: EquipmentState;
  /** Computed outlet temperature of a modelled unit (playback temperature where one is shown). */
  temperature: number | null;
  scale: readonly [number, number];
  mats: SceneMats;
  cut: boolean;
  spin: boolean;
  zones: boolean;
  selected: boolean;
  hovered: boolean;
  selectedZone: ZoneKey | null;
  /** Shadow maps on: equipment casts shadows. Off: a soft blob under it. */
  shadows: boolean;
  onPick: (eq: Equipment) => void;
  onHover: (id: string | null) => void;
  onFocus: (id: string) => void;
  onZone: (z: ZoneKey) => void;
}

export const EquipmentModel = memo(function EquipmentModel(p: EquipmentModelProps) {
  const ghost = p.state === "inactive";
  const m = ghost ? p.mats.ghost : p.mats.live;
  const t = p.state === "modelled" ? p.temperature : null;
  const { mat: hot, color, glow } = useHotMaterial(t, p.scale, ghost ? 0.08 : 0.62);
  const body = useRef<THREE.Group>(null);
  const invalidate = useThree((s) => s.invalidate);

  // Static parts are merged into one mesh per material (about 20 draw calls → 5–9 per piece of equipment); the
  // originals stay, hidden, for picking. Moving parts and zone bands (userData.noMerge) stay separate. Opaque parts
  // cast and receive shadows; glass, light strips and ghosts do not.
  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    const originals: THREE.Mesh[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o.userData.noMerge) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(mesh.material)) originals.push(mesh);
      for (const c of o.children) walk(c);
    };
    walk(root);
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const byMat = new Map<THREE.Material, THREE.Mesh[]>();
    for (const m of originals) byMat.set(m.material as THREE.Material, [...(byMat.get(m.material as THREE.Material) ?? []), m]);
    const merged: THREE.Mesh[] = [];
    const shadowsFor = (mat: THREE.Material) => p.shadows && !mat.transparent && !(mat instanceof THREE.MeshBasicMaterial);
    for (const [mat, meshes] of byMat) {
      const parts = meshes.map((m) => {
        const g = m.geometry.index ? m.geometry.clone() : m.geometry.toNonIndexed();
        return g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      });
      const indexed = parts.filter((g) => g.index);
      const geom = meshes.length > 1 && indexed.length === parts.length ? mergeGeometries(parts, false) : null;
      parts.forEach((g) => g.dispose());
      if (!geom) {
        for (const m of meshes) m.castShadow = m.receiveShadow = shadowsFor(mat);
        continue;
      }
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = mesh.receiveShadow = shadowsFor(mat);
      mesh.raycast = () => {};
      mesh.userData.noMerge = true;
      root.add(mesh);
      merged.push(mesh);
      for (const m of meshes) m.visible = false;
    }
    invalidate();
    return () => {
      for (const m of merged) {
        root.remove(m);
        m.geometry.dispose();
      }
      for (const m of originals) m.visible = true;
    };
  }, [p.state, p.cut, p.zones, p.shadows, invalidate]);

  const glowAt = GLOW[p.eq.id];
  const ringR = RING[p.eq.shape] ?? Math.max(0.8, p.eq.focus.r * 0.6);
  return (
    <group
      position={p.eq.pos}
      onClick={(e) => {
        e.stopPropagation();
        p.onPick(p.eq);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        p.onFocus(p.eq.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        p.onHover(p.eq.id);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        p.onHover(null);
        document.body.style.cursor = "";
      }}
    >
      <group ref={body}>
        <Model shape={p.eq.shape} m={m} hot={hot} cut={p.cut} spin={p.spin && !ghost} zones={p.zones} selectedZone={p.selectedZone} onZone={p.onZone} ghost={ghost} />
      </group>
      {!p.shadows && !ghost && (
        <mesh material={p.mats.blob} position={[0, 0.012, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
          <planeGeometry args={[ringR * 2.6, ringR * 2.6]} />
        </mesh>
      )}
      {glowAt && t !== null && color !== NO_TEMPERATURE && <Glow texture={p.mats.glowTexture} color={color} strength={glow} at={glowAt.at} scale={glowAt.scale} />}
      {(p.selected || p.hovered) && <SelectionRing r={ringR} strong={p.selected} color={`#${p.mats.live.led.color.getHexString()}`} />}
    </group>
  );
});

function SelectionRing({ r, strong, color }: { r: number; strong: boolean; color: string }) {
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (mat.current && strong) mat.current.opacity = 0.6 + 0.35 * Math.sin(clock.getElapsedTime() * 3);
  });
  return (
    <group raycast={() => null}>
      <mesh position={[0, 0.03, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
        <ringGeometry args={[r + 0.1, r + (strong ? 0.24 : 0.17), 64]} />
        <meshBasicMaterial ref={mat} color={color} transparent opacity={strong ? 0.9 : 0.45} toneMapped={false} depthWrite={false} />
      </mesh>
      {strong && (
        <mesh position={[0, 0.025, 0]} rotation={[-H, 0, 0]} raycast={() => null}>
          <circleGeometry args={[r + 0.1, 64]} />
          <meshBasicMaterial color={color} transparent opacity={0.07} toneMapped={false} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

// ---- Labels --------------------------------------------------------------------------------------------------------

const STATE_NOTE: Record<EquipmentState, string> = {
  modelled: "",
  boundary: "boundary",
  passthrough: "not modelled",
  placeholder: "not modelled",
  idle: "",
  inactive: "not in route",
};

/** Camera distance below which labels show equipment names. */
const LABEL_NEAR = 21;

/** Tag label above a piece of equipment: tag, name and, for a modelled unit, its computed temperature. */
export function EquipmentLabel({
  eq,
  state,
  temperature,
  selected,
  hovered,
  onPick,
  onHover,
}: {
  eq: Equipment;
  state: EquipmentState;
  temperature: number | null;
  selected: boolean;
  hovered: boolean;
  onPick: (eq: Equipment) => void;
  onHover: (id: string | null) => void;
}) {
  const active = state !== "inactive";
  const note = STATE_NOTE[state];
  // The overview shows tags (and temperatures) only; names appear when the camera is close, or on hover and
  // selection. Toggled on the DOM node from the frame loop, so moving the camera re-renders nothing.
  const details = useRef<HTMLSpanElement>(null);
  const camera = useThree((s) => s.camera);
  const at = useMemo(() => new THREE.Vector3(eq.pos[0], eq.labelY, eq.pos[2]), [eq]);
  const force = selected || hovered;
  const shown = useRef<boolean | null>(null);
  useFrame(() => {
    const show = force || camera.position.distanceTo(at) < LABEL_NEAR;
    if (show !== shown.current && details.current) {
      shown.current = show;
      details.current.style.display = show ? "contents" : "none";
    }
  });
  useLayoutEffect(() => {
    shown.current = null;
  }, [force, state]);
  return (
    <Html position={[eq.pos[0], eq.labelY, eq.pos[2]]} center zIndexRange={[40, 0]}>
      <button
        type="button"
        aria-label={`${eq.id} ${eq.name}${state === "modelled" && temperature !== null ? `, ${temperature.toFixed(0)} °C` : ""}${note ? `, ${note}` : ""}`}
        aria-pressed={selected}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onPointerEnter={() => onHover(eq.id)}
        onPointerLeave={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          onPick(eq);
        }}
        className={`flex items-center gap-1.5 rounded-md border px-1.5 py-[3px] text-[11px] whitespace-nowrap transition-[border-color,box-shadow,opacity] duration-(--duration-fast) ${
          selected
            ? "border-accent-2 bg-raised/90 shadow-[0_0_18px_-4px_var(--color-accent-2)]"
            : active
              ? "border-accent/45 bg-panel/75 hover:border-accent-2 hover:shadow-[0_0_14px_-5px_var(--color-accent)]"
              : "border-border-strong/35 bg-panel/60 opacity-60 hover:opacity-100"
        } ${eq.kind === "auxiliary" || eq.kind === "placeholder" ? "border-dashed" : ""}`}
      >
        <span className={`num font-medium ${active || selected ? "text-accent" : "text-text-secondary"}`}>{eq.id}</span>
        <span ref={details} style={{ display: "none" }}>
          <span className="text-text-primary">{eq.name}</span>
          {note && <span className="num text-[10px] text-text-secondary">{note}</span>}
        </span>
        {state === "modelled" && temperature !== null && <span className="num font-medium text-accent-2">{temperature.toFixed(0)} °C</span>}
      </button>
    </Html>
  );
}
