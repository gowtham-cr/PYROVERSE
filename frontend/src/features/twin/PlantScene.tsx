/**
 * Plant scene of the Digital Twin v1 (M6): the units and streams of one saved run.
 * Conceptual geometry, not to scale. Each 0-D unit is drawn uniformly at its computed outlet temperature; particle
 * density follows each stream's computed mass flow; particle speed carries no meaning (MSD §4–§5).
 */
import { Grid, Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { type ComponentRef, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { TwinStream, TwinUnit } from "../../api/client";
import { scenePalette } from "../../theme/tokens";
import { profile, ZONES } from "./ReactorScene";
import { layout, particleCounts, type PlantNode, STREAM_COLOR, temperatureColor } from "./twinModel";

export type Selection = { kind: "unit" | "stream" | "node"; id: string } | null;

const Y = 1.2;

function Gasifier({ color, zones }: { color: string; zones: boolean }) {
  // The conceptual downdraft vessel of the stand-alone view, drawn uniformly at the equilibrium temperature.
  const shell = useMemo(() => new THREE.LatheGeometry(profile(0.3, 4.0, 1.0), 64), []);
  return (
    <group position={[0, -0.25, 0]} scale={0.5}>
      <mesh geometry={shell}>
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.55} metalness={0.25} side={THREE.DoubleSide} />
      </mesh>
      {zones &&
        ZONES.map((z) => (
          <mesh key={z.key} position={[0, (z.y0 + z.y1) / 2, 0]}>
            <cylinderGeometry args={[1.18, 1.18, z.y1 - z.y0, 48, 1, true]} />
            <meshBasicMaterial color={z.color} wireframe transparent opacity={0.35} />
          </mesh>
        ))}
    </group>
  );
}

function UnitBody({ node, color, zones }: { node: PlantNode; color: string; zones: boolean }) {
  const mat = <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.55} metalness={0.25} />;
  switch (node.kind) {
    case "gasifier":
      return <Gasifier color={color} zones={zones} />;
    case "pyrolyzer":
      return (
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.55, 0.55, 2.0, 40]} />
          {mat}
        </mesh>
      );
    case "separator":
      return (
        <group>
          <mesh position={[0, 0.35, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 0.7, 32]} />
            {mat}
          </mesh>
          <mesh position={[0, -0.35, 0]}>
            <cylinderGeometry args={[0.45, 0.12, 0.7, 32]} />
            {mat}
          </mesh>
        </group>
      );
    case "transfer":
      return (
        <mesh>
          <boxGeometry args={[0.9, 0.6, 0.6]} />
          {mat}
        </mesh>
      );
    case "splitter":
      return (
        <mesh>
          <boxGeometry args={[0.6, 0.5, 0.9]} />
          {mat}
        </mesh>
      );
    default:
      return null;
  }
}

function BoundaryBody({ node }: { node: PlantNode }) {
  const c = "#a8b4c6";
  if (node.kind === "source") {
    return (
      <mesh rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.45, 0.8, 32, 1, true]} />
        <meshStandardMaterial color={c} metalness={0.35} roughness={0.5} side={THREE.DoubleSide} />
      </mesh>
    );
  }
  return (
    <mesh>
      <cylinderGeometry args={[0.38, 0.38, 0.7, 32]} />
      <meshStandardMaterial color={c} metalness={0.35} roughness={0.5} />
    </mesh>
  );
}

function Particles({ curve, count, color, phase }: { curve: THREE.CatmullRomCurve3; count: number; color: string; phase: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = clock.getElapsedTime() * 0.12; // fixed, non-physical speed (MSD §5)
    for (let i = 0; i < count; i++) {
      dummy.position.copy(curve.getPointAt((t + phase + i / count) % 1));
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });
  if (count === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.07, 10, 10]} />
      <meshBasicMaterial color={color} />
    </instancedMesh>
  );
}

function Pipe({ stream, curve, count, selected, onSelect, index }: { stream: TwinStream; curve: THREE.CatmullRomCurve3; count: number; selected: boolean; onSelect: () => void; index: number }) {
  const geom = useMemo(() => new THREE.TubeGeometry(curve, 48, selected ? 0.07 : 0.045, 8, false), [curve, selected]);
  const color = STREAM_COLOR[stream.kind] ?? "#94a3b8";
  return (
    <group>
      <mesh
        geometry={geom}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        onPointerOver={() => (document.body.style.cursor = "pointer")}
        onPointerOut={() => (document.body.style.cursor = "")}
      >
        <meshStandardMaterial color={color} transparent opacity={selected ? 0.9 : 0.45} emissive={color} emissiveIntensity={0.15} />
      </mesh>
      <Particles curve={curve} count={count} color={color} phase={index * 0.137} />
    </group>
  );
}

