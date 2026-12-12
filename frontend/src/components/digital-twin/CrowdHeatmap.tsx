import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { GRID_CELL, GRID_H, GRID_W, GRID_X0, GRID_Z0 } from '../../lib/crowdEngine';
import { stagePoint } from '../../lib/footprints';
import { flatGeometry, ribbonGeometry, w, zoneCentroidW } from '../../lib/geo';
import { G, sharedUniforms } from '../../lib/materials';
import { STATUS_COLORS, frameAt, statusIndex } from '../../lib/simUtils';
import type { LayoutDoc, SimResult, Zone } from '../../lib/types';
import { useStore } from '../../state/store';
import { crowdRef } from './CrowdAgents';

const statusColor = STATUS_COLORS.map((c) => new THREE.Color(c));
const SERVICE_CATS = new Set(['food', 'bar', 'attraction', 'facility', 'entrance', 'stage', 'venue', 'retail']);

function useActiveSim() {
  return useStore((s) => (s.compare ? (s.viewScenario === 'B' ? s.compare.b : s.compare.a) : s.sim));
}

function zoneIndexMap(sim: SimResult | null) {
  return new Map((sim?.zones ?? []).map((z, i) => [z.id, i]));
}

/** Crowd density heat texture estimated from sampled agent positions (spatial grid). */
function DensityLayer() {
  const tex = useMemo(() => {
    const data = new Uint8Array(GRID_W * GRID_H * 4);
    const t = new THREE.DataTexture(data, GRID_W, GRID_H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }, []);
  const tmpA = useMemo(() => new Float32Array(GRID_W * GRID_H), []);
  const tmpB = useMemo(() => new Float32Array(GRID_W * GRID_H), []);
  const acc = useRef(0);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame((_, dt) => {
    acc.current += dt;
    if (acc.current < 0.2) return;
    acc.current = 0;
    const c = crowdRef.current;
    if (!c) return;
    const th = useStore.getState().params.densityThresholds;
    const ratio = c.ratio;
    const cellA = GRID_CELL * GRID_CELL;
    const g = c.grid;
    // people per m2 per cell, then separable 5-tap blur
    for (let i = 0; i < g.length; i++) tmpA[i] = (g[i] * ratio) / cellA;
    const k = [0.1, 0.2, 0.4, 0.2, 0.1];
    for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) {
      let s = 0;
      for (let d = -2; d <= 2; d++) { const xx = Math.min(GRID_W - 1, Math.max(0, x + d)); s += tmpA[y * GRID_W + xx] * k[d + 2]; }
      tmpB[y * GRID_W + x] = s;
    }
    for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) {
      let s = 0;
      for (let d = -2; d <= 2; d++) { const yy = Math.min(GRID_H - 1, Math.max(0, y + d)); s += tmpB[yy * GRID_W + x] * k[d + 2]; }
      tmpA[y * GRID_W + x] = s;
    }
    const data = tex.image.data as Uint8Array;
    for (let i = 0; i < tmpA.length; i++) {
      const v = tmpA[i];
      const o = i * 4;
      if (v < 0.05) { data[o + 3] = 0; continue; }
      const si = statusIndex(v, th);
      const col = statusColor[si];
      data[o] = col.r * 255; data[o + 1] = col.g * 255; data[o + 2] = col.b * 255;
      data[o + 3] = Math.min(220, 60 + (v / th[th.length - 1]) * 160);
    }
    tex.needsUpdate = true;
  });
  const W = GRID_W * GRID_CELL, H = GRID_H * GRID_CELL;
  return (
    <mesh position={[GRID_X0 + W / 2, 0.7, GRID_Z0 + H / 2]} rotation-x={Math.PI / 2} renderOrder={5}>
      <planeGeometry args={[W, H]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

/** Zone floor tint: occupancy / capacity (or scenario B minus A in diff view). */
function ZoneFillLayer({ zones, mode }: { zones: Zone[]; mode: 'occupancy' | 'waiting' }) {
  const sim = useActiveSim();
  const compare = useStore((s) => s.compare);
  const diffView = useStore((s) => s.diffView);
  const idx = useMemo(() => zoneIndexMap(sim), [sim]);
  const items = useMemo(() => zones.filter((z) => idx.has(z.id)).map((z) => ({ z, g: flatGeometry(z.polygon), m: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }) })), [zones, idx]);
  useEffect(() => () => items.forEach((i) => { i.g.dispose(); i.m.dispose(); }), [items]);
  const last = useRef(-1);
  useFrame(() => {
    const st = useStore.getState();
    const step = Math.floor(st.time);
    if (!sim || (step === last.current && !st.playing)) return;
    last.current = step;
    const ut = st.params.utilizationThresholds;
    for (const it of items) {
      const zi = idx.get(it.z.id)!;
      const occ = frameAt(sim.frames.occ, step)[zi];
      const cap = sim.zones[zi].capacity;
      if (diffView && compare) {
        const ia = compare.a.zones.findIndex((q) => q.id === it.z.id);
        const ib = compare.b.zones.findIndex((q) => q.id === it.z.id);
        const a = ia >= 0 ? frameAt(compare.a.frames.occ, step)[ia] : 0;
        const b = ib >= 0 ? frameAt(compare.b.frames.occ, step)[ib] : 0;
        const d = (b - a) / Math.max(1, cap);
        it.m.color.set(d >= 0 ? '#ef4444' : '#3b82f6');
        it.m.opacity = Math.min(0.75, Math.abs(d) * 4);
      } else if (mode === 'waiting') {
        const wt = frameAt(sim.frames.wait, step)[zi];
        it.m.color.copy(statusColor[statusIndex(wt, [5, 15, 30])]);
        it.m.opacity = wt > 0.5 ? 0.5 : 0;
      } else {
        const u = occ / Math.max(1, cap);
        it.m.color.copy(statusColor[statusIndex(u, ut)]);
        it.m.opacity = occ > 0 ? 0.28 + Math.min(0.4, u * 0.4) : 0.05;
      }
    }
  });
  return (
    <group>
      {items.map((it) => <mesh key={it.z.id} geometry={it.g} material={it.m} position-y={mode === 'waiting' ? 0.32 : 0.28} renderOrder={4} />)}
    </group>
  );
}

