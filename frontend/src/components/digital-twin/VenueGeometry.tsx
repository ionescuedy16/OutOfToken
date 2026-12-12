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

export function PathPaving({ layout }: { layout: LayoutDoc }) {
  const geom = useMemo(() => {
    const idx = new Map(layout.pathways.nodes.map((n) => [n.id, n]));
    const parts: THREE.BufferGeometry[] = [];
    const widest = new Map<string, number>();
    for (const e of layout.pathways.edges) {
      const a = idx.get(e[0]), b = idx.get(e[1]);
      if (!a || !b) continue;
      const g = ribbonGeometry([w(a.p), w(b.p)], e[2], 0);
      g.deleteAttribute('uv'); g.deleteAttribute('normal');
      parts.push(g);
      widest.set(e[0], Math.max(widest.get(e[0]) ?? 0, e[2]));
      widest.set(e[1], Math.max(widest.get(e[1]) ?? 0, e[2]));
    }
    for (const n of layout.pathways.nodes) {
      const r = (widest.get(n.id) ?? 4) / 2;
      const c = new THREE.CircleGeometry(r, 16);
      c.rotateX(-Math.PI / 2);
      const [x, z] = w(n.p);
      c.translate(x, 0, z);
      c.deleteAttribute('uv'); c.deleteAttribute('normal');
      parts.push(c);
    }
    const merged = parts.length ? mergeGeometries(parts.map((p) => p.index ? p.toNonIndexed() : p)) : new THREE.BufferGeometry();
    merged.computeVertexNormals();
    parts.forEach((p) => p.dispose());
    return merged;
  }, [layout.pathways]);
  useEffect(() => () => geom.dispose(), [geom]);
  return <mesh geometry={geom} position-y={0.055} material={mat('#dccfb4', { rough: 0.9 })} receiveShadow />;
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
