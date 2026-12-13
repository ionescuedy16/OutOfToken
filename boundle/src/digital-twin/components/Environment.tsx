import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { LAYOUT, flatGeometry, m, pointInPolygon, ribbonGeometry, w, bbox } from '../lib/geo';
import { G, makeWaterMaterial, mat, sharedUniforms, voxelMat, type VoxelTexKind } from '../lib/materials';
import { mulberry32 } from '../lib/rng';
import type { Px } from '../lib/types';
import { InstancedSet, type InstanceSpec } from './Instanced';

function Flat({
  poly,
  color,
  y,
  rough = 0.95,
  receive = true,
  voxel,
  repeat = 0.14,
}: {
  poly: Px[];
  color: string;
  y: number;
  rough?: number;
  receive?: boolean;
  voxel?: VoxelTexKind;
  repeat?: number;
}) {
  const g = useMemo(() => flatGeometry(poly), [poly]);
  useEffect(() => () => g.dispose(), [g]);
  const material = voxel ? voxelMat(voxel, repeat, repeat, rough, color) : mat(color, { rough });
  return <mesh geometry={g} position-y={y} material={material} receiveShadow={receive} />;
}

function Sea() {
  const material = useMemo(() => makeWaterMaterial(), []);
  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(1400, 1800, 120, 150);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  useEffect(() => () => { material.dispose(); geometry.dispose(); }, [material, geometry]);
  return <mesh geometry={geometry} material={material} position={[220 + 700, -0.95, 0]} />;
}

function Roads() {
  const parts = useMemo(() => {
    const out: { g: THREE.BufferGeometry; color: string; y: number }[] = [];
    for (const r of LAYOUT.roads) {
      const pts = r.points.map((p) => w(p));
      // Layers are spaced >= 5 cm apart: the depth buffer cannot separate 1-2 cm at overview distances.
      out.push({ g: ribbonGeometry(pts, r.width * 0.5, 0.16), color: '#3b3f4a', y: 0 });
      if (r.kind === 'national') out.push({ g: ribbonGeometry(pts, 0.3, 0.22), color: '#f5f5f5', y: 0 });
      else out.push({ g: ribbonGeometry(pts, r.width * 0.5 + 1.6, 0.1), color: '#c9c2b4', y: 0 });
    }
    return out;
  }, []);
  useEffect(() => () => parts.forEach((p) => p.g.dispose()), [parts]);
  return (
    <group>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.g} material={mat(p.color, { rough: 0.9 })} receiveShadow />
      ))}
    </group>
  );
}

function Railway({ detail }: { detail: number }) {
  const rw = LAYOUT.railway;
  const x = w(rw.points[0])[0];
  const z0 = w(rw.points[0])[1], z1 = w(rw.points[1])[1];
  const len = z1 - z0;
  const sleepers = useMemo<InstanceSpec[]>(() => {
    const out: InstanceSpec[] = [];
    const step = detail >= 2 ? 1.2 : 3;
    for (let z = z0; z < z1; z += step) out.push({ p: [x, 0.25, z], s: [2.6, 0.15, 0.3] });
    return out;
  }, [detail, x, z0, z1]);
  const [cx, cz] = w(rw.crossing);
  const [sx, sz] = w(rw.station);
  return (
    <group>
      <mesh position={[x, 0.12, (z0 + z1) / 2]} scale={[5, 0.25, len]} geometry={G.box()} material={mat('#8a8278', { rough: 1 })} receiveShadow />
      <InstancedSet geometry={G.box()} material={mat('#5b4636')} items={sleepers} />
      {[-0.72, 0.72].map((o) => (
        <mesh key={o} position={[x + o, 0.38, (z0 + z1) / 2]} scale={[0.12, 0.14, len]} geometry={G.box()} material={mat('#c7ccd4', { metal: 0.8, rough: 0.3 })} />
      ))}
      {/* level crossing near the NW access */}
      <mesh position={[cx, 0.3, cz]} scale={[9, 0.12, 8]} geometry={G.box()} material={mat('#555963')} />
      {[-1, 1].map((sgn) => (
        <group key={sgn} position={[cx + sgn * 5.5, 0, cz + sgn * 4.5]}>
          <mesh position-y={1.2} scale={[0.25, 2.4, 0.25]} geometry={G.box()} material={mat('#eeeeee')} />
          <mesh position={[0, 2.2, -sgn * 2.5]} scale={[0.12, 0.12, 5]} geometry={G.box()} material={mat('#ef4444', { emissive: '#ef4444', ei: 0.4 })} />
        </group>
      ))}
      {/* Gara Costinești station building + platform + train */}
      <group position={[sx, 0, sz]}>
        <mesh position={[0, 2.5, 0]} scale={[26, 5, 9]} geometry={G.box()} material={mat('#e8d8c0')} castShadow receiveShadow />
        <mesh position={[0, 5.6, 0]} scale={[28, 1.2, 11]} geometry={G.box()} material={mat('#8b3a3a')} castShadow />
        <mesh position={[x - sx - 4, 0.5, 0]} scale={[3, 1, 60]} geometry={G.box()} material={mat('#bdb7ae')} receiveShadow />
      </group>
      <Train x={x} z={sz - 20} />
    </group>
  );
}