/** Capacity utilisation columns at each zone centroid. */
function UtilizationBars({ zones }: { zones: Zone[] }) {
  const sim = useActiveSim();
  const idx = useMemo(() => zoneIndexMap(sim), [sim]);
  const list = useMemo(() => zones.filter((z) => idx.has(z.id) && z.category !== 'entrance'), [zones, idx]);
  const ref = useRef<THREE.InstancedMesh>(null);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh || !sim) return;
    const st = useStore.getState();
    const step = Math.floor(st.time);
    list.forEach((z, i) => {
      const zi = idx.get(z.id)!;
      const u = frameAt(sim.frames.occ, step)[zi] / Math.max(1, sim.zones[zi].capacity);
      const h = Math.max(0.2, Math.min(1.2, u) * 28);
      const [x, zz] = zoneCentroidW(z.polygon);
      o.position.set(x, h / 2 + 0.5, zz);
      o.scale.set(2.2, h, 2.2);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, statusColor[statusIndex(u, st.params.utilizationThresholds)]);
    });
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh key={list.length} ref={ref} args={[G.cyl(10), undefined, Math.max(1, list.length)]} frustumCulled={false}>
      <meshStandardMaterial emissive="#ffffff" emissiveIntensity={0.25} transparent opacity={0.85} />
    </instancedMesh>
  );
}

