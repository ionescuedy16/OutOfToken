import { useFrame, type ThreeElements } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { w } from '../../lib/geo';
import { G, makeLedMaterial, mat, sharedUniforms } from '../../lib/materials';
import { hashString } from '../../lib/rng';
import { activePerformance } from '../../lib/simUtils';
import type { Px } from '../../lib/types';
import { useStore } from '../../state/store';

/** 0..1 live energy for a stage, derived from the configured lineup at the current sim time. */
const energyCache = { key: '', lineup: null as unknown, values: new Map<string, number>() };
export function stageEnergy(stageId: string) {
  const s = useStore.getState();
  const lineup = s.compare && s.viewScenario === 'B' && s.lineupB ? s.lineupB : s.lineup;
  const minute = Math.floor(s.time);
  const key = `${minute}|${s.viewScenario}`;
  if (energyCache.key !== key || energyCache.lineup !== lineup) {
    energyCache.key = key; energyCache.lineup = lineup; energyCache.values.clear();
  }
  const hit = energyCache.values.get(stageId);
  if (hit !== undefined) return hit;
  const start = s.activeSim()?.startMinute ?? 17 * 60;
  const { now, next } = activePerformance(lineup.performances, stageId, minute, start);
  const v = now ? 0.35 + 0.65 * (now.p.popularity / 100) : next && next.s - minute < 15 ? 0.25 : 0.08;
  energyCache.values.set(stageId, v);
  return v;
}

const beamVS = /* glsl */ `
  varying float vY;
  void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
`;
const beamFS = /* glsl */ `
  uniform vec3 uColor; uniform float uOpacity; varying float vY;
  void main(){ gl_FragColor = vec4(uColor, uOpacity * pow(vY, 1.6)); }
`;

export function makeBeamMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0 } },
    vertexShader: beamVS,
    fragmentShader: beamFS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Sweeping fake-volumetric light beams (no real lights, cheap on integrated GPUs). */
export function LightBeams({ stageId, count, spread, height, length = 60, colors = ['#e879f9', '#22d3ee', '#a855f7'] }: {
  stageId: string; count: number; spread: number; height: number; length?: number; colors?: string[];
}) {
  const group = useRef<THREE.Group>(null);
  const mats = useMemo(() => Array.from({ length: count }, (_, i) => makeBeamMaterial(colors[i % colors.length])), [count, colors]);
  const geom = useMemo(() => {
    const g = new THREE.ConeGeometry(4.5, length, 20, 1, true);
    g.translate(0, -length / 2, 0); // apex at origin
    return g;
  }, [length]);
  useEffect(() => () => { mats.forEach((m) => m.dispose()); geom.dispose(); }, [mats, geom]);
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    const t = sharedUniforms.uTime.value;
    const e = stageEnergy(stageId);
    const night = sharedUniforms.uNight.value;
    const op = night * (e > 0.3 ? 0.11 + e * 0.12 : 0.0);
    g.children.forEach((c, i) => {
      const ph = i * 1.7;
      c.rotation.x = -0.6 - 0.35 * Math.sin(t * (0.6 + e) + ph);
      c.rotation.z = 0.55 * Math.sin(t * (0.45 + e * 0.8) + ph * 1.3);
      mats[i].uniforms.uOpacity.value = op;
    });
    g.visible = op > 0.002;
  });
  return (
    <group ref={group}>
      {mats.map((m, i) => (
        <mesh key={i} position={[(i / Math.max(1, count - 1) - 0.5) * spread, height, 0]} geometry={geom} material={m} rotation-x={-0.6} />
      ))}
    </group>
  );
}

function LedScreen({ width, height, seedKey, stageId, ...rest }: { width: number; height: number; seedKey: string; stageId: string } & ThreeElements['mesh']) {
  const m = useMemo(() => makeLedMaterial((hashString(seedKey) % 1000) / 100), [seedKey]);
  useEffect(() => () => m.dispose(), [m]);
  useFrame(() => {
    const target = stageEnergy(stageId);
    m.uniforms.uEnergy.value += (target - m.uniforms.uEnergy.value) * 0.05;
  });
  return (
    <mesh {...rest} material={m}>
      <planeGeometry args={[width, height]} />
    </mesh>
  );
}

function Truss({ from, to, size = 1.2, color = '#2a1838' }: { from: [number, number, number]; to: [number, number, number]; size?: number; color?: string }) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const len = a.distanceTo(b);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return (
    <group position={mid} quaternion={q}>
      <mesh scale={[size, len, size]} geometry={G.box()} material={mat(color, { metal: 0.6, rough: 0.4 })} castShadow />
    </group>
  );
}

