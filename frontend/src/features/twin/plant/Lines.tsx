/**
 * Material-flow lines of the Digital Twin plant: glass pipes and conveyor casings routed nozzle to nozzle, flanges and
 * pipe supports, light pulses that show the flow direction, and particles whose density along each line follows the
 * stream's computed mass flow (D-DT-5). Pulse and particle speed are fixed and carry no meaning.
 */
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { STREAM_COLOR } from "../twinModel";
import { MAX_STREAM_PARTICLES, particleCount, type PlantState, type PlantStream, type Segment, SEGMENTS, type V3 } from "./plantModel";

type Uniform<T> = { value: T };

const PIPE_R = { pipe: 0.13, conveyor: 0.17, placeholder: 0.06, direct: 0.08 } as const;
const NEUTRAL = "#5f7699";

// ---- Geometry ------------------------------------------------------------------------------------------------------

/** Polyline with rounded corners (pipe bends). */
function roundedPath(pts: THREE.Vector3[], radius = 0.32) {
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

const v = (p: V3) => new THREE.Vector3(p[0], p[1], p[2]);

/** Flange rings (segment ends and every ~2.4 units of straight run) and vertical supports under elevated runs. */
function structure(segments: Segment[]) {
  const flanges: { at: THREE.Vector3; q: THREE.Quaternion; r: number }[] = [];
  const posts: { at: THREE.Vector3; h: number }[] = [];
  const Z = new THREE.Vector3(0, 0, 1);
  for (const seg of segments) {
    if (seg.kind !== "pipe" && seg.kind !== "conveyor") continue;
    const r = PIPE_R[seg.kind] + 0.04;
    const pts = seg.points.map(v);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const d = b.clone().sub(a);
      const len = d.length();
      const dir = d.clone().normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(Z, dir);
      const n = Math.max(0, Math.floor(len / 2.4));
      if (i === 0) flanges.push({ at: a.clone(), q, r });
      for (let k = 1; k <= n; k++) {
        const f = k / (n + 1);
        if (len > 1.2) flanges.push({ at: a.clone().addScaledVector(d, f), q, r });
      }
      if (i === pts.length - 2) flanges.push({ at: b.clone(), q, r });
      // Supports under horizontal runs above head height.
      if (Math.abs(dir.y) < 0.05 && a.y > 1.4 && len > 1.0) {
        const m = Math.max(1, Math.round(len / 3.2));
        for (let k = 0; k < m; k++) {
          const at = a.clone().addScaledVector(d, (k + 0.5) / m);
          posts.push({ at: new THREE.Vector3(at.x, (at.y - r) / 2, at.z), h: at.y - r });
        }
      }
    }
  }
  return { flanges, posts };
}

// ---- Shaders -------------------------------------------------------------------------------------------------------

const VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec2 vUv;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vUv = uv;
  gl_Position = projectionMatrix * mv;
}`;

/** Stream core: stream colour with travelling pulses (bright head leads, so they read as direction). */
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
  if (uDash > 0.5 && fract(s / 0.34) > 0.5) discard;
  float ph = fract((s - uTime * 1.1) / 1.6);
  float pulse = pow(ph, 6.0) * uFlow;
  float f = 1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float body = mix(0.2, 0.72, uActive) + 0.5 * uHi;
  vec3 col = uColor * body * (1.0 - 0.3 * f) + uColor * pulse * 1.8 + vec3(pulse * 0.35);
  gl_FragColor = vec4(col, mix(0.3, 1.0, uActive));
  #include <colorspace_fragment>
}`;

