import { Line } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { flatGeometry, m, ribbonGeometry, w } from '../../lib/geo';
import { G, mat, sharedUniforms } from '../../lib/materials';
import type { LayoutDoc, Px, Zone } from '../../lib/types';
import { useStore } from '../../state/store';
import { FerrisWheel } from './FerrisWheel';
import { InstancedSet, type InstanceSpec } from './Instanced';
import { ArenaStage, CenterStage, SmallStage } from './StageModel';
import {
  AmusementPark, BeerHall, Boulevard, BusModel, ComedyTent, Court, Gate, GeodesicDome, HypePlay, Kiosk, Lawn,
  Medical, Planets, PavilionTent, Plaza, Rink, Store, Toilet, Zipline,
} from './Structures';

/**
 * Paving per path kind. Heights sit well above the ground layers (0.02–0.06 m): with near=0.5 the depth
 * buffer resolves only ~2 cm at typical camera distances, so 1 cm offsets z-fight and the paths vanish.
 * Overlays (heatmap, flows) start at 0.28 m, so everything here stays below 0.25 m.
 */
const PAVING: Record<string, { color: string; rank: number }> = {
  promenade: { color: '#d39a7c', rank: 3 },
  plaza: { color: '#e0b49a', rank: 2 },
  path: { color: '#b8aea0', rank: 1 },
  trail: { color: '#a8865e', rank: 0 },
};
const CURB_COLOR = '#4a4038';
const CURB_EXTRA = 1.6; // metres of curb visible around each strip (0.8 per side)
const Y_CURB = 0.12, Y_PROM_AREA = 0.15, Y_PAVE = 0.18, Y_STRIPE = 0.21;

function merge(parts: THREE.BufferGeometry[]) {
  if (!parts.length) return new THREE.BufferGeometry();
  const flat = parts.map((p) => {
    if (p.attributes.uv) p.deleteAttribute('uv');
    if (p.attributes.normal) p.deleteAttribute('normal');
    return p.index ? p.toNonIndexed() : p;
  });
  const merged = mergeGeometries(flat);
  merged.computeVertexNormals();
  parts.forEach((p) => p.dispose());
  flat.forEach((p) => p.dispose());
  return merged;
}

function disc(p: Px, r: number, y: number) {
  const c = new THREE.CircleGeometry(r, 20);
  c.rotateX(-Math.PI / 2);
  const [x, z] = w(p);
  c.translate(x, y, z);
  return c;
}

export function PathPaving({ layout }: { layout: LayoutDoc }) {
  const promenade = layout.zones.find((z) => z.id === 'promenade');
  const built = useMemo(() => {
    const idx = new Map(layout.pathways.nodes.map((n) => [n.id, n]));
    const curb: THREE.BufferGeometry[] = [];
    const stripes: THREE.BufferGeometry[] = [];
    const byKind = new Map<string, THREE.BufferGeometry[]>();
    const widest = new Map<string, { width: number; kind: string }>();
    const kindOf = (k: string) => (PAVING[k] ? k : 'path');
    const note = (id: string, width: number, kind: string) => {
      const cur = widest.get(id);
      if (!cur || PAVING[kind].rank > PAVING[cur.kind].rank || (kind === cur.kind && width > cur.width)) widest.set(id, { width, kind });
    };
    for (const e of layout.pathways.edges) {
      const a = idx.get(e[0]), b = idx.get(e[1]);
      if (!a || !b) continue;
      const kind = kindOf(e[3]);
      const pts = [w(a.p), w(b.p)];
      curb.push(ribbonGeometry(pts, e[2] + CURB_EXTRA, Y_CURB));
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind)!.push(ribbonGeometry(pts, e[2], Y_PAVE));
      if (kind === 'promenade') stripes.push(ribbonGeometry(pts, 1.2, Y_STRIPE));
      note(e[0], e[2], kind);
      note(e[1], e[2], kind);
    }
    for (const n of layout.pathways.nodes) {
      const info = widest.get(n.id);
      if (!info) continue;
      const r = info.width / 2;
      curb.push(disc(n.p, r + CURB_EXTRA / 2, Y_CURB));
      byKind.get(info.kind)!.push(disc(n.p, r, Y_PAVE));
    }
    return {
      curb: merge(curb),
      stripes: merge(stripes),
      kinds: [...byKind.entries()].map(([kind, parts]) => ({ kind, geom: merge(parts) })),
    };
  }, [layout.pathways]);
  const promArea = useMemo(() => (promenade ? flatGeometry(promenade.polygon) : null), [promenade]);
  useEffect(() => () => {
    built.curb.dispose(); built.stripes.dispose(); built.kinds.forEach((k) => k.geom.dispose());
  }, [built]);
  useEffect(() => () => promArea?.dispose(), [promArea]);
  return (
    <group>
      <mesh geometry={built.curb} material={mat(CURB_COLOR, { rough: 0.95 })} receiveShadow />
      {promArea && <mesh geometry={promArea} position-y={Y_PROM_AREA} material={mat('#e6c3ad', { rough: 0.9 })} receiveShadow />}
      {built.kinds.map(({ kind, geom }) => (
        <mesh key={kind} geometry={geom} material={mat(PAVING[kind].color, { rough: 0.85, emissive: PAVING[kind].color, ei: 0.08 })} receiveShadow />
      ))}
      <mesh geometry={built.stripes} material={mat('#f5e1d3', { rough: 0.8, emissive: '#f5e1d3', ei: 0.15 })} />
    </group>
  );
}

