/*
 * Dice rendering uses an imperative, mutable controller shared with the three.js render
 * loop (it works like a ref: poses are written 60×/s without re-rendering). That pattern is
 * outside React Compiler's model, so this file opts out of the compiler and its lint rules.
 */
/* eslint-disable react-hooks/immutability, react-hooks/refs */
'use no memo';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { DieKind, Vec3 } from '../../dice/geometry';
import { dieGeometry } from '../../dice/mesh';
import { FPS, ThrowInput, ThrowSim, ThrowTrack } from '../../dice/simulate';
import type { Quat } from '../../dice/symmetry';
import { useAtlas } from './useAtlas';

export const CAMERA_HEIGHT = 24;
export const CAMERA_FOV = 35;
const PLAYBACK_SPEED = 1.15;
const HOLD_HEIGHT = 2.8;

export interface SceneDie {
  key: string;
  kind: DieKind;
}

export interface Pose {
  p: Vec3;
  q: Quat;
}

/**
 * Mutable controller shared by the tray (gestures) and the scene (render loop).
 * Kept outside React state so 60 fps updates never trigger re-renders.
 */
export interface DiceController {
  phase: 'rest' | 'holding' | 'playing';
  hand: { x: number; z: number };
  poses: Pose[];
  /** Final (value-corrected) track, once the simulation has finished. */
  track: ThrowTrack | null;
  /** Simulation still running in small slices each frame; raw poses are played until it finishes. */
  sim: ThrowSim | null;
  /** Playback frame at which the corrected track took over (blended in over a few frames). */
  correctedAt: number;
  /** Scene dice before this index are kept on the tray from earlier throws and never move. */
  live: number;
  /** For each scene die, its index in the throw, or -1 if it stays still. */
  trackMap: number[];
  trackStart: number;
  impactCursor: number;
  /** Asks the scene to draw again (the canvas only renders on demand). */
  invalidate?: () => void;
  onImpact?: (strength: number) => void;
  onSettled?: () => void;
}

export function createController(poses: Pose[] = []): DiceController {
  return { phase: 'rest', hand: { x: 0, z: 0 }, poses, track: null, sim: null, correctedAt: 0, live: 0, trackMap: [], trackStart: 0, impactCursor: 0 };
}

/**
 * Starts a throw without blocking: a few milliseconds of physics now, the rest spread
 * over the next frames by the render loop. Dice leave the hand on this very frame.
 */
export function startThrow(ctrl: DiceController, input: ThrowInput, trackMap: number[]) {
  const sim = new ThrowSim(input);
  sim.advance(4);
  ctrl.sim = sim;
  ctrl.track = sim.done ? sim.finish() : null;
  ctrl.correctedAt = 0;
  ctrl.trackMap = trackMap;
  ctrl.trackStart = performance.now();
  ctrl.impactCursor = 0;
  ctrl.phase = 'playing';
  ctrl.invalidate?.();
}

/** Soft round shadow drawn under each die: far cheaper than real shadow maps on phones. */
let blobTexture: THREE.DataTexture | null = null;
function getBlobTexture() {
  if (blobTexture) return blobTexture;
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2);
      const a = Math.max(0, 1 - d);
      const o = (y * n + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = 0;
      data[o + 3] = Math.round(255 * a * a);
    }
  blobTexture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  blobTexture.needsUpdate = true;
  return blobTexture;
}
const blobGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** Physics budget per rendered frame while a throw is still being simulated. */
const SIM_BUDGET_MS = 5;
/** Frames (physics rate) over which the value-corrected orientation is blended in. */
const BLEND_FRAMES = 4;

/** Where the i-th held die floats relative to the finger. */
function heldOffset(i: number): [number, number] {
  if (i === 0) return [0, 0];
  const a = i * 2.39996;
  const r = 1.25 * Math.sqrt(i);
  return [Math.cos(a) * r, Math.sin(a) * r];
}

const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const qa: number[] = [0, 0, 0, 0];
const qb: number[] = [0, 0, 0, 0];
const qc: number[] = [0, 0, 0, 0];