function Train({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0.45, z]}>
      {[0, 1, 2, 3].map((i) => (
        <group key={i} position={[0, 0, i * 21]}>
          <mesh position-y={2} scale={[3, 3.6, 20]} geometry={G.box()} material={mat(i === 0 ? '#1d4ed8' : '#e5e7eb')} castShadow />
          <mesh position={[1.52, 2.4, 0]} scale={[0.05, 1, 18]} geometry={G.box()} material={mat('#0f172a', { emissive: '#fde68a', ei: 0.0 })} />
          <mesh position={[-1.52, 2.4, 0]} scale={[0.05, 1, 18]} geometry={G.box()} material={mat('#0f172a')} />
          <mesh position-y={1.3} scale={[3.05, 0.4, 20]} geometry={G.box()} material={mat('#1d4ed8')} />
        </group>
      ))}
    </group>
  );
}

function treesFromLayout(factor: number) {
  const rng = mulberry32(2026);
  const pts: [number, number, number][] = [];
  for (const b of LAYOUT.treeBelts) {
    for (let s = 0; s < b.points.length - 1; s++) {
      const [a, c] = [b.points[s], b.points[s + 1]];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const n = Math.max(1, Math.floor(L / b.spacing));
      for (let k = 0; k <= n; k++) {
        if (rng() > factor) continue;
        const f = k / n;
        pts.push([a[0] + (c[0] - a[0]) * f + (rng() - 0.5) * b.jitter, a[1] + (c[1] - a[1]) * f + (rng() - 0.5) * b.jitter, rng()]);
      }
    }
  }
  for (const sc of LAYOUT.treeScatter) {
    const bb = bbox(sc.polygon as [number, number][]);
    let placed = 0, tries = 0;
    const target = Math.round(sc.count * factor);
    while (placed < target && tries++ < target * 20) {
      const x = bb.x0 + rng() * (bb.x1 - bb.x0), y = bb.y0 + rng() * (bb.y1 - bb.y0);
      if (!pointInPolygon(x, y, sc.polygon as [number, number][])) continue;
      pts.push([x, y, rng()]);
      placed++;
    }
  }
  return pts;
}

const TREE_GREENS = ['#4ca332', '#5cb53d', '#3e8e28', '#6ac44a', '#489b2f', '#57ad3a'];