/** Pathway ribbons for movement (flow) and congestion (edge density) layers. */
function EdgeLayer({ layout, kind }: { layout: LayoutDoc; kind: 'movement' | 'congestion' }) {
  const sim = useActiveSim();
  const built = useMemo(() => {
    if (!sim) return null;
    const nodes = new Map(layout.pathways.nodes.map((n) => [n.id, n]));
    const widthOf = new Map(layout.pathways.edges.map((e) => [`${e[0]}|${e[1]}`, e[2]]));
    const parts: THREE.BufferGeometry[] = [];
    const meta: { len: number; width: number; vStart: number; vCount: number }[] = [];
    let v = 0;
    sim.edges.forEach(([a, b]) => {
      const na = nodes.get(a), nb = nodes.get(b);
      if (!na || !nb) { meta.push({ len: 1, width: 1, vStart: v, vCount: 0 }); return; }
      const width = widthOf.get(`${a}|${b}`) ?? widthOf.get(`${b}|${a}`) ?? 6;
      const pa = w(na.p), pb = w(nb.p);
      const g = ribbonGeometry([pa, pb], kind === 'movement' ? Math.max(1.5, width * 0.55) : width * 0.9, 0);
      const cnt = g.attributes.position.count;
      meta.push({ len: Math.hypot(pa[0] - pb[0], pa[1] - pb[1]), width, vStart: v, vCount: cnt });
      v += cnt;
      parts.push(g);
    });
    if (!parts.length) return null;
    // manual merge (all ribbons share the same attribute layout)
    const pos = new Float32Array(v * 3), uv = new Float32Array(v * 2), load = new Float32Array(v);
    const index: number[] = [];
    let off = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array as Float32Array, off * 3);
      uv.set(g.attributes.uv.array as Float32Array, off * 2);
      const ia = g.index!.array; for (let q = 0; q < ia.length; q++) index.push(ia[q] + off);
      off += g.attributes.position.count;
      g.dispose();
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geom.setAttribute('aLoad', new THREE.BufferAttribute(load, 1));
    geom.setIndex(index);
    return { geom, meta };
  }, [sim, layout.pathways, kind]);

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: sharedUniforms.uTime, uMode: { value: kind === 'movement' ? 0 : 1 }, uT: { value: new THREE.Vector3(1, 2, 3.5) } },
    vertexShader: /* glsl */ `
      attribute float aLoad; varying float vLoad; varying vec2 vUv;
      void main(){ vLoad = aLoad; vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uMode; uniform vec3 uT; varying float vLoad; varying vec2 vUv;
      void main(){
        if (uMode < 0.5) {
          // movement: bidirectional flowing dashes; brightness = pedestrians per metre of path
          float f = clamp(vLoad / 1.2, 0.0, 1.0);
          if (f < 0.01) discard;
          float speed = 4.0 + f * 10.0;
          float d1 = step(0.55, fract(vUv.x * 0.12 - uTime * speed * 0.12));
          float d2 = step(0.75, fract(vUv.x * 0.09 + uTime * speed * 0.09));
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          vec3 c = mix(vec3(0.13,0.83,0.93), vec3(0.93,0.28,0.6), f);
          gl_FragColor = vec4(c * (0.6 + max(d1, d2)), (0.25 + 0.6 * max(d1, d2)) * (0.35 + f) * smoothstep(0.0, 0.35, edge));
        } else {
          float v = vLoad; // pedestrians per m2 on the path
          vec3 c = v < uT.x ? vec3(0.13,0.77,0.37) : v < uT.y ? vec3(0.92,0.70,0.03) : v < uT.z ? vec3(0.98,0.45,0.09) : vec3(0.94,0.27,0.27);
          float pulse = v >= uT.y ? 0.75 + 0.25 * sin(uTime * 6.0) : 1.0;
          if (v < 0.02) discard;
          gl_FragColor = vec4(c * pulse, 0.75);
        }
      }`,
    transparent: true, depthWrite: false,
  }), [kind]);
  useEffect(() => () => { material.dispose(); built?.geom.dispose(); }, [material, built]);

  const last = useRef(-1);
  useFrame(() => {
    if (!built || !sim) return;
    const st = useStore.getState();
    const step = Math.floor(st.time);
    (material.uniforms.uT.value as THREE.Vector3).set(...(st.params.densityThresholds as [number, number, number]));
    if (step === last.current) return;
    last.current = step;
    const loads = frameAt(sim.frames.edgeLoad, step);
    const attr = built.geom.attributes.aLoad as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    built.meta.forEach((mm, i) => {
      const L = loads[i] ?? 0;
      const val = kind === 'movement' ? L / Math.max(1, mm.len) : L / Math.max(1, mm.len * mm.width);
      for (let k = 0; k < mm.vCount; k++) arr[mm.vStart + k] = val;
    });
    attr.needsUpdate = true;
  });
  if (!built) return null;
  return <mesh geometry={built.geom} material={material} position-y={kind === 'movement' ? 0.85 : 0.8} renderOrder={6} />;
}

