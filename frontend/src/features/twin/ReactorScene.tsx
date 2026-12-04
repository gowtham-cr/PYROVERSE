/**
 * Conceptual downdraft gasifier geometry (not to scale, no simulation data).
 * Zone colours identify zones; they do not encode temperature.
 */
import { Grid, Html, OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { scenePalette } from "../../theme/tokens";

type OrbitControlsImpl = ComponentRef<typeof OrbitControls>;

export type ZoneKey = "drying" | "pyrolysis" | "oxidation" | "reduction";
export type CameraPreset = "iso" | "front" | "top" | "section";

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

export function profile(y0: number, y1: number, scale = 1, steps = 40): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((y1 - y0) * i) / steps;
    pts.push(new THREE.Vector2(innerRadius(y) * scale, y));
  }
  return pts;
}

const CAMERA: Record<CameraPreset, [number, number, number]> = {
  iso: [7.4, 5.4, 7.4],
  front: [0, 2.4, 10.5],
  top: [0.01, 12, 0.01],
  section: [-9.5, 3.2, 2.2],
};

function CameraRig({ preset, nonce }: { preset: CameraPreset; nonce: number }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    camera.position.set(...CAMERA[preset]);
    const c = controls as unknown as OrbitControlsImpl | null;
    if (c) {
      c.target.set(0, 2.1, 0);
      c.update();
    } else {
      camera.lookAt(0, 2.1, 0);
    }
  }, [preset, nonce, camera, controls]);
  return null;
}

function Vessel({ cutaway }: { cutaway: boolean }) {
  const phiStart = cutaway ? Math.PI * 0.5 : 0;
  const phiLength = cutaway ? Math.PI * 1.5 : Math.PI * 2;
  const shell = useMemo(() => new THREE.LatheGeometry(profile(0.3, 4.0, 1.0), 96, phiStart, phiLength), [phiStart, phiLength]);
  const outer = useMemo(
    () => new THREE.CylinderGeometry(1.12, 1.12, 3.9, 96, 1, true, phiStart, phiLength),
    [phiStart, phiLength],
  );
  return (
    <group>
      {/* Inner refractory profile with throat */}
      <mesh geometry={shell}>
        <meshStandardMaterial color="#3b4352" roughness={0.85} metalness={0.1} side={THREE.DoubleSide} />
      </mesh>
      {/* Steel outer shell */}
      <mesh geometry={outer} position={[0, 2.15, 0]}>
        <meshStandardMaterial color="#8794a8" roughness={0.38} metalness={0.75} side={THREE.DoubleSide} />
      </mesh>
      {/* Top flange and feed hopper */}
      <mesh position={[0, 4.12, 0]}>
        <cylinderGeometry args={[1.2, 1.2, 0.08, 64]} />
        <meshStandardMaterial color="#9aa6b8" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, 4.55, 0]}>
        <cylinderGeometry args={[0.55, 0.22, 0.8, 48, 1, true]} />
        <meshStandardMaterial color="#8794a8" roughness={0.4} metalness={0.75} side={THREE.DoubleSide} />
      </mesh>
      {/* Air nozzles at the throat */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return (
          <mesh key={i} position={[Math.cos(a) * 1.35, 2.05, Math.sin(a) * 1.35]} rotation={[0, -a, Math.PI / 2]}>
            <cylinderGeometry args={[0.06, 0.06, 0.55, 16]} />
            <meshStandardMaterial color="#22d3ee" emissive="#0e7490" emissiveIntensity={0.4} roughness={0.4} metalness={0.5} />
          </mesh>
        );
      })}
      {/* Grate */}
      <mesh position={[0, 0.72, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.15, 0.98, 48, 1]} />
        <meshStandardMaterial color="#64748b" wireframe />
      </mesh>
      {/* Gas outlet pipe */}
      <mesh position={[1.65, 0.5, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.18, 0.18, 1.1, 32]} />
        <meshStandardMaterial color="#8794a8" roughness={0.35} metalness={0.8} />
      </mesh>
      {/* Bottom and support legs */}
      <mesh position={[0, 0.22, 0]}>
        <cylinderGeometry args={[1.12, 1.0, 0.16, 64]} />
        <meshStandardMaterial color="#6b778a" roughness={0.5} metalness={0.7} />
      </mesh>
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.9, 0.07, Math.sin(a) * 0.9]}>
            <boxGeometry args={[0.12, 0.3, 0.12]} />
            <meshStandardMaterial color="#4b5567" metalness={0.6} roughness={0.5} />
          </mesh>
        );
      })}
    </group>
  );
}