function CrossTruss({ length, height, y, color }: { length: number; height: number; y: number; color: string }) {
  const n = Math.max(4, Math.round(length / height));
  const seg = length / n;
  const items = [];
  for (let i = 0; i < n; i++) {
    const x0 = -length / 2 + i * seg, x1 = x0 + seg;
    items.push(<Truss key={`a${i}`} from={[x0, y, 0]} to={[x1, y + height, 0]} size={0.35} color={color} />);
    items.push(<Truss key={`b${i}`} from={[x0, y + height, 0]} to={[x1, y, 0]} size={0.35} color={color} />);
  }
  return (
    <group>
      <Truss from={[-length / 2, y, 0]} to={[length / 2, y, 0]} size={0.6} color={color} />
      <Truss from={[-length / 2, y + height, 0]} to={[length / 2, y + height, 0]} size={0.6} color={color} />
      {items}
    </group>
  );
}

function Performer({ stageId, y }: { stageId: string; y: number }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!g.current) return;
    const e = stageEnergy(stageId);
    g.current.visible = e > 0.3;
    g.current.position.y = y + Math.abs(Math.sin(sharedUniforms.uTime.value * 4)) * 0.3 * e;
  });
  return (
    <group ref={g}>
      <mesh position-y={1} scale={[0.4, 1, 0.4]} geometry={G.cyl(8)} material={mat('#f5f5f5', { emissive: '#f0abfc', ei: 0.8 })} />
      <mesh position-y={1.75} scale={0.28} geometry={G.sphere(10)} material={mat('#f5f5f5', { emissive: '#f0abfc', ei: 0.8 })} />
    </group>
  );
}

function orient(stage: Px, faceTo: Px) {
  const [sx, sz] = w(stage);
  const [fx, fz] = w(faceTo);
  return { pos: [sx, 0, sz] as [number, number, number], yaw: Math.atan2(fx - sx, fz - sz) };
}

/** NIBIRU Arena main stage: deck, LED wall, side towers, pink canopy, angled wing stands. */
export function ArenaStage({ model, zoneId, detail }: { model: any; zoneId: string; detail: number }) {
  const { pos, yaw } = orient(model.stage, model.faceTo);
  const W = model.width * 0.35;
  const deckW = W * 0.45;
  return (
    <group>
      <group position={pos} rotation-y={yaw}>
        <mesh position={[0, 1.1, 0]} scale={[deckW, 2.2, 16]} geometry={G.box()} material={mat('#2b1b3d')} castShadow receiveShadow />
        <mesh position={[0, 2.25, 6]} scale={[deckW, 0.1, 4]} geometry={G.box()} material={mat('#f472b6', { emissive: '#f472b6', ei: 0.6 })} />
        <LedScreen stageId={zoneId} seedKey={zoneId} width={deckW * 0.62} height={10} position={[0, 9.2, -5.6]} />
        <LedScreen stageId={zoneId} seedKey={zoneId + 'L'} width={6} height={10} position={[-deckW / 2 - 4.5, 8, 0]} rotation-y={0.35} />
        <LedScreen stageId={zoneId} seedKey={zoneId + 'R'} width={6} height={10} position={[deckW / 2 + 4.5, 8, 0]} rotation-y={-0.35} />
        <mesh position={[0, 8, -6.6]} scale={[deckW * 0.95, 14, 1.5]} geometry={G.box()} material={mat('#1a1024')} castShadow />
        {[-1, 1].map((sx) => [-6, 6].map((z) => (
          <Truss key={`${sx}${z}`} from={[sx * (deckW / 2 - 1), 2, z]} to={[sx * (deckW / 2 - 1), 18, z]} color="#3b2350" />
        )))}
        {/* pink canopy */}
        <mesh position={[0, 18.6, 0]} rotation-x={-0.08} scale={[deckW + 4, 0.8, 18]} geometry={G.box()} material={mat('#f9a8d4', { emissive: '#ec4899', ei: 0.15 })} castShadow />
        {detail >= 2 && <CrossTruss length={deckW + 2} height={1.8} y={19.2} color="#8b2c6d" />}
        {/* wing stands */}
        {[-1, 1].map((sx) => (
          <group key={sx} position={[sx * (deckW / 2 + 14), 0, -2]} rotation-y={sx * 0.12}>
            <mesh position-y={3.2} scale={[22, 6.4, 6]} geometry={G.box()} material={mat('#3a1647')} castShadow receiveShadow />
            <mesh position={[0, 6.5, 3.05]} scale={[22, 0.5, 0.1]} geometry={G.box()} material={mat('#f0abfc', { emissive: '#f0abfc', ei: 1.4 })} />
            <mesh position={[sx * 4, 7.6, 0]} scale={[8, 2, 4]} geometry={G.box()} material={mat('#4a1d5c')} />
          </group>
        ))}
        <Performer stageId={zoneId} y={2.2} />
        <group position={[0, 0, 0]}>
          <LightBeams stageId={zoneId} count={detail >= 2 ? 8 : 4} spread={deckW} height={18} length={70} />
        </group>
        {/* FOH tower in the audience */}
        <group position={[0, 0, 55]}>
          <mesh position-y={2.5} scale={[6, 5, 5]} geometry={G.box()} material={mat('#2b1b3d')} castShadow />
          <mesh position-y={5.2} scale={[6.6, 0.4, 5.6]} geometry={G.box()} material={mat('#c026d3', { emissive: '#c026d3', ei: 0.5 })} />
        </group>
      </group>
      {(model.vip as Px[] | undefined)?.map((p, i) => {
        const [vx, vz] = w(p);
        return (
          <group key={i} position={[vx, 0, vz]}>
            <mesh position-y={1.8} scale={[16, 3.6, 22]} geometry={G.box()} material={mat('#f472b6')} castShadow receiveShadow />
            <mesh position-y={3.7} scale={[16.4, 0.2, 22.4]} geometry={G.box()} material={mat('#fdf2f8')} />
            <mesh position-y={4.4} scale={[16.4, 1.2, 0.15]} position-z={11.2} geometry={G.box()} material={mat('#fbcfe8', { transparent: true, opacity: 0.6 })} />
          </group>
        );
      })}
    </group>
  );
}