export function DiceScene({ dice, ctrl, skin }: { dice: SceneDie[]; ctrl: DiceController; skin: string }) {
  const atlas = useAtlas();
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const shadows = useRef<(THREE.Mesh | null)[]>([]);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  // One shadow material per die (opacity varies with height), reused across renders.
  const blobMaterials = useRef(new Map<string, THREE.MeshBasicMaterial>());
  const blobMaterial = (key: string) => {
    let m = blobMaterials.current.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ map: getBlobTexture(), transparent: true, depthWrite: false, opacity: 0.55 });
      blobMaterials.current.set(key, m);
    }
    return m;
  };
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ map: atlas, color: skin, roughness: 0.42, metalness: 0.0 }),
    [atlas, skin],
  );

  useEffect(() => {
    ctrl.invalidate = invalidate;
    invalidate();
  }, [ctrl, invalidate]);

  // Compile shaders right away so the first throw doesn't pay for it.
  useEffect(() => {
    gl.compile(scene, camera);
  }, [gl, scene, camera, material]);

  useEffect(() => {
    camera.up.set(0, 0, -1);
    camera.position.set(0, CAMERA_HEIGHT, 0);
    camera.lookAt(0, 0, 0);
  }, [camera]);

  useFrame((state) => {
    const t = state.clock.getElapsedTime();
    const c = ctrl;
    if (c.phase === 'holding') {
      dice.forEach((_, i) => {
        if (i < c.live) return; // kept dice stay where they landed
        const h = i - c.live;
        const [ox, oz] = heldOffset(h);
        euler.set(t * 3.1 + h * 1.7, t * 2.3 + h * 0.9, t * 1.7 + h * 2.1);
        quat.setFromEuler(euler);
        c.poses[i] = {
          p: [c.hand.x + ox, HOLD_HEIGHT + Math.sin(t * 11 + h) * 0.18, c.hand.z + oz],
          q: [quat.x, quat.y, quat.z, quat.w],
        };
      });
    } else if (c.phase === 'playing' && (c.track || c.sim)) {
      const fNow = ((performance.now() - c.trackStart) / 1000) * FPS * PLAYBACK_SPEED;
      // Keep the physics ahead of playback, a few ms per frame.
      if (!c.track && c.sim) {
        c.sim.advance(SIM_BUDGET_MS);
        if (c.sim.done) {
          c.track = c.sim.finish();
          c.correctedAt = fNow;
        }
      }
      const sim = c.sim;
      const tr = c.track;
      const available = tr ? tr.frames : sim!.frames;
      const f = Math.min(available - 1, fNow);
      const f0 = Math.floor(f);
      const f1 = Math.min(available - 1, f0 + 1);
      const t = f - f0;
      const blend = tr && sim && c.correctedAt > 0 ? Math.min(1, (fNow - c.correctedAt) / BLEND_FRAMES) : 1;
      dice.forEach((_, i) => {
        const k = c.trackMap[i];
        if (k < 0) return;
        const p: ArrayLike<number> = tr ? tr.positions[k] : sim!.pos[k];
        const p0 = f0 * 3;
        const p1 = f1 * 3;
        const pose: Pose = {
          p: [p[p0] + (p[p1] - p[p0]) * t, p[p0 + 1] + (p[p1 + 1] - p[p0 + 1]) * t, p[p0 + 2] + (p[p1 + 2] - p[p0 + 2]) * t],
          q: [0, 0, 0, 1],
        };
        const raw = (fr: number, out: number[]) => {
          const r = sim!.rot[k];
          out[0] = r[fr * 4]; out[1] = r[fr * 4 + 1]; out[2] = r[fr * 4 + 2]; out[3] = r[fr * 4 + 3];
        };
        const fixed = (fr: number, out: number[]) => {
          const q = tr!.quaternions[k];
          out[0] = q[fr * 4]; out[1] = q[fr * 4 + 1]; out[2] = q[fr * 4 + 2]; out[3] = q[fr * 4 + 3];
        };
        const get = tr ? fixed : raw;
        get(f0, qa);
        get(f1, qb);
        THREE.Quaternion.slerpFlat(qc, 0, qa, 0, qb, 0, t);
        if (blend < 1) {
          // Ease from the raw spin into the corrected one while the die is still tumbling fast.
          raw(f0, qa);
          raw(f1, qb);
          THREE.Quaternion.slerpFlat(qa, 0, qa, 0, qb, 0, t);
          THREE.Quaternion.slerpFlat(qc, 0, qa, 0, qc, 0, blend);
        }
        pose.q = [qc[0], qc[1], qc[2], qc[3]];
        c.poses[i] = pose;
      });
      // One list for the whole throw so the cursor stays valid when the corrected track takes over.
      const impacts = sim ? sim.impacts : tr!.impacts;
      while (c.impactCursor < impacts.length && impacts[c.impactCursor].frame <= f) {
        c.onImpact?.(impacts[c.impactCursor].strength);
        c.impactCursor++;
      }
      if (tr && fNow >= tr.frames - 1) {
        c.phase = 'rest';
        c.sim = null;
        c.onSettled?.();
      }
    }
    dice.forEach((_, i) => {
      const m = meshes.current[i];
      const pose = c.poses[i];
      if (!m || !pose) return;
      m.position.set(...pose.p);
      m.quaternion.set(...pose.q);
      const sh = shadows.current[i];
      if (sh) {
        // Higher die: wider, fainter shadow, offset away from the light like a real one.
        const h = Math.max(0, pose.p[1] - 1);
        sh.position.set(pose.p[0] - 0.25 - h * 0.08, 0.02, pose.p[2] - 0.35 - h * 0.12);
        const sc = 2.4 + h * 0.35;
        sh.scale.set(sc, 1, sc);
        (sh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, 0.55 - h * 0.06);
      }
    });
    // Render on demand: keep drawing only while dice are in the hand or rolling.
    if (c.phase === 'holding' || c.phase === 'playing') state.invalidate();
  });

  return (
    <>
      <ambientLight intensity={1.1} />
      <directionalLight position={[2.5, 30, 4]} intensity={2.2} />
      {dice.map((d, i) => (
        <mesh
          key={`s-${d.key}`}
          ref={(m) => {
            shadows.current[i] = m;
          }}
          geometry={blobGeometry}
          material={blobMaterial(d.key)}
          renderOrder={-1}
        />
      ))}
      {dice.map((d, i) => (
        <mesh
          key={d.key}
          ref={(m) => {
            meshes.current[i] = m;
          }}
          geometry={dieGeometry(d.kind)}
          material={material}
          position={ctrl.poses[i]?.p ?? [0, -10, 0]}
        />
      ))}
    </>
  );
}