function Zones({
  cutaway,
  showLabels,
  selected,
  onSelect,
}: {
  cutaway: boolean;
  showLabels: boolean;
  selected: ZoneKey | null;
  onSelect: (z: ZoneKey) => void;
}) {
  const phiStart = cutaway ? Math.PI * 0.5 : 0;
  const phiLength = cutaway ? Math.PI * 1.5 : Math.PI * 2;
  const geoms = useMemo(
    () => ZONES.map((z) => new THREE.LatheGeometry([new THREE.Vector2(0, z.y0), ...profile(z.y0, z.y1, 0.97, 16), new THREE.Vector2(0, z.y1)], 64, phiStart, phiLength)),
    [phiStart, phiLength],
  );
  return (
    <group>
      {ZONES.map((z, i) => {
        const active = selected === z.key;
        return (
          <group key={z.key}>
            <mesh
              geometry={geoms[i]}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(z.key);
              }}
              onPointerOver={() => (document.body.style.cursor = "pointer")}
              onPointerOut={() => (document.body.style.cursor = "")}
            >
              <meshStandardMaterial
                color={z.color}
                transparent
                opacity={active ? 0.55 : cutaway ? 0.28 : 0.12}
                emissive={z.color}
                emissiveIntensity={active ? 0.35 : 0.08}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            {showLabels && (
              <Html position={[-1.25, (z.y0 + z.y1) / 2, 0.9]} center distanceFactor={9} zIndexRange={[10, 0]}>
                <button
                  type="button"
                  // Stop the click reaching the canvas, which would treat it as a miss and clear the selection.
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(z.key);
                  }}
                  className="num pointer-events-auto rounded-md border bg-base/80 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
                  style={{ borderColor: z.color, color: z.color }}
                >
                  {z.label}
                </button>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}

export interface SceneProps {
  cutaway: boolean;
  showLabels: boolean;
  autoRotate: boolean;
  preset: CameraPreset;
  presetNonce: number;
  selected: ZoneKey | null;
  onSelect: (z: ZoneKey | null) => void;
}

export function ReactorScene(p: SceneProps) {
  const controls = useRef<OrbitControlsImpl>(null);
  // Mount HTML labels only after the WebGL context exists: mounting them in the
  // same pass as the canvas loses the first label under React StrictMode.
  const [ready, setReady] = useState(false);
  const pal = useMemo(scenePalette, []);
  return (
    <Canvas
      onCreated={() => setReady(true)}
      camera={{ position: CAMERA.iso, fov: 40, near: 0.1, far: 100 }}
      dpr={[1, 2]}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}
      onPointerMissed={() => p.onSelect(null)}
    >
      <color attach="background" args={[pal.base]} />
      <fog attach="fog" args={[pal.base, 12, 26]} />
      <hemisphereLight args={["#cfe8ff", pal.panel, 0.55]} />
      <directionalLight position={[6, 9, 5]} intensity={1.6} />
      <directionalLight position={[-6, 4, -4]} intensity={0.5} color="#22d3ee" />
      <pointLight position={[0, 2.05, 0]} intensity={2.2} distance={4} color="#f59e0b" />
      <Grid args={[24, 24]} cellSize={0.5} cellThickness={0.6} cellColor={pal.border} sectionSize={2} sectionThickness={1} sectionColor={pal.section} fadeDistance={22} fadeStrength={1.4} infiniteGrid />
      <Vessel cutaway={p.cutaway} />
      <Zones cutaway={p.cutaway} showLabels={p.showLabels && ready} selected={p.selected} onSelect={p.onSelect} />
      <OrbitControls ref={controls} makeDefault target={[0, 2.1, 0]} enableDamping autoRotate={p.autoRotate} autoRotateSpeed={0.8} minDistance={3} maxDistance={20} />
      <CameraRig preset={p.preset} nonce={p.presetNonce} />
    </Canvas>
  );
}