export function Trees({ factor, detail }: { factor: number; detail: number }) {
  const { trunks, crowns, crowns2 } = useMemo(() => {
    const pts = treesFromLayout(factor);
    const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [], crowns2: InstanceSpec[] = [];
    for (const [px, py, r] of pts) {
      const [x, z] = w([px, py]);
      // Classic Minecraft oak tree: blocky trunk + 2-tier stacked blocky leaf cubes
      const h = Math.round(4 + r * 4);
      const cr = Math.round(3 + r * 2);
      trunks.push({ p: [x, h * 0.4, z], s: [0.9, h * 0.8, 0.9] });
      crowns.push({
        p: [x, h * 0.82, z],
        s: [cr, cr * 0.65, cr],
        c: TREE_GREENS[Math.floor(r * 97) % TREE_GREENS.length],
      });
      crowns2.push({
        p: [x, h * 0.82 + cr * 0.48, z],
        s: [cr * 0.68, cr * 0.45, cr * 0.68],
        c: TREE_GREENS[Math.floor(r * 53) % TREE_GREENS.length],
      });
    }
    return { trunks, crowns, crowns2 };
  }, [factor]);
  return (
    <group>
      <InstancedSet geometry={G.box()} material={voxelMat('bark', 1, 2, 0.95)} items={trunks} castShadow={detail >= 1} />
      <InstancedSet geometry={G.box()} material={voxelMat('leaves', 2, 2, 0.92)} items={crowns} castShadow={detail >= 1} />
      <InstancedSet geometry={G.box()} material={voxelMat('leaves', 2, 2, 0.92)} items={crowns2} castShadow={detail >= 2} />
    </group>
  );
}

/** Iconic Minecraft 3D blocky voxel clouds drifting gently across the sky. */
function VoxelClouds() {
  const groupRef = useRef<THREE.Group>(null);
  const clouds = useMemo<InstanceSpec[]>(() => {
    const rng = mulberry32(404);
    const out: InstanceSpec[] = [];
    for (let i = 0; i < 34; i++) {
      const x = (rng() - 0.5) * 1500;
      const z = (rng() - 0.5) * 1500;
      const y = 148 + Math.floor(rng() * 3) * 6;
      const w1 = 28 + Math.floor(rng() * 5) * 12;
      const d1 = 18 + Math.floor(rng() * 4) * 10;
      out.push({ p: [x, y, z], s: [w1, 4.5, d1] });
      if (rng() > 0.35) {
        out.push({ p: [x + w1 * 0.3, y, z + d1 * 0.35], s: [w1 * 0.6, 4.5, d1 * 0.7] });
      }
    }
    return out;
  }, []);
  useFrame((_, dt) => {
    if (groupRef.current) {
      groupRef.current.position.x = (groupRef.current.position.x + dt * 2.2) % 600;
    }
  });
  return (
    <group ref={groupRef}>
      <InstancedSet
        geometry={G.box()}
        material={mat('#ffffff', { rough: 1, transparent: true, opacity: 0.86, emissive: '#fff7e8', ei: 0.18 })}
        items={clouds}
      />
    </group>
  );
}

export function Palms({ detail }: { detail: number }) {
  const { trunks, fronds } = useMemo(() => {
    const trunks: InstanceSpec[] = [], fronds: InstanceSpec[] = [];
    const rng = mulberry32(77);
    for (const p of LAYOUT.palms) {
      const [x, z] = w(p);
      const h = 7 + rng() * 3;
      const lean = (rng() - 0.5) * 0.15;
      trunks.push({ p: [x, h / 2, z], s: [0.55, h, 0.55], r: [lean, 0, lean] });
      const nF = detail >= 2 ? 6 : 4;
      for (let k = 0; k < nF; k++) {
        const a = (k / nF) * Math.PI * 2;
        fronds.push({ p: [x + Math.sin(a) * 1.6, h - 0.2, z + Math.cos(a) * 1.6], s: [1.1, 0.45, 3.2], r: [0.28, a, 0], c: k % 2 ? '#439c34' : '#58b346' });
      }
    }
    return { trunks, fronds };
  }, [detail]);
  return (
    <group>
      <InstancedSet geometry={G.box()} material={voxelMat('bark', 1, 3, 0.94, '#b89468')} items={trunks} />
      <InstancedSet geometry={G.box()} material={voxelMat('leaves', 1, 2, 0.9)} items={fronds} />
    </group>
  );
}