/** Vertical demand beams above stages, height proportional to simulated unconstrained demand. */
function StageDemandLayer({ zones }: { zones: Zone[] }) {
  const sim = useActiveSim();
  const step = useStore((s) => Math.floor(s.time));
  const ref = useRef<THREE.Group>(null);
  const stages = useMemo(() => (sim?.stages ?? []).map((id, k) => ({ id, k, z: zones.find((z) => z.id === id) })).filter((s) => s.z), [sim, zones]);
  const demand = sim ? frameAt(sim.frames.stageDemand, step) : [];
  const max = Math.max(500, ...((sim?.frames.stageDemand ?? []).map((r) => Math.max(...r, 0))));
  useFrame(() => {
    if (!ref.current) return;
    ref.current.children.forEach((c, i) => { const mm = (c as THREE.Group).children[0] as THREE.Mesh; if (mm) (mm.material as THREE.MeshBasicMaterial).opacity = 0.28 + 0.08 * Math.sin(sharedUniforms.uTime.value * 3 + i); });
  });
  return (
    <group ref={ref}>
      {stages.map(({ id, k, z }) => {
        const sp = stagePoint(z!);
        const [x, zz] = sp ? w(sp) : zoneCentroidW(z!.polygon);
        const d = demand[k] ?? 0;
        const h = 4 + (d / max) * 70;
        const base = 24;
        return (
          <group key={id} position={[x, 0, zz]}>
            <mesh position-y={base + h / 2} scale={[2.2, h, 2.2]} geometry={G.cyl(20)}>
              <meshBasicMaterial color="#e879f9" transparent opacity={0.3} depthWrite={false} toneMapped={false} />
            </mesh>
            <Html position={[0, base + h + 3, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
              <div className="badge3d demand">Demand ≈ {Math.round(d).toLocaleString('en-US')}</div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}

/** Waiting-time badges for queueing zones. */
function WaitBadges({ zones }: { zones: Zone[] }) {
  const sim = useActiveSim();
  const step = useStore((s) => Math.floor(s.time));
  const idx = useMemo(() => zoneIndexMap(sim), [sim]);
  if (!sim) return null;
  const waits = frameAt(sim.frames.wait, step);
  return (
    <group>
      {zones.filter((z) => idx.has(z.id)).map((z) => {
        const wt = waits[idx.get(z.id)!];
        if (!SERVICE_CATS.has(z.category)) return null;
        const [x, zz] = zoneCentroidW(z.polygon);
        const si = statusIndex(wt, [5, 15, 30]);
        return (
          <Html key={z.id} position={[x, 12, zz]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="badge3d" style={{ borderColor: STATUS_COLORS[si], display: wt < 1 ? 'none' : undefined }}>⏱ {wt.toFixed(0)} min</div>
          </Html>
        );
      })}
    </group>
  );
}

/** Pulsing rings on congested zones (status High or Critical). */
function CongestionRings({ zones }: { zones: Zone[] }) {
  const sim = useActiveSim();
  const step = useStore((s) => Math.floor(s.time));
  const params = useStore((s) => s.params);
  const idx = useMemo(() => zoneIndexMap(sim), [sim]);
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!ref.current) return;
    const t = sharedUniforms.uTime.value;
    ref.current.children.forEach((c, i) => { const s = 1 + 0.25 * ((t * 0.8 + i * 0.3) % 1); c.scale.set(c.userData.r * s, c.userData.r * s, 30); });
  });
  if (!sim) return null;
  const occ = frameAt(sim.frames.occ, step);
  const list = zones.filter((z) => {
    const zi = idx.get(z.id);
    if (zi === undefined) return false;
    const info = sim.zones[zi];
    const v = info.areaConfidence === 'traced' ? occ[zi] / info.areaM2 : occ[zi] / info.capacity;
    return statusIndex(v, info.areaConfidence === 'traced' ? params.densityThresholds : params.utilizationThresholds) >= 2;
  });
  return (
    <group ref={ref}>
      {list.map((z) => {
        const [x, zz] = zoneCentroidW(z.polygon);
        const pts = z.polygon.map((p) => w(p));
        const r = Math.max(8, Math.sqrt(Math.max(...pts.map((p) => (p[0] - x) ** 2 + (p[1] - zz) ** 2))) * 0.8);
        return (
          <mesh key={z.id} userData={{ r }} position={[x, 1, zz]} rotation-x={-Math.PI / 2} geometry={G.torus()}>
            <meshBasicMaterial color="#ef4444" transparent opacity={0.85} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}

export function CrowdHeatmap({ layout }: { layout: LayoutDoc }) {
  const layers = useStore((s) => s.layers);
  const diffView = useStore((s) => s.diffView);
  const zones = layout.zones;
  return (
    <group>
      {layers.density && <DensityLayer />}
      {(layers.occupancy || diffView) && <ZoneFillLayer zones={zones} mode="occupancy" />}
      {layers.waiting && <ZoneFillLayer zones={zones} mode="waiting" />}
      {layers.waiting && <WaitBadges zones={zones} />}
      {layers.utilization && <UtilizationBars zones={zones} />}
      {layers.movement && <EdgeLayer layout={layout} kind="movement" />}
      {layers.congestion && <EdgeLayer layout={layout} kind="congestion" />}
      {layers.congestion && <CongestionRings zones={zones} />}
      {layers.stageDemand && <StageDemandLayer zones={zones} />}
    </group>
  );
}
