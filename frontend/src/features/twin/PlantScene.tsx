/**
 * Plant scene of the Digital Twin (M6; plant redesign 2026-12-05, D-DT-12): a connected biomass pyrolysis and
 * gasification plant, drawn from the units and streams of one twin state (saved run or unsaved what-if), or as a
 * route outline when no run is shown.
 *
 * Representation (MSD docs/methodology/digital-twin.md §4–§5, §11): conceptual geometry, not to scale. Each modelled
 * 0-D unit's process volume is drawn uniformly at its computed outlet temperature. Particle density along each line
 * follows its computed mass flow; particle and pulse speed carry no meaning. Equipment without a model is labelled so
 * and only passes its computed stream through.
 *
 * Cost (8 GB laptops, integrated GPUs): one canvas; shared materials; static shadow map (rendered when the scene
 * changes, not every frame); environment reflections rendered once; instanced flanges, supports and particles; the
 * render loop runs continuously only while something moves and the canvas is on screen; resolution drops when the
 * frame rate does.
 */
import { Environment, Grid, Html, Lightformer, OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type ComponentRef, memo, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { TwinStream, TwinUnit } from "../../api/client";
import { scenePalette } from "../../theme/tokens";
import { prefersReducedMotion } from "../process/webgl";
import { EquipmentLabel, EquipmentModel, gasifierY } from "./plant/Equipment";
import { Lines } from "./plant/Lines";
import { useSceneMats } from "./plant/materials";
import {
  AREAS,
  type Equipment,
  EQUIPMENT,
  equipmentById,
  equipmentForNode,
  plantState,
  type RoutePreview,
  selectedEquipmentId,
  type Selection,
  type ViewCommand,
  type ViewPreset,
  VIEW_PRESETS,
  type ZoneKey,
} from "./plant/plantModel";
import { ZONES } from "./ReactorScene";

export type { Selection } from "./plant/plantModel";

type Controls = ComponentRef<typeof OrbitControls>;
type Uniform<T> = { value: T };
const H = Math.PI / 2;

// ---- Camera --------------------------------------------------------------------------------------------------------

const PRESET_DIR: Record<ViewPreset, THREE.Vector3> = {
  plant: new THREE.Vector3(0.24, 0.54, 0.8).normalize(),
  feed: new THREE.Vector3(0.18, 0.42, 1).normalize(),
  pyrolysis: new THREE.Vector3(0.22, 0.5, 1).normalize(),
  gasification: new THREE.Vector3(0.55, 0.9, 0.6).normalize(),
  top: new THREE.Vector3(0, 1, 0.002).normalize(),
};
const MIN_DIST = 3;
const MAX_DIST = 90;
const UP = new THREE.Vector3(0, 1, 0);

function fitPoints(eqs: Equipment[]) {
  const pts: THREE.Vector3[] = [];
  for (const e of eqs) {
    // Footprint only: the focus radius is generous for close-ups.
    const r = e.focus.r * 0.6;
    const top = Math.max(e.labelY, e.focus.y + r);
    for (const dx of [-r, r]) for (const dz of [-r, r]) pts.push(new THREE.Vector3(e.pos[0] + dx, 0, e.pos[2] + dz), new THREE.Vector3(e.pos[0] + dx, top, e.pos[2] + dz));
  }
  return pts;
}

const PRESET_POINTS: Record<ViewPreset, THREE.Vector3[]> = Object.fromEntries(
  VIEW_PRESETS.map((p) => [p.value, fitPoints(p.areas === "all" ? EQUIPMENT : EQUIPMENT.filter((e) => (p.areas as string[]).includes(e.area)))]),
) as Record<ViewPreset, THREE.Vector3[]>;

/** Camera position and target that frame a set of points from a direction at the canvas aspect ratio. */
function fitView(preset: ViewPreset, fov: number, aspect: number) {
  const pts = PRESET_POINTS[preset];
  const dir = PRESET_DIR[preset];
  const target = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  const f = dir.clone().negate();
  const up = new THREE.Vector3().crossVectors(new THREE.Vector3().crossVectors(f, preset === "top" ? new THREE.Vector3(0, 0, -1) : UP).normalize(), f);
  const right = new THREE.Vector3().crossVectors(f, up);
  // The status card and tool bar cover the top of the canvas, the playback bar its bottom.
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * 0.84;
  const tanH = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect * 0.97;
  const q = new THREE.Vector3();
  let d = MIN_DIST;
  for (let iter = 0; iter < 4; iter++) {
    d = MIN_DIST;
    for (const p of pts) {
      const along = q.copy(p).sub(target).dot(f);
      d = Math.max(d, Math.abs(q.dot(right)) / tanH - along, Math.abs(q.dot(up)) / tanV - along);
    }
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of pts) {
      const depth = q.copy(p).sub(target).dot(f) + d;
      const x = q.dot(right) / depth;
      const y = q.dot(up) / depth;
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
    }
    // Centre a little right of and below the middle: the status card covers the top left of the canvas.
    target.addScaledVector(right, ((x0 + x1) / 2 - 0.05 * tanH) * d).addScaledVector(up, ((y0 + y1) / 2 + 0.03 * tanV) * d);
  }
  return { pos: target.clone().add(dir.clone().multiplyScalar(Math.min(d, MAX_DIST))), target };
}

