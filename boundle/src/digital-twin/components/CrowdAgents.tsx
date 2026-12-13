import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AGENT_HIDDEN, AGENT_IDLE, CrowdController } from '../lib/crowdEngine';
import { sharedUniforms } from '../lib/materials';
import { activePerformance } from '../lib/simUtils';
import { useStore } from '../state/store';

/** Shared handle so the heatmap layer can read agent positions without React re-renders. */
export const crowdRef: { current: CrowdController | null } = { current: null };

export const AGENT_VISUAL_SCALE = 1.22; // sleek human-proportioned agents with zero overlap

function personGeometry(detail: number) {
  if (detail <= 0) {
    const g = new THREE.BoxGeometry(0.55, 1.75, 0.38);
    g.translate(0, 0.875, 0);
    return g;
  }
  // Minecraft Steve/Alex blocky voxel character: legs + torso + cube head
  const legs = new THREE.BoxGeometry(0.46, 0.7, 0.26);
  legs.translate(0, 0.35, 0);
  const torso = new THREE.BoxGeometry(0.54, 0.68, 0.3);
  torso.translate(0, 1.04, 0);
  const head = new THREE.BoxGeometry(0.44, 0.44, 0.44);
  head.translate(0, 1.62, 0);
  const g = mergeGeometries([legs.toNonIndexed(), torso.toNonIndexed(), head.toNonIndexed()]);
  legs.dispose(); torso.dispose(); head.dispose();
  return g;
}

const COL_WALK = new THREE.Color('#0284c7');
const COL_STAGE = new THREE.Color('#e11d48');
const COL_FOOD = new THREE.Color('#d97706');
const COL_IDLE = new THREE.Color('#6366f1');
const COL_EXIT = new THREE.Color('#64748b');

export function CrowdAgents({ count, detail }: { count: number; detail: number }) {
  const layout = useStore((s) => s.layout);
  const sim = useStore((s) => (s.compare ? (s.viewScenario === 'B' ? s.compare.b : s.compare.a) : s.sim));
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const camera = useThree((s) => s.camera);

  const controller = useMemo(() => new CrowdController(count, (sim?.params.seed ?? 42) * 7919), [count, sim?.params.seed]);
  useEffect(() => {
    if (sim) controller.setVenue(layout, sim);
    crowdRef.current = controller;
    return () => { if (crowdRef.current === controller) crowdRef.current = null; };
  }, [controller, layout, sim]);

  const geoNear = useMemo(() => personGeometry(detail), [detail]);
  const geoFar = useMemo(() => personGeometry(0), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.0, flatShading: true, emissive: '#000000' }), []);
  useEffect(() => () => { geoNear.dispose(); geoFar.dispose(); material.dispose(); }, [geoNear, geoFar, material]);

  const simKey = useMemo(() => (sim ? `${sim.layoutId}|${sim.params.seed}|${sim.params.population}|${sim.computeMs ?? 0}|${sim.summary.totalZoneMoves}|${count}` : ''), [sim, count]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), e: new THREE.Euler(), c: new THREE.Color() }), []);
  const lastLod = useRef(-1);
  const statsAcc = useRef(1);
  const liveCache = useRef<{ minute: number; lineup: unknown; sim: unknown; set: Set<number> }>({ minute: -1, lineup: null, sim: null, set: new Set() });

  useFrame((_, dtRaw) => {
    const mesh = meshRef.current;
    if (!mesh || !sim || !mesh.instanceColor) return;
    const st = useStore.getState();
    const dt = Math.min(dtRaw, 0.1);
    controller.reconcile(sim, st.time, simKey);
    // speed: 1x = 1 simulated minute per real second
    const dtSim = st.playing ? dt * st.speed * 60 : 0;
    controller.update(dtSim);

    // LOD: swap to a 4-sided cone when the camera is far away
    const dist = camera.position.length();
    const lod = dist > 420 ? 0 : 1;
    if (lod !== lastLod.current) { mesh.geometry = lod ? geoNear : geoFar; lastLod.current = lod; }

    const night = sharedUniforms.uNight.value;
    material.emissiveIntensity = night * 0.55;
    material.emissive.set(night > 0.5 ? '#3b0a4a' : '#000000');
    const t = sharedUniforms.uTime.value;
    const arr = mesh.instanceMatrix.array as Float32Array;
    const carr = mesh.instanceColor!.array as Float32Array;
    const scale = AGENT_VISUAL_SCALE * (dist > 700 ? 1.35 : 1);
    const lineup = st.compare && st.viewScenario === 'B' && st.lineupB ? st.lineupB : st.lineup;
    const minute = Math.floor(st.time);
    if (liveCache.current.minute !== minute || liveCache.current.lineup !== lineup || liveCache.current.sim !== sim) {
      const set = new Set<number>();
      controller.zoneIds.forEach((id, zi) => {
        if (controller.zoneStage[zi] && activePerformance(lineup.performances, id, minute, sim.startMinute).now) set.add(zi);
      });
      liveCache.current = { minute, lineup, sim, set };
    }
    const liveStages = liveCache.current.set;
    let n = 0;
    const K = controller.K;
    for (let i = 0; i < K; i++) {
      const md = controller.mode[i];
      if (md === AGENT_HIDDEN) continue;
      const zi = controller.zone[i];
      let yaw = controller.heading[i];
      let bob = 0;
      let col = COL_IDLE;
      if (controller.exiting[i]) col = COL_EXIT;
      else if (md !== AGENT_IDLE) col = COL_WALK;
      else if (zi >= 0) {
        const stg = controller.zoneStage[zi];
        const cat = controller.zoneCat[zi];
        if (stg) {
          col = COL_STAGE;
          yaw = Math.atan2(stg[0] - controller.px[i], stg[1] - controller.pz[i]);
          if (liveStages.has(zi) && st.playing) bob = Math.abs(Math.sin(t * 5 + i * 1.37)) * 0.35;
        } else if (cat === 'food' || cat === 'bar' || cat === 'venue') col = COL_FOOD;
      }
      tmp.e.set(0, yaw, 0);
      tmp.q.setFromEuler(tmp.e);
      tmp.p.set(controller.px[i], 0.08 + bob, controller.pz[i]);
      // Subtle per-person height & luminance variation so crowds look organic, not cloned
      const hVar = 0.88 + ((i * 2654435761 >>> 0) % 27) * 0.01;
      tmp.s.set(scale * 0.96, scale * hVar, scale * 0.96);
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      tmp.m.toArray(arr, n * 16);
      const cVar = 0.9 + ((i * 1597334677 >>> 0) % 21) * 0.01;
      carr[n * 3] = Math.min(1, col.r * cVar);
      carr[n * 3 + 1] = Math.min(1, col.g * cVar);
      carr[n * 3 + 2] = Math.min(1, col.b * cVar);
      n++;
    }
    statsAcc.current += dt;
    if (statsAcc.current > 0.5) {
      statsAcc.current = 0;
      const prev = st.agentStats;
      if (prev.active !== n || prev.walking !== controller.walkingCount) useStore.setState({ agentStats: { active: n, walking: controller.walkingCount } });
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  });

  // bounding sphere covering the venue so the whole crowd is culled only when off-screen
  const sphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(0, 0, -50), 360), []);
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = sphere;
    mesh.count = 0;
  }, [count, sphere]);

  return <instancedMesh key={count} ref={meshRef} args={[geoNear, material, count]} castShadow={false} frustumCulled />;
}