function stallsFor(zones: Zone[], detail: number) {
  const bodies: InstanceSpec[] = [], roofs: InstanceSpec[] = [], signs: InstanceSpec[] = [];
  for (const z of zones) {
    const md = z.model as Record<string, any>;
    if (md.type !== 'stalls') continue;
    for (const row of md.rows as { from: Px; to: Px; count: number }[]) {
      const dx = row.to[0] - row.from[0], dy = row.to[1] - row.from[1];
      const yaw = -Math.atan2(dy, dx);
      const n = row.count;
      const spacing = Math.hypot(dx, dy) / Math.max(1, n - 1);
      const width = Math.min(m(spacing) * 0.8, 8);
      for (let k = 0; k < n; k++) {
        const f = n === 1 ? 0.5 : k / (n - 1);
        const [x, zz] = w([row.from[0] + dx * f, row.from[1] + dy * f]);
        bodies.push({ p: [x, 1.4, zz], s: [width, 2.8, 4], r: [0, yaw, 0] });
        roofs.push({ p: [x, 3.0, zz], s: [width + 0.6, 0.45, 5], r: [0.12, yaw, 0], c: k % 3 === 0 ? '#fdf2f8' : (md.color as string) });
        if (detail >= 1) signs.push({ p: [x, 2.3, zz], s: [width * 0.7, 0.7, 4.1], r: [0, yaw, 0], c: k % 2 ? '#fde68a' : '#a5f3fc' });
      }
    }
  }
  return { bodies, roofs, signs };
}

function Stalls({ zones, detail }: { zones: Zone[]; detail: number }) {
  const { bodies, roofs, signs } = useMemo(() => stallsFor(zones, detail), [zones, detail]);
  return (
    <group>
      <InstancedSet geometry={G.box()} material={mat('#fff7fb')} items={bodies} castShadow receiveShadow />
      <InstancedSet geometry={G.box()} material={mat('#ffffff', { emissive: '#3b0a2a', ei: 0.4 })} items={roofs} castShadow />
      <InstancedSet geometry={G.box()} material={mat('#ffffff', { emissive: '#ffffff', ei: 0.55 })} items={signs} />
    </group>
  );
}

const ZoneStructure = memo(function ZoneStructure({ z, detail }: { z: Zone; detail: number }) {
  const md = z.model as Record<string, any>;
  switch (md.type) {
    case 'arenaStage': return <ArenaStage model={md} zoneId={z.id} detail={detail} />;
    case 'centerStage': return <CenterStage model={md} zoneId={z.id} detail={detail} />;
    case 'beerHall': return <BeerHall model={md} />;
    case 'comedyTent': return <ComedyTent model={md} zoneId={z.id} />;
    case 'dome': return <GeodesicDome center={md.center} radius={md.radius} color={md.color ?? '#f472b6'} />;
    case 'plaza': return <Plaza model={md} zoneId={z.id} />;
    case 'smallStage': return <SmallStage center={md.center} faceTo={md.faceTo} zoneId={z.id} />;
    case 'kiosk': return <Kiosk model={md} />;
    case 'bus': return <BusModel model={md} />;
    case 'hypePlay': return <HypePlay />;
    case 'amusementPark': return <AmusementPark model={md} detail={detail} />;
    case 'ferrisWheel': return <FerrisWheel center={md.center} axisTo={md.axisTo} height={md.height} detail={detail} />;
    case 'planets': return <Planets model={md} />;
    case 'pavilionTent': return <PavilionTent model={md} />;
    case 'zipline': return <Zipline model={md} />;
    case 'court': return <Court model={md} />;
    case 'rink': return <Rink model={md} />;
    case 'store': return <Store model={md} />;
    case 'medical': return <Medical model={md} />;
    case 'toilet': return <Toilet model={md} />;
    case 'gate': return <Gate model={md} label={z.id === 'entrance_nw' || z.id === 'entrance_se'} />;
    case 'boulevard': return <Boulevard model={md} detail={detail} />;
    case 'lawn': return <Lawn poly={z.polygon} />;
    case 'tempAttraction': return <TempAttraction z={z} />;
    default: return null;
  }
});