function Parking({ detail }: { detail: number }) {
  const cars = useMemo<InstanceSpec[]>(() => {
    const rng = mulberry32(11);
    const colors = ['#e5e7eb', '#111827', '#9ca3af', '#1e3a8a', '#b91c1c', '#f9a8d4', '#f3f4f6', '#374151'];
    const out: InstanceSpec[] = [];
    for (const r of LAYOUT.parkingRows) {
      for (let k = 0; k < r.count; k++) {
        if (rng() > (detail >= 2 ? 0.72 : 0.45)) continue;
        const f = k / Math.max(1, r.count - 1);
        const [x, z] = w([r.from[0] + (r.to[0] - r.from[0]) * f, r.from[1] + (r.to[1] - r.from[1]) * f]);
        for (const side of [-1, 1]) {
          if (rng() > 0.8) continue;
          out.push({ p: [x, 0.85, z + side * 3.3], s: [1.9, 1.4, 4.4], c: colors[Math.floor(rng() * colors.length)] });
        }
      }
    }
    return out;
  }, [detail]);
  const lines = useMemo<InstanceSpec[]>(() => {
    const out: InstanceSpec[] = [];
    for (const r of LAYOUT.parkingRows) {
      for (let k = 0; k <= r.count; k++) {
        const f = (k - 0.5) / Math.max(1, r.count - 1);
        const [x, z] = w([r.from[0] + (r.to[0] - r.from[0]) * f, r.from[1] + (r.to[1] - r.from[1]) * f]);
        out.push({ p: [x, 0.14, z], s: [0.12, 0.02, 12] });
      }
    }
    return out;
  }, []);
  return (
    <group>
      <InstancedSet geometry={G.box()} material={mat('#ffffff', { rough: 0.4, metal: 0.3 })} items={cars} castShadow={detail >= 2} />
      <InstancedSet geometry={G.box()} material={mat('#e5e7eb')} items={lines} />
    </group>
  );
}

function BusStation() {
  const buses = useMemo<InstanceSpec[]>(() => {
    const out: InstanceSpec[] = [];
    for (let k = 0; k < 6; k++) {
      const [x, z] = w([745 + k * 22, 230 + k * 8]);
      out.push({ p: [x, 1.7, z], s: [2.6, 3.2, 12], r: [0, -0.9, 0], c: k % 2 ? '#f9a8d4' : '#f472b6' });
    }
    return out;
  }, []);
  const [hx, hz] = w([512, 240]);
  return (
    <group>
      <InstancedSet geometry={G.box()} material={mat('#ffffff')} items={buses} castShadow />
      {/* heliport */}
      <group position={[hx, 0.16, hz]}>
        <mesh rotation-x={-Math.PI / 2} geometry={G.cyl(32)} scale={[11, 0.1, 11]} material={mat('#d4d4d8')} position-y={-0.05} />
        <mesh rotation-x={-Math.PI / 2} scale={[9.5, 9.5, 1]} geometry={G.torus()} material={mat('#fafafa', { emissive: '#ffffff', ei: 0.2 })} />
        <mesh position={[-2.2, 0.03, 0]} scale={[0.9, 0.05, 7]} geometry={G.box()} material={mat('#c026d3')} />
        <mesh position={[2.2, 0.03, 0]} scale={[0.9, 0.05, 7]} geometry={G.box()} material={mat('#c026d3')} />
        <mesh position={[0, 0.03, 0]} scale={[4.4, 0.05, 0.9]} geometry={G.box()} material={mat('#c026d3')} />
        <Helicopter />
      </group>
    </group>
  );
}

function Helicopter() {
  const rotor = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => { if (rotor.current) rotor.current.rotation.y += dt * 2; });
  return (
    <group position={[3, 0, 3]} rotation-y={0.7}>
      <mesh position-y={1.4} scale={[1.6, 1.5, 4]} geometry={G.sphere(12)} material={mat('#ec4899', { rough: 0.3, metal: 0.4 })} castShadow />
      <mesh position={[0, 1.6, -5]} scale={[0.3, 0.4, 4]} geometry={G.box()} material={mat('#ec4899')} />
      <mesh ref={rotor} position-y={2.9} scale={[11, 0.06, 0.4]} geometry={G.box()} material={mat('#1f2937')} />
    </group>
  );
}