/** Glass casing: faint tint, bright fresnel rim; stronger when selected. */
const GLASS_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uOpacity;
uniform float uHi;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  float f = pow(1.0 - clamp(abs(dot(n, normalize(vV))), 0.0, 1.0), 2.2);
  vec3 col = uTint * (0.25 + 0.4 * uHi) + uTint * f * (1.1 + uHi);
  gl_FragColor = vec4(col, clamp(uOpacity + f * (0.45 + 0.3 * uHi), 0.0, 0.9));
  #include <colorspace_fragment>
}`;

// ---- Pipes ---------------------------------------------------------------------------------------------------------

interface PipeProps {
  seg: Segment;
  /** Stream running in this segment, if any. */
  stream: PlantStream | null;
  selected: boolean;
  hovered: boolean;
  flow: boolean;
  time: Uniform<number>;
  accent: string;
  onPick: (streamId: string) => void;
  onHover: (streamId: string | null) => void;
}

const Pipe = memo(function Pipe({ seg, stream, selected, hovered, flow, time, accent, onPick, onHover }: PipeProps) {
  const invalidate = useThree((s) => s.invalidate);
  const placeholder = seg.kind === "placeholder";
  const r = PIPE_R[seg.kind as keyof typeof PIPE_R] ?? 0.12;
  const g = useMemo(() => {
    const path = roundedPath(seg.points.map(v));
    const len = path.getLength();
    const segs = Math.min(240, Math.max(10, Math.round(len * 10)));
    return { core: new THREE.TubeGeometry(path, segs, 0.035, 6, false), shell: new THREE.TubeGeometry(path, segs, r, 14, false), len };
  }, [seg, r]);
  const mats = useMemo(() => {
    const core = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: CORE_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uTime: time,
        uLen: { value: g.len },
        uFlow: { value: 0 },
        uActive: { value: 0 },
        uHi: { value: 0 },
        uDash: { value: placeholder ? 1 : 0 },
      },
      transparent: true,
    });
    const shell = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: GLASS_FRAG,
      uniforms: { uTint: { value: new THREE.Color() }, uOpacity: { value: 0.05 }, uHi: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return { core, shell };
  }, [g, time, placeholder]);
  useEffect(
    () => () => {
      g.core.dispose();
      g.shell.dispose();
      mats.core.dispose();
      mats.shell.dispose();
    },
    [g, mats],
  );
  const active = !!stream && !placeholder;
  const color = active ? (STREAM_COLOR[stream.kind] ?? NEUTRAL) : NEUTRAL;
  useLayoutEffect(() => {
    const hi = selected ? 1 : hovered ? 0.55 : 0;
    const c = mats.core.uniforms;
    c.uColor!.value.set(color);
    c.uFlow!.value = flow && active ? 1 : 0;
    c.uActive!.value = active ? 1 : 0;
    c.uHi!.value = hi;
    const s = mats.shell.uniforms;
    s.uTint!.value.set(active ? accent : NEUTRAL);
    s.uOpacity!.value = active ? 0.06 : 0.02;
    s.uHi!.value = hi;
    invalidate();
  }, [mats, color, active, flow, selected, hovered, accent, invalidate]);

  return (
    <group>
      <mesh geometry={g.core} material={mats.core} raycast={() => null} />
      <mesh
        geometry={g.shell}
        material={mats.shell}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (stream) onPick(stream.id);
        }}
        onPointerOver={(e) => {
          if (!stream) return;
          e.stopPropagation();
          onHover(stream.id);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          if (!stream) return;
          onHover(null);
          document.body.style.cursor = "";
        }}
      />
    </group>
  );
});

/** Straight line for a connection the plant has no path for (drawn so no computed stream goes missing). */
function DirectLine({ stream, time, accent, onPick }: { stream: PlantStream; time: Uniform<number>; accent: string; onPick: (id: string) => void }) {
  const seg = useMemo<Segment>(() => ({ id: `direct:${stream.id}`, kind: "pipe", points: stream.points }), [stream]);
  return <Pipe seg={seg} stream={stream} selected={false} hovered={false} flow={false} time={time} accent={accent} onPick={onPick} onHover={() => {}} />;
}

// ---- Structure (instanced) -----------------------------------------------------------------------------------------

function Structure({ steel, dark }: { steel: THREE.Material; dark: THREE.Material }) {
  const { flanges, posts } = useMemo(() => structure(SEGMENTS), []);
  const flangeRef = useRef<THREE.InstancedMesh>(null);
  const postRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const f = flangeRef.current;
    if (f) {
      flanges.forEach((x, i) => {
        o.position.copy(x.at);
        o.quaternion.copy(x.q);
        o.scale.setScalar(x.r);
        o.updateMatrix();
        f.setMatrixAt(i, o.matrix);
      });
      f.instanceMatrix.needsUpdate = true;
    }
    const p = postRef.current;
    if (p) {
      o.quaternion.identity();
      posts.forEach((x, i) => {
        o.position.copy(x.at);
        o.scale.set(1, x.h, 1);
        o.updateMatrix();
        p.setMatrixAt(i, o.matrix);
      });
      p.instanceMatrix.needsUpdate = true;
    }
  }, [flanges, posts]);
  return (
    <>
      <instancedMesh ref={flangeRef} args={[undefined, steel, flanges.length]} raycast={() => null} castShadow>
        <torusGeometry args={[1, 0.22, 6, 20]} />
      </instancedMesh>
      <instancedMesh ref={postRef} args={[undefined, dark, posts.length]} raycast={() => null} castShadow receiveShadow>
        <boxGeometry args={[0.09, 1, 0.09]} />
      </instancedMesh>
    </>
  );
}

// ---- Particles -----------------------------------------------------------------------------------------------------

/** Cumulative lengths of a polyline, for sampling by arc length. */
function sampler(points: V3[]) {
  const pts = points.map(v);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
  const total = cum[cum.length - 1]!;
  return {
    total,
    at(s: number, out: THREE.Vector3) {
      let lo = 0;
      let hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid]! <= s) lo = mid;
        else hi = mid;
      }
      const span = cum[hi]! - cum[lo]!;
      return out.lerpVectors(pts[lo]!, pts[hi]!, span > 0 ? (s - cum[lo]!) / span : 0);
    },
  };
}

const SPEED = 1.3; // scene units per second; fixed, not physical (D-DT-5)

function StreamParticles({ stream, count, time, solid }: { stream: PlantStream; count: number; time: Uniform<number>; solid: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const s = useMemo(() => sampler(stream.points), [stream.points]);
  const color = STREAM_COLOR[stream.kind] ?? NEUTRAL;
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), p: new THREE.Vector3(), t: -1 }), []);
  const place = () => {
    const m = ref.current;
    if (!m || s.total <= 0) return;
    if (tmp.t === time.value) return;
    tmp.t = time.value;
    const offset = time.value * SPEED;
    for (let i = 0; i < count; i++) {
      const at = (offset + (i * s.total) / count) % s.total;
      s.at(at, tmp.p);
      tmp.o.position.copy(tmp.p);
      // Solids tumble a little so they read as chips; gas and vapour are round.
      if (solid) tmp.o.rotation.set(i * 1.7 + at, i * 0.9, 0);
      tmp.o.updateMatrix();
      m.setMatrixAt(i, tmp.o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => {
    tmp.t = -1;
    place();
  });
  useFrame(place);
  if (count === 0) return null;
  return (
    <instancedMesh key={count} ref={ref} args={[undefined, undefined, count]} raycast={() => null} frustumCulled={false}>
      {solid ? <boxGeometry args={[0.1, 0.07, 0.08]} /> : <icosahedronGeometry args={[0.065, 0]} />}
      <meshBasicMaterial color={color} toneMapped={false} transparent opacity={solid ? 1 : 0.9} />
    </instancedMesh>
  );
}

// ---- Lines ---------------------------------------------------------------------------------------------------------

export interface LinesProps {
  plant: PlantState;
  flow: boolean;
  selectedStream: string | null;
  hoveredStream: string | null;
  time: Uniform<number>;
  accent: string;
  steel: THREE.Material;
  dark: THREE.Material;
  onPick: (streamId: string) => void;
  onHover: (streamId: string | null) => void;
}

export function Lines(p: LinesProps) {
  const byId = useMemo(() => new Map(p.plant.streams.map((x) => [x.id, x])), [p.plant.streams]);
  const maxMass = useMemo(() => Math.max(0, ...p.plant.streams.map((x) => x.data?.mass_kg_h ?? 0)), [p.plant.streams]);
  return (
    <group>
      {SEGMENTS.filter((x) => x.kind !== "internal" && x.kind !== "belt").map((seg) => {
        const id = p.plant.segmentStream.get(seg.id);
        const stream = id ? (byId.get(id) ?? null) : null;
        return (
          <Pipe
            key={seg.id}
            seg={seg}
            stream={stream}
            selected={!!stream && stream.id === p.selectedStream}
            hovered={!!stream && stream.id === p.hoveredStream}
            flow={p.flow}
            time={p.time}
            accent={p.accent}
            onPick={p.onPick}
            onHover={p.onHover}
          />
        );
      })}
      {p.plant.streams
        .filter((x) => x.direct)
        .map((x) => (
          <DirectLine key={x.id} stream={x} time={p.time} accent={p.accent} onPick={p.onPick} />
        ))}
      <Structure steel={p.steel} dark={p.dark} />
      {p.plant.hasData &&
        p.plant.streams.map((x) => (
          <StreamParticles
            key={x.id}
            stream={x}
            count={Math.min(MAX_STREAM_PARTICLES, particleCount(x.data?.mass_kg_h ?? 0, maxMass, x.length))}
            time={p.time}
            solid={x.kind === "solid"}
          />
        ))}
    </group>
  );
}