/** Eases the camera to a goal (preset, zoom step, focus). Any drag by the user cancels the move. */
function CameraRig({ command, controls, cancel }: { command: ViewCommand | null; controls: RefObject<Controls | null>; cancel: RefObject<() => void> }) {
  const { camera, invalidate, size } = useThree();
  const fov = (camera as THREE.PerspectiveCamera).fov;
  const aspect = size.width / Math.max(1, size.height);
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const instant = useMemo(prefersReducedMotion, []);
  useLayoutEffect(() => {
    cancel.current = () => (goal.current = null);
  }, [cancel]);

  const framed = useRef(false);
  useLayoutEffect(() => {
    const c = controls.current;
    if (framed.current || !c || size.width === 0) return;
    framed.current = true;
    const view = fitView("plant", fov, aspect);
    camera.position.copy(view.pos);
    c.target.copy(view.target);
    c.update();
    invalidate();
  });

  const seen = useRef<ViewCommand | null>(null);
  useEffect(() => {
    const c = controls.current;
    if (!command || !c || command === seen.current) return;
    seen.current = command;
    const target = c.target.clone();
    const offset = camera.position.clone().sub(target);
    switch (command.type) {
      case "reset":
        goal.current = fitView("plant", fov, aspect);
        break;
      case "preset":
        goal.current = fitView(command.preset, fov, aspect);
        break;
      case "zoomIn":
      case "zoomOut": {
        const len = THREE.MathUtils.clamp(offset.length() * (command.type === "zoomIn" ? 0.7 : 1 / 0.7), MIN_DIST, MAX_DIST);
        goal.current = { pos: target.clone().add(offset.setLength(len)), target };
        break;
      }
      case "focus": {
        const e = equipmentById(command.id);
        if (!e) return;
        const t = new THREE.Vector3(e.pos[0], e.focus.y, e.pos[2]);
        const len = THREE.MathUtils.clamp(e.focus.r * 3.4, 5, 16);
        goal.current = { pos: t.clone().add(offset.setLength(len)), target: t };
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
    const k = instant ? 1 : 1 - Math.exp(-Math.min(dt, 1 / 30) * 6);
    camera.position.lerp(g.pos, k);
    c.target.lerp(g.target, k);
    c.update();
    if (camera.position.distanceTo(g.pos) < 0.005 && c.target.distanceTo(g.target) < 0.005) goal.current = null;
    else invalidate();
  });
  return null;
}

// ---- Scene helpers -------------------------------------------------------------------------------------------------

/** Advances the shared clock of pulses and particles while flow animation runs. */
function Clock({ time, on }: { time: Uniform<number>; on: boolean }) {
  useFrame((_, dt) => {
    if (on) time.value += Math.min(dt, 0.1);
  });
  return null;
}

/** The shadow map is drawn only when the scene changes (equipment does not move), not every frame. */
function StaticShadows({ version }: { version: string }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    gl.shadowMap.autoUpdate = false;
  }, [gl]);
  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
    invalidate();
    // Once more on the next frame, after newly mounted meshes have their shadow flags.
    const id = requestAnimationFrame(() => {
      gl.shadowMap.needsUpdate = true;
      invalidate();
    });
    return () => cancelAnimationFrame(id);
  }, [gl, version, invalidate]);
  return null;
}

function AreaPads({ ready, showLabels }: { ready: boolean; showLabels: boolean }) {
  const { pad, line, outlines } = useMemo(() => {
    const pad = new THREE.MeshStandardMaterial({ color: "#0e1a2d", metalness: 0.3, roughness: 0.7 });
    const line = new THREE.LineBasicMaterial({ color: "#2f7fd6", transparent: true, opacity: 0.55 });
    const outlines = AREAS.map((a) => {
      const [w, d] = [a.size[0] / 2, a.size[1] / 2];
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-w, 0.012, -d),
        new THREE.Vector3(w, 0.012, -d),
        new THREE.Vector3(w, 0.012, d),
        new THREE.Vector3(-w, 0.012, d),
        new THREE.Vector3(-w, 0.012, -d),
      ]);
      const l = new THREE.Line(g, line);
      l.raycast = () => {};
      return l;
    });
    return { pad, line, outlines };
  }, []);
  useEffect(
    () => () => {
      pad.dispose();
      line.dispose();
      outlines.forEach((l) => l.geometry.dispose());
    },
    [pad, line, outlines],
  );
  return (
    <group>
      {AREAS.map((a, i) => (
        <group key={a.id} position={[a.center[0], 0, a.center[1]]}>
          <mesh material={pad} position={[0, 0.008, 0]} rotation={[-H, 0, 0]} receiveShadow raycast={() => null}>
            <planeGeometry args={a.size} />
          </mesh>
          <primitive object={outlines[i]!} />
          {ready && showLabels && (
            <Html position={[-a.size[0] / 2 + 0.2, 0.02, a.size[1] / 2 - 0.15]} zIndexRange={[5, 0]} pointerEvents="none">
              <span className="block -translate-y-full text-[9.5px] font-medium tracking-[0.06em] whitespace-nowrap text-accent/75">{a.label}</span>
            </Html>
          )}
        </group>
      ))}
    </group>
  );
}