export interface PlantSceneProps {
  units: TwinUnit[];
  streams: TwinStream[];
  scale: readonly [number, number];
  /** Temperature drawn for a unit during playback (overrides the steady outlet temperature). */
  playbackTemperature: Record<string, number>;
  showLabels: boolean;
  showZones: boolean;
  autoRotate: boolean;
  resetNonce: number;
  selection: Selection;
  onSelect: (s: Selection) => void;
}

export function PlantScene(p: PlantSceneProps) {
  const nodes = useMemo(() => layout(p.units, p.streams), [p.units, p.streams]);
  const pos = useMemo(() => new Map(nodes.map((n) => [n.id, new THREE.Vector3(n.x, Y, n.z)])), [nodes]);
  const counts = useMemo(() => particleCounts(p.streams), [p.streams]);
  const curves = useMemo(
    () =>
      Object.fromEntries(
        p.streams.map((s, i) => {
          const a = pos.get(s.source)!.clone().add(new THREE.Vector3(0.7, 0.1, 0));
          const b = pos.get(s.target)!.clone().add(new THREE.Vector3(-0.7, 0.1, 0));
          const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, 0.9 + 0.15 * (i % 3), 0));
          return [s.id, new THREE.CatmullRomCurve3([a, mid, b])];
        }),
      ),
    [p.streams, pos],
  );
  const span = Math.max(...nodes.map((n) => Math.abs(n.x)), 4);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const [ready, setReady] = useState(false);
  const pal = useMemo(scenePalette, []);
  const depthSpan = Math.max(...nodes.map((n) => Math.abs(n.z)), 2);
  // Raised, slightly oblique view so units sharing a flow column (separated in z) do not overlap on screen.
  const home: [number, number, number] = [span * 0.25, span * 1.15 + depthSpan + 4, span * 1.25 + depthSpan * 1.6 + 5];
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    c.object.position.set(...home);
    c.target.set(0, Y, 0);
    c.update();
  }, [p.resetNonce, ready]);

  return (
    <Canvas onCreated={() => setReady(true)} camera={{ position: home, fov: 40, near: 0.1, far: 200 }} dpr={[1, 2]} gl={{ antialias: true }} onPointerMissed={() => p.onSelect(null)}>
      <color attach="background" args={[pal.base]} />
      <hemisphereLight args={["#cfe8ff", pal.panel, 0.6]} />
      <directionalLight position={[6, 10, 6]} intensity={1.4} />
      <directionalLight position={[-8, 5, -6]} intensity={0.45} color={pal.accent2} />
      <Grid args={[80, 80]} cellSize={0.5} cellThickness={0.6} cellColor={pal.border} sectionSize={4} sectionThickness={1} sectionColor={pal.section} fadeDistance={60} fadeStrength={1.5} infiniteGrid />
      {nodes.map((n) => {
        const u = n.unit;
        const t = u ? (p.playbackTemperature[u.id] ?? u.temperature_c) : null;
        const color = temperatureColor(t, p.scale);
        const sel = p.selection?.id === n.id;
        return (
          <group
            key={n.id}
            position={pos.get(n.id)!}
            onClick={(e) => {
              e.stopPropagation();
              p.onSelect({ kind: u ? "unit" : "node", id: n.id });
            }}
            onPointerOver={() => (document.body.style.cursor = "pointer")}
            onPointerOut={() => (document.body.style.cursor = "")}
          >
            {u ? <UnitBody node={n} color={color} zones={p.showZones} /> : <BoundaryBody node={n} />}
            {sel && (
              <mesh position={[0, -0.95, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.85, 0.95, 48]} />
                <meshBasicMaterial color={pal.accent2} toneMapped={false} />
              </mesh>
            )}
            {p.showLabels && ready && (
              <Html position={[0, u?.kind === "gasifier" ? 1.9 : 1.1, 0]} center distanceFactor={14} zIndexRange={[10, 0]}>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onSelect({ kind: u ? "unit" : "node", id: n.id });
                  }}
                  className="num pointer-events-auto rounded-md border bg-base/80 px-1.5 py-0.5 text-[11px] whitespace-nowrap text-text-primary"
                  style={{ borderColor: u ? color : pal.muted }}
                >
                  {u ? `${u.id} · ${t === null ? "—" : `${t.toFixed(0)} °C`}` : n.id}
                </button>
              </Html>
            )}
          </group>
        );
      })}
      {p.streams.map((s, i) => (
        <Pipe key={s.id} index={i} stream={s} curve={curves[s.id]!} count={counts[s.id] ?? 0} selected={p.selection?.id === s.id} onSelect={() => p.onSelect({ kind: "stream", id: s.id })} />
      ))}
      <OrbitControls ref={controls} makeDefault target={[0, Y, 0]} enableDamping autoRotate={p.autoRotate} autoRotateSpeed={0.6} minDistance={3} maxDistance={80} />
    </Canvas>
  );
}