function Camping({ detail }: { detail: number }) {
  const { tents, big } = useMemo(() => {
    const rng = mulberry32(5);
    const tents: InstanceSpec[] = [];
    const colors = ['#f472b6', '#c084fc', '#f9a8d4', '#fb7185', '#e879f9', '#a78bfa', '#fda4af'];
    for (const r of LAYOUT.camping.tentRows) {
      const n = detail >= 2 ? r.count : Math.ceil(r.count / 2);
      for (let k = 0; k < n; k++) {
        const f = k / Math.max(1, n - 1);
        const [x, z] = w([r.from[0] + (r.to[0] - r.from[0]) * f, r.from[1] + (r.to[1] - r.from[1]) * f]);
        tents.push({ p: [x, 0.9, z], s: [2.2, 1.9, 2.6], r: [0, rng() * 0.3, 0], c: colors[Math.floor(rng() * colors.length)] });
      }
    }
    const g = LAYOUT.camping.smallGrid;
    for (let i = 0; i < g.nx; i++)
      for (let j = 0; j < g.ny; j++) {
        if (detail < 2 && (i + j) % 2) continue;
        const [x, z] = w([g.from[0] + ((g.to[0] - g.from[0]) * i) / (g.nx - 1), g.from[1] + ((g.to[1] - g.from[1]) * j) / (g.ny - 1)]);
        tents.push({ p: [x, 0.9, z], s: [2, 1.7, 2.4], c: colors[(i * 3 + j) % colors.length] });
      }
    const big: InstanceSpec[] = LAYOUT.camping.bigTents.map((p) => {
      const [x, z] = w(p);
      return { p: [x, 2.6, z], s: [7, 5.2, 7], r: [0, 0.4, 0] };
    });
    return { tents, big };
  }, [detail]);
  const tentGeo = useMemo(() => new THREE.ConeGeometry(1, 1, 4), []);
  const starGeo = useMemo(() => new THREE.ConeGeometry(1, 1, 8), []);
  useEffect(() => () => { tentGeo.dispose(); starGeo.dispose(); }, [tentGeo, starGeo]);
  return (
    <group>
      <InstancedSet geometry={tentGeo} material={mat('#ffffff', { rough: 0.6 })} items={tents} castShadow={detail >= 2} />
      <InstancedSet geometry={starGeo} material={mat('#f5e9e2', { rough: 0.7 })} items={big} castShadow />
    </group>
  );
}

function Shipwreck() {
  const s = LAYOUT.shipwreck;
  const [x, z] = w(s.p);
  const hull = useMemo(() => {
    const sh = new THREE.Shape();
    sh.moveTo(-4, -22); sh.lineTo(4, -22); sh.lineTo(5, 10); sh.lineTo(0, 24); sh.lineTo(-5, 10); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 5, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  useEffect(() => () => hull.dispose(), [hull]);
  return (
    <group position={[x, -2.2, z]} rotation={[0.08, (s.yaw * Math.PI) / 180, 0.18]}>
      <mesh geometry={hull} material={mat('#5b3a2e', { rough: 1 })} castShadow />
      <mesh position={[0, 6, -4]} scale={[6, 3.5, 10]} geometry={G.box()} material={mat('#e5e7eb')} />
      <mesh position={[0, 9, 2]} scale={[0.6, 6, 0.6]} geometry={G.cyl(8)} material={mat('#3f3f46')} />
    </group>
  );
}

/** Neon NIBIRU gateway letters built from strokes (no font download needed). */
const STROKES: Record<string, [number, number, number, number][]> = {
  N: [[0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 1]],
  I: [[0.5, 0, 0.5, 1]],
  B: [[0, 0, 0, 1], [0, 1, 0.8, 1], [0, 0.5, 0.85, 0.5], [0, 0, 0.85, 0], [0.8, 1, 0.8, 0.5], [0.85, 0.5, 0.85, 0]],
  R: [[0, 0, 0, 1], [0, 1, 0.85, 1], [0.85, 1, 0.85, 0.5], [0, 0.5, 0.85, 0.5], [0.3, 0.5, 1, 0]],
  U: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 1]],
};