/** NIBIRU Center Stage: diagonal stage with a long cross-braced truss and pink wings. */
export function CenterStage({ model, zoneId, detail }: { model: any; zoneId: string; detail: number }) {
  const { pos, yaw } = orient(model.stage, model.faceTo);
  const W = model.width * 0.35;
  return (
    <group position={pos} rotation-y={yaw}>
      <mesh position={[0, 1.2, 0]} scale={[W * 0.55, 2.4, 14]} geometry={G.box()} material={mat('#2a1838')} castShadow receiveShadow />
      <mesh position={[0, 2.45, 5]} scale={[W * 0.55, 0.1, 3]} geometry={G.box()} material={mat('#22d3ee', { emissive: '#22d3ee', ei: 0.6 })} />
      <LedScreen stageId={zoneId} seedKey={zoneId} width={W * 0.38} height={9} position={[0, 8.5, -5.2]} />
      <mesh position={[0, 7.5, -6]} scale={[W * 0.5, 13, 1.2]} geometry={G.box()} material={mat('#1a1024')} castShadow />
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <Truss from={[sx * W * 0.28, 2, -6]} to={[sx * W * 0.28, 17, -6]} color="#3b2350" />
          <Truss from={[sx * W * 0.28, 2, 6]} to={[sx * W * 0.28, 17, 6]} color="#3b2350" />
          <LedScreen stageId={zoneId} seedKey={zoneId + sx} width={5} height={9} position={[sx * (W * 0.28 + 4), 7, 2]} rotation-y={-sx * 0.4} />
          {/* pink wing canopies as on the official map */}
          <mesh position={[sx * W * 0.42, 9, 4]} rotation={[0, sx * 0.35, sx * 0.12]} scale={[W * 0.28, 0.6, 16]} geometry={G.box()} material={mat('#f9a8d4', { emissive: '#ec4899', ei: 0.12 })} castShadow />
        </group>
      ))}
      <group position={[0, 0, -1]}>
        <CrossTruss length={W * 0.9} height={2.6} y={17} color="#4c1d5f" />
      </group>
      <mesh position={[0, 20.4, 0]} scale={[W * 0.62, 0.6, 15]} geometry={G.box()} material={mat('#f472b6', { emissive: '#db2777', ei: 0.2 })} castShadow />
      <Performer stageId={zoneId} y={2.4} />
      <LightBeams stageId={zoneId} count={detail >= 2 ? 6 : 3} spread={W * 0.5} height={17} length={60} colors={['#22d3ee', '#e879f9', '#facc15']} />
    </group>
  );
}

/** Small music spot / DJ booth with a canopy. */
export function SmallStage({ center, faceTo, zoneId, color = '#7c3aed' }: { center: Px; faceTo?: Px; zoneId: string; color?: string }) {
  const { pos, yaw } = orient(center, faceTo ?? [center[0], center[1] + 10]);
  return (
    <group position={pos} rotation-y={yaw}>
      <mesh position-y={0.6} scale={[9, 1.2, 5]} geometry={G.box()} material={mat('#2a1838')} castShadow receiveShadow />
      {[-4, 4].map((x) => <mesh key={x} position={[x, 3.2, -2]} scale={[0.25, 5, 0.25]} geometry={G.cyl(6)} material={mat('#d4d4d8', { metal: 0.7 })} />)}
      <mesh position={[0, 5.8, -0.5]} rotation-x={0.12} scale={[10, 0.3, 6]} geometry={G.box()} material={mat(color, { emissive: color, ei: 0.35 })} castShadow />
      <LedScreen stageId={zoneId} seedKey={zoneId} width={6} height={2.8} position={[0, 3, -2.4]} />
      <mesh position={[0, 1.7, 0.5]} scale={[3, 1, 1.2]} geometry={G.box()} material={mat('#111827')} />
      <LightBeams stageId={zoneId} count={2} spread={6} height={5.6} length={22} />
    </group>
  );
}