function TempAttraction({ z }: { z: Zone }) {
  const md = z.model as Record<string, any>;
  const [x, zz] = w(md.center as Px);
  const color = (md.color as string) ?? '#22d3ee';
  return (
    <group position={[x, 0, zz]}>
      <mesh position-y={1.6} scale={[6, 3.2, 4]} geometry={G.box()} material={mat('#f8fafc')} castShadow />
      <mesh position-y={3.5} scale={[7, 0.5, 5]} geometry={G.box()} material={mat(color, { emissive: color, ei: 0.5 })} castShadow />
      <mesh position-y={6} scale={[0.15, 5, 0.15]} geometry={G.cyl(6)} material={mat('#e5e7eb')} />
      <mesh position-y={8.6} scale={[1.6, 1, 0.1]} geometry={G.box()} material={mat(color, { emissive: color, ei: 1.2 })} />
    </group>
  );
}

const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

function ZonePicker({ z }: { z: Zone }) {
  const geom = useMemo(() => flatGeometry(z.polygon), [z.polygon]);
  useEffect(() => () => geom.dispose(), [geom]);
  const onOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (useStore.getState().hovered !== z.id) useStore.setState({ hovered: z.id });
    document.body.style.cursor = 'pointer';
  };
  const onOut = () => {
    if (useStore.getState().hovered === z.id) useStore.setState({ hovered: null });
    document.body.style.cursor = '';
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return;
    e.stopPropagation();
    const s = useStore.getState();
    if (s.editMode && (s.editTool === 'add' || s.editTool === 'connect')) return;
    s.select(z.id);
    if (!s.editMode) s.requestCamera({ kind: 'focus', zoneId: z.id });
  };
  return (
    <group onPointerOver={onOver} onPointerOut={onOut} onClick={onClick}>
      <mesh geometry={geom} position-y={0.4} material={pickMat} />
    </group>
  );
}

function Outline({ z, color, pulse }: { z: Zone; color: string; pulse: boolean }) {
  const pts = useMemo(() => {
    const p = z.polygon.map((q) => { const [x, zz] = w(q); return new THREE.Vector3(x, 0.6, zz); });
    p.push(p[0].clone());
    return p;
  }, [z.polygon]);
  const fill = useMemo(() => flatGeometry(z.polygon), [z.polygon]);
  useEffect(() => () => fill.dispose(), [fill]);
  const fillMat = useMemo(() => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }), [color]);
  useEffect(() => () => fillMat.dispose(), [fillMat]);
  useFrame(() => { if (pulse) fillMat.opacity = 0.12 + 0.1 * (0.5 + 0.5 * Math.sin(sharedUniforms.uTime.value * 4)); });
  return (
    <group>
      <Line points={pts} color={color} lineWidth={3} transparent opacity={0.95} depthTest={false} renderOrder={10} />
      <mesh geometry={fill} position-y={0.5} material={fillMat} renderOrder={9} />
    </group>
  );
}

export function ZoneHighlights({ zones }: { zones: Zone[] }) {
  const hovered = useStore((s) => s.hovered);
  const selected = useStore((s) => s.selected);
  const hz = zones.find((z) => z.id === hovered);
  const sz = zones.find((z) => z.id === selected);
  return (
    <group>
      {sz && <Outline key={`s-${sz.id}`} z={sz} color="#22d3ee" pulse />}
      {hz && hz.id !== sz?.id && <Outline key={`h-${hz.id}`} z={hz} color="#f0abfc" pulse={false} />}
    </group>
  );
}

export function VenueGeometry({ layout, detail }: { layout: LayoutDoc; detail: number }) {
  const zones = layout.zones;
  return (
    <group>
      <PathPaving layout={layout} />
      <ArenaFloor zones={zones} />
      {zones.map((z) => <ZoneStructure key={z.id + JSON.stringify(z.model).length} z={z} detail={detail} />)}
      <Stalls zones={zones} detail={detail} />
      {zones.map((z) => <ZonePicker key={z.id} z={z} />)}
      <ZoneHighlights zones={zones} />
    </group>
  );
}

function ArenaFloor({ zones }: { zones: Zone[] }) {
  const arena = zones.find((z) => z.id === 'arena');
  const stage = zones.find((z) => z.id === 'center_stage');
  const g1 = useMemo(() => (arena ? flatGeometry(arena.polygon) : null), [arena]);
  const g2 = useMemo(() => (stage ? flatGeometry(stage.polygon) : null), [stage]);
  useEffect(() => () => { g1?.dispose(); g2?.dispose(); }, [g1, g2]);
  const swirl = arena ? w([1735, 1020]) : null;
  return (
    <group>
      {g1 && <mesh geometry={g1} position-y={0.06} material={mat('#ead3cc', { rough: 0.85 })} receiveShadow />}
      {g2 && <mesh geometry={g2} position-y={0.06} material={mat('#efdcd0', { rough: 0.85 })} receiveShadow />}
      {swirl && [10, 18, 26, 34].map((r, i) => (
        <mesh key={r} position={[swirl[0], 0.1, swirl[1]]} rotation-x={-Math.PI / 2} scale={[r, r, 20]} geometry={G.torus()} material={mat(i % 2 ? '#dcbfb5' : '#e5c9bf')} />
      ))}
    </group>
  );
}