export function NeonWord({ text, size = 3, color = '#f472b6', stroke = 0.35 }: { text: string; size?: number; color?: string; stroke?: number }) {
  const bars = useMemo(() => {
    const out: { x: number; y: number; len: number; rot: number }[] = [];
    let cx = 0;
    for (const ch of text) {
      for (const [x0, y0, x1, y1] of STROKES[ch] ?? []) {
        const ax = (cx + x0) * size, ay = y0 * size * 1.3, bx = (cx + x1) * size, by = y1 * size * 1.3;
        out.push({ x: (ax + bx) / 2, y: (ay + by) / 2, len: Math.hypot(bx - ax, by - ay) + stroke, rot: Math.atan2(by - ay, bx - ax) });
      }
      cx += ch === 'I' ? 1.0 : 1.45;
    }
    const width = cx * size;
    return out.map((b) => ({ ...b, x: b.x - width / 2 }));
  }, [text, size, stroke]);
  const m2 = mat(color, { emissive: color, ei: 1.6, rough: 0.4 });
  return (
    <group>
      {bars.map((b, i) => (
        <mesh key={i} position={[b.x, b.y, 0]} rotation-z={b.rot} scale={[b.len, stroke, stroke]} geometry={G.box()} material={m2} />
      ))}
    </group>
  );
}

export function EnvironmentScene({ detail, treeFactor }: { detail: number; treeFactor: number }) {
  const gnd = LAYOUT.ground;
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[-630, -0.05, 0]} receiveShadow>
        <planeGeometry args={[1740, 2400]} />
        <primitive object={voxelMat('grass', 280, 380, 0.96, '#90bf68')} attach="material" />
      </mesh>
      <Sea />
      <VoxelClouds />
      <Flat poly={gnd.beach} color="#ffffff" y={0.02} voxel="sand" repeat={0.18} />
      {gnd.grassPatches.map((p, i) => (
        <Flat key={i} poly={p} color={i < 4 ? '#c2ed9c' : '#b2e089'} y={0.03} voxel="grass" repeat={0.2} />
      ))}
      <Flat poly={gnd.venueSand} color="#ffffff" y={0.035} voxel="sandstone" repeat={0.16} />
      {gnd.grassPatches.slice(0, 4).map((p, i) => (
        <Flat key={`g${i}`} poly={p} color="#c8f2a2" y={0.045} voxel="grass" repeat={0.22} />
      ))}
      <Roads />
      <Railway detail={detail} />
      <Parking detail={detail} />
      <BusStation />
      <Camping detail={detail} />
      <Trees factor={treeFactor} detail={detail} />
      <Palms detail={detail} />
      <Shipwreck />
      <SeaBuoys />
      <group position={[w(LAYOUT.brand.p)[0] - m(20), 0.2, w(LAYOUT.brand.p)[1] + 30]} rotation-x={-Math.PI / 2}>
        <NeonWord text="NIBIRU" size={9} stroke={2.2} color="#1f1530" />
      </group>
    </group>
  );
}

function SeaBuoys() {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!g.current) return;
    const t = sharedUniforms.uTime.value;
    g.current.children.forEach((c, i) => { c.position.y = Math.sin(t * 1.2 + i) * 0.3; });
  });
  const pts = useMemo(() => [[2500, 300], [2510, 600], [2500, 900], [2495, 1200]].map((p) => w(p as Px)), []);
  return (
    <group ref={g}>
      {pts.map(([x, z], i) => (
        <mesh key={i} position={[x, 0, z]} scale={[1, 1.4, 1]} geometry={G.sphere(10)} material={mat('#f97316', { emissive: '#f97316', ei: 0.3 })} />
      ))}
    </group>
  );
}