// ---- Scene ---------------------------------------------------------------------------------------------------------

export type Quality = "high" | "balanced";

export interface PlantSceneProps {
  /** Units of the shown state; empty without a run. */
  units: TwinUnit[];
  /** Streams of the shown state; null without a run (the plant then outlines `preview`). */
  streams: TwinStream[] | null;
  preview: RoutePreview;
  scale: readonly [number, number];
  /** Temperature drawn for a unit during playback (overrides the steady outlet temperature). */
  playbackTemperature: Record<string, number>;
  showLabels: boolean;
  showZones: boolean;
  cutaway: boolean;
  animate: boolean;
  autoRotate: boolean;
  quality: Quality;
  command: ViewCommand | null;
  selection: Selection;
  onSelect: (s: Selection) => void;
}

function SceneContent(p: PlantSceneProps & { ready: boolean; visible: boolean }) {
  const pal = useMemo(scenePalette, []);
  const mats = useSceneMats(pal.accent, pal.accent2);
  const time = useMemo<Uniform<number>>(() => ({ value: 0 }), []);
  const controls = useRef<Controls>(null);
  const cancel = useRef<() => void>(() => {});
  const plant = useMemo(() => plantState(p.units, p.streams, p.preview), [p.units, p.streams, p.preview]);
  const unitT = useMemo(() => new Map(p.units.map((u) => [u.id, u.temperature_c])), [p.units]);
  const [hoverEq, setHoverEq] = useState<string | null>(null);
  const [hoverStream, setHoverStream] = useState<string | null>(null);
  const [command, setCommand] = useState<ViewCommand | null>(p.command);
  useEffect(() => setCommand(p.command), [p.command]);
  const onFocus = useCallback((id: string) => setCommand({ type: "focus", id, nonce: -Date.now() }), []);
  const { onSelect } = p;
  const onPick = useCallback(
    (e: Equipment) => onSelect(plant.equipment[e.id] === "modelled" ? { kind: "unit", id: e.node! } : { kind: "equipment", id: e.id }),
    [onSelect, plant],
  );
  const onPickStream = useCallback((id: string) => onSelect({ kind: "stream", id }), [onSelect]);
  const onZone = useCallback((z: ZoneKey) => onSelect({ kind: "zone", id: z }), [onSelect]);

  const selEq = selectedEquipmentId(p.selection);
  const selStream = p.selection?.kind === "stream" ? p.selection.id : null;
  const selZone = p.selection?.kind === "zone" ? (p.selection.id as ZoneKey) : null;
  const shadows = p.quality === "high";
  const shadowVersion = `${Object.values(plant.equipment).join()}|${p.cutaway}|${p.showZones}|${shadows}`;
  const temperatureOf = (e: Equipment) => {
    if (!e.node || plant.equipment[e.id] !== "modelled") return null;
    return p.playbackTemperature[e.node] ?? unitT.get(e.node) ?? null;
  };
  const gas = equipmentForNode("R-301")!;

  return (
    <>
      <color attach="background" args={[pal.base]} />
      <fog attach="fog" args={[pal.base, 48, 110]} />
      <Environment frames={1} resolution={128}>
        <Lightformer form="rect" intensity={1.5} color="#dbe8ff" position={[0, 16, 0]} rotation={[H, 0, 0]} scale={[34, 8, 1]} />
        <Lightformer form="rect" intensity={2.4} color={pal.accent2} position={[-20, 5, -8]} rotation={[0, H, 0]} scale={[18, 2.5, 1]} />
        <Lightformer form="rect" intensity={1.8} color={pal.accent} position={[20, 5, 8]} rotation={[0, -H, 0]} scale={[18, 2.5, 1]} />
        <Lightformer form="ring" intensity={1.4} color="#ffffff" position={[8, 10, 16]} scale={5} />
      </Environment>
      <hemisphereLight args={["#a9d0ff", "#0a1424", 0.9]} />
      <directionalLight
        position={[14, 24, 16]}
        intensity={2.4}
        color="#e2ecff"
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-camera-near={1}
        shadow-camera-far={90}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      <directionalLight position={[-16, 10, -14]} intensity={1.0} color={pal.accent2} />
      <directionalLight position={[2, 7, 22]} intensity={0.6} color={pal.accent} />
      <Clock time={time} on={p.animate && p.visible} />
      {shadows && <StaticShadows version={shadowVersion} />}

      <mesh material={mats.floor} position={[-2, 0, 0]} rotation={[-H, 0, 0]} receiveShadow raycast={() => null}>
        <planeGeometry args={[100, 70]} />
      </mesh>
      <Grid
        position={[0, 0.004, 0]}
        args={[100, 70]}
        cellSize={1}
        cellThickness={0.5}
        cellColor={pal.border}
        sectionSize={5}
        sectionThickness={1}
        sectionColor={pal.section}
        fadeDistance={85}
        fadeStrength={1.4}
        infiniteGrid
      />
      <AreaPads ready={p.ready} showLabels={p.showLabels} />

      {EQUIPMENT.map((e) => (
        <EquipmentModel
          key={e.id}
          eq={e}
          state={plant.equipment[e.id] ?? "inactive"}
          temperature={temperatureOf(e)}
          scale={p.scale}
          mats={mats}
          cut={p.cutaway}
          spin={p.animate && p.visible}
          zones={p.showZones}
          selected={selEq === e.id}
          hovered={hoverEq === e.id}
          selectedZone={selZone}
          shadows={shadows}
          onPick={onPick}
          onHover={setHoverEq}
          onFocus={onFocus}
          onZone={onZone}
        />
      ))}
      <Lines
        plant={plant}
        flow={p.animate}
        selectedStream={selStream}
        hoveredStream={hoverStream}
        time={time}
        accent={pal.accent}
        steel={mats.live.steel}
        dark={mats.live.dark}
        onPick={onPickStream}
        onHover={setHoverStream}
      />

      {p.ready &&
        p.showLabels &&
        EQUIPMENT.map((e) => (
          <EquipmentLabel
            key={e.id}
            eq={e}
            state={plant.equipment[e.id] ?? "inactive"}
            temperature={temperatureOf(e)}
            selected={selEq === e.id}
            hovered={hoverEq === e.id}
            onPick={onPick}
            onHover={setHoverEq}
          />
        ))}
      {p.ready && p.showLabels && plant.equipment["V-501"] !== "inactive" && (
        <Html position={[14.4, 1.0, -4.5]} zIndexRange={[5, 0]} pointerEvents="none">
          <span className="block -translate-y-1/2 text-[10px] whitespace-nowrap text-accent-2">Syngas to users →</span>
        </Html>
      )}
      {p.ready &&
        p.showZones &&
        plant.equipment["R-301"] !== "inactive" &&
        // Labels alternate sides: the oxidation zone is too thin for stacked labels.
        ZONES.map((z, i) => (
          <Html key={z.key} position={[gas.pos[0] + (i % 2 ? 1.5 : -1.5), gasifierY((z.y0 + z.y1) / 2), gas.pos[2] + 1.0]} center zIndexRange={[30, 0]}>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onZone(z.key);
              }}
              className="num rounded-md border bg-base/80 px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap"
              style={{ borderColor: z.color, color: z.color }}
            >
              {z.label}
            </button>
          </Html>
        ))}

      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning
        minDistance={MIN_DIST}
        maxDistance={MAX_DIST}
        maxPolarAngle={Math.PI * 0.48}
        autoRotate={p.autoRotate}
        autoRotateSpeed={0.5}
        onStart={() => cancel.current()}
      />
      <CameraRig command={command} controls={controls} cancel={cancel} />
    </>
  );
}

export const PlantScene = memo(function PlantScene(p: PlantSceneProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  // Mount HTML labels only after the WebGL context exists: mounting them in the same pass loses the first label
  // under React StrictMode.
  const [ready, setReady] = useState(false);
  const maxDpr = p.quality === "high" ? 1.75 : 1.25;
  const [dpr, setDpr] = useState(maxDpr);
  useEffect(() => setDpr(maxDpr), [maxDpr]);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.02 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  const moving = (p.animate || p.autoRotate) && visible;
  return (
    <div ref={wrap} className="absolute inset-0" data-testid="plant-3d">
      <Canvas
        frameloop={moving ? "always" : "demand"}
        dpr={dpr}
        shadows={p.quality === "high" ? "soft" : false}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        camera={{ position: [10, 22, 34], fov: 34, near: 0.1, far: 300 }}
        onCreated={() => setReady(true)}
        onPointerMissed={() => p.onSelect(null)}
      >
        <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(maxDpr)} />
        <SceneContent {...p} ready={ready} visible={visible} />
      </Canvas>
    </div>
  );
});
