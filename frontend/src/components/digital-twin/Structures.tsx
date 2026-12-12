import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { m, w } from '../../lib/geo';
import { G, mat, sharedUniforms } from '../../lib/materials';
import type { Px } from '../../lib/types';
import { NeonWord } from './Environment';
import { InstancedSet, type InstanceSpec } from './Instanced';
import { SmallStage, stageEnergy } from './StageModel';

type AnyModel = Record<string, any>;
const at = (p: Px, y = 0): [number, number, number] => { const [x, z] = w(p); return [x, y, z]; };

function canvasTexture(draw: (c: CanvasRenderingContext2D, s: number) => void, size = 256) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  draw(ctx, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

let _checker: THREE.Texture | null = null;
function checkerTex() {
  if (!_checker) _checker = canvasTexture((c, s) => {
    const n = 8;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { c.fillStyle = (i + j) % 2 ? '#2a1838' : '#fbcfe8'; c.fillRect((i * s) / n, (j * s) / n, s / n, s / n); }
  });
  return _checker;
}

export function BeerHall({ model }: { model: AnyModel }) {
  const [wpx, hpx] = model.size as [number, number];
  const W = m(wpx), D = m(hpx) * 0.75;
  const roof = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-D / 2 - 1, 0); s.lineTo(0, 5); s.lineTo(D / 2 + 1, 0); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: W + 2, bevelEnabled: false });
    g.translate(0, 0, -(W + 2) / 2);
    g.rotateY(Math.PI / 2);
    return g;
  }, [W, D]);
  useEffect(() => () => roof.dispose(), [roof]);
  const benches = useMemo<InstanceSpec[]>(() => {
    const out: InstanceSpec[] = [];
    const [tx, , tz] = at(model.terrace);
    for (let i = -4; i <= 4; i++) for (let j = -1; j <= 1; j++) out.push({ p: [tx + i * 4.2, 0.45, tz + j * 4.5], s: [3, 0.9, 1] });
    return out;
  }, [model.terrace]);
  const [cx, , cz] = at(model.center);
  return (
    <group>
      <group position={[cx, 0, cz]}>
        <mesh position-y={3} scale={[W, 6, D]} geometry={G.box()} material={mat('#7c4a2d')} castShadow receiveShadow />
        <mesh position-y={6} geometry={roof} material={mat('#3f1f1a', { rough: 0.8 })} castShadow />
        <mesh position={[0, 3, D / 2 + 0.05]} scale={[W * 0.9, 2.4, 0.1]} geometry={G.box()} material={mat('#fde68a', { emissive: '#f59e0b', ei: 0.5 })} />
        <mesh position={[0, 8.2, D / 2 + 0.3]} scale={[14, 2.2, 0.3]} geometry={G.box()} material={mat('#b91c1c', { emissive: '#ef4444', ei: 0.6 })} />
      </group>
      <InstancedSet geometry={G.box()} material={mat('#a16207')} items={benches} castShadow />
      <StringLights from={[model.center[0] - wpx / 2, model.terrace[1] - 22]} to={[model.center[0] + wpx / 2, model.terrace[1] - 22]} y={4} count={18} />
      <StringLights from={[model.center[0] - wpx / 2, model.terrace[1] + 22]} to={[model.center[0] + wpx / 2, model.terrace[1] + 22]} y={4} count={18} />
    </group>
  );
}

export function StringLights({ from, to, y, count, color = '#fde68a' }: { from: Px; to: Px; y: number; count: number; color?: string }) {
  const items = useMemo<InstanceSpec[]>(() => Array.from({ length: count }, (_, i) => {
    const f = i / Math.max(1, count - 1);
    const [x, z] = w([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
    return { p: [x, y - Math.sin(f * Math.PI * 4) ** 2 * 0.6, z], s: 0.28 };
  }), [from, to, y, count]);
  return <InstancedSet geometry={G.sphere(6)} material={mat(color, { emissive: color, ei: 2 })} items={items} />;
}

export function GeodesicDome({ center, radius, color = '#f472b6' }: { center: Px; radius: number; color?: string }) {
  const r = m(radius);
  const { body, edges } = useMemo(() => {
    const g = new THREE.IcosahedronGeometry(r, 2);
    const e = new THREE.EdgesGeometry(g, 1);
    return { body: g, edges: e };
  }, [r]);
  useEffect(() => () => { body.dispose(); edges.dispose(); }, [body, edges]);
  const lineMat = useMemo(() => new THREE.LineBasicMaterial({ color: '#fdf2f8' }), []);
  useEffect(() => () => lineMat.dispose(), [lineMat]);
  return (
    <group position={at(center, -r * 0.15)}>
      <mesh geometry={body} material={mat(color, { emissive: color, ei: 0.25, transparent: true, opacity: 0.82, rough: 0.3 })} castShadow />
      <lineSegments geometry={edges} material={lineMat} />
      <mesh position-y={r * 0.15} rotation-x={-Math.PI / 2} scale={[r * 1.05, r * 1.05, 1]} geometry={G.torus()} material={mat('#a21caf')} />
    </group>
  );
}

export function ComedyTent({ model, zoneId }: { model: AnyModel; zoneId: string }) {
  const R = m(model.radius);
  const shell = useMemo(() => new THREE.SphereGeometry(R * 0.55, 24, 12, 0, Math.PI, 0, Math.PI / 2), [R]);
  const tier = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, 32, 1, false, -Math.PI / 2, Math.PI), []);
  useEffect(() => () => { shell.dispose(); tier.dispose(); }, [shell, tier]);
  return (
    <group position={at(model.center)} rotation-y={Math.PI}>
      {[1, 0.8, 0.6].map((k, i) => (
        <mesh key={i} geometry={tier} position-y={0.5 + i * 0.6} scale={[R * k, 1 + i * 1.2, R * k]} material={mat(i % 2 ? '#f9a8d4' : '#ec4899')} castShadow receiveShadow />
      ))}
      <mesh position={[0, 0, R * 0.65]} rotation-y={Math.PI} geometry={shell} material={mat('#fdf2f8', { side: THREE.DoubleSide, emissive: '#f472b6', ei: 0.15 })} castShadow />
      <mesh position={[0, 0.7, R * 0.6]} scale={[R * 0.8, 1.4, 4]} geometry={G.box()} material={mat('#2a1838')} />
      <StageSpot zoneId={zoneId} pos={[0, 6, R * 0.55]} />
    </group>
  );
}

function StageSpot({ zoneId, pos }: { zoneId: string; pos: [number, number, number] }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!ref.current) return;
    const e = stageEnergy(zoneId);
    (ref.current.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.3 + e * 2.2;
  });
  return <mesh ref={ref} position={pos} scale={0.6} geometry={G.sphere(10)} material={useMemo(() => new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#f0abfc' }), [])} />;
}

export function Plaza({ model, zoneId }: { model: AnyModel; zoneId: string }) {
  const [cx, , cz] = at(model.center);
  const r = Math.min(m(model.size[0]), m(model.size[1])) * 0.45;
  return (
    <group>
      <mesh position={[cx, 0.12, cz]} scale={[r, 0.1, r]} geometry={G.cyl(48)} material={mat('#f5e6d3')} receiveShadow />
      {[0.35, 0.65, 0.95].map((k) => (
        <mesh key={k} position={[cx, 0.2, cz]} rotation-x={-Math.PI / 2} scale={[r * k, r * k, 1]} geometry={G.torus()} material={mat('#e7c9a9')} />
      ))}
      <SmallStage center={model.stage} faceTo={model.faceTo} zoneId={zoneId} color="#db2777" />
    </group>
  );
}

export function Kiosk({ model }: { model: AnyModel }) {
  const [cx, , cz] = at(model.center);
  const W = m(model.size[0]) * 0.8, D = m(model.size[1]) * 0.6;
  const c = (model.color as string) ?? '#7a1f6e';
  return (
    <group position={[cx, 0, cz]}>
      <mesh position-y={1.6} scale={[W, 3.2, D]} geometry={G.box()} material={mat('#f5f0ff')} castShadow receiveShadow />
      <mesh position-y={3.45} scale={[W + 1.2, 0.5, D + 1.6]} geometry={G.box()} material={mat(c, { emissive: c, ei: 0.25 })} castShadow />
      <mesh position={[0, 2.2, D / 2 + 0.05]} scale={[W * 0.8, 1.2, 0.1]} geometry={G.box()} material={mat(model.screen ? '#22d3ee' : '#fde68a', { emissive: model.screen ? '#22d3ee' : '#f59e0b', ei: 0.8 })} />
      {model.bar && <mesh position={[0, 1.1, D / 2 + 1]} scale={[W, 1.1, 0.8]} geometry={G.box()} material={mat('#3b0764')} />}
    </group>
  );
}

export function BusModel({ model }: { model: AnyModel }) {
  return (
    <group position={at(model.center)} rotation-y={(model.yaw ?? 0) + 0.2}>
      <mesh position-y={2} scale={[12, 3.2, 3]} geometry={G.box()} material={mat('#f472b6', { rough: 0.45 })} castShadow />
      <mesh position={[0, 2.6, 1.52]} scale={[10.5, 1.1, 0.05]} geometry={G.box()} material={mat('#0f172a', { emissive: '#22d3ee', ei: 0.35 })} />
      <mesh position={[0, 2.6, -1.52]} scale={[10.5, 1.1, 0.05]} geometry={G.box()} material={mat('#0f172a', { emissive: '#22d3ee', ei: 0.35 })} />
      {[-4, 4].map((x) => [-1.5, 1.5].map((z) => (
        <mesh key={`${x}${z}`} position={[x, 0.55, z]} rotation-x={Math.PI / 2} scale={[0.55, 0.4, 0.55]} geometry={G.cyl(12)} material={mat('#111')} />
      )))}
      <mesh position={[0, 3.8, 0]} scale={[8, 0.4, 2.6]} geometry={G.box()} material={mat('#fde68a', { emissive: '#facc15', ei: 0.6 })} />
    </group>
  );
}

export function HypePlay() {
  const P = (x: number, y: number, wpx: number, hpx: number, hgt: number, color: string, opts: { tex?: boolean; emissive?: string; yaw?: number } = {}) => {
    const [cx, cz] = w([x, y]);
    return { pos: [cx, hgt / 2, cz] as [number, number, number], scale: [m(wpx), hgt, m(hpx)] as [number, number, number], color, ...opts };
  };
  const blocks = [
    P(1955, 985, 90, 10, 3, '#f472b6'), P(1955, 1002, 90, 10, 3.6, '#ec4899'), P(1955, 1019, 90, 10, 3, '#f9a8d4'),
    P(2015, 978, 26, 22, 4, '#ffffff', { tex: true, yaw: 0.6 }),
    P(2040, 1030, 26, 90, 5, '#f9a8d4', { yaw: -0.25 }),
    P(1965, 1120, 110, 22, 4, '#ffffff', { tex: true }),
    P(1945, 1160, 80, 22, 3, '#fbcfe8'), P(1940, 1180, 70, 14, 2.4, '#f9a8d4'),
    P(1935, 1045, 50, 14, 2.8, '#f472b6'),
    P(2045, 1160, 20, 18, 3.2, '#fda4af', { yaw: 0.5 }),
  ];
  const [lx, lz] = w([1975, 1062]);
  const tex = checkerTex();
  const dots = useMemo<InstanceSpec[]>(() => [0, 1, 2, 3].map((i) => { const [x, z] = w([2040, 1000 + i * 20]); return { p: [x, 5.3, z], s: [2, 0.6, 2], c: i % 2 ? '#facc15' : '#fde047' }; }), []);
  return (
    <group>
      {blocks.map((b, i) => (
        <mesh key={i} position={b.pos} rotation-y={b.yaw ?? 0} scale={b.scale} geometry={G.box()} castShadow receiveShadow
          material={b.tex ? mat2Tex(tex) : mat(b.color, { emissive: b.color, ei: 0.08 })} />
      ))}
      <InstancedSet geometry={G.cyl(16)} material={mat('#ffffff', { emissive: '#facc15', ei: 0.4 })} items={dots} />
      {/* hype logo pavilion */}
      <group position={[lx, 0, lz]}>
        <mesh position-y={2.6} scale={[14, 5.2, 7]} geometry={G.box()} material={mat('#1e1030')} castShadow />
        <mesh position-y={5.5} rotation-x={-Math.PI / 2} scale={[7.5, 3.6, 1]} geometry={G.sphere(24)} material={mat('#1e1030')} />
        <group position={[0, 2.6, 3.6]}>
          <NeonWord text="NIBIRU" size={1.3} stroke={0.28} color="#f472b6" />
        </group>
      </group>
      <GeodesicDome center={[1950, 948]} radius={20} color="#f472b6" />
      <GeodesicDome center={[1995, 940]} radius={12} color="#fb7185" />
      <GeodesicDome center={[2150, 1155]} radius={22} color="#f472b6" />
      <mesh position={at([2005, 965], 0.6)} scale={[m(16), 1.2, m(16)]} geometry={G.cyl(24)} material={mat('#f9a8d4')} />
      {/* peach tents near the SE access */}
      {[[2090, 1095], [2150, 1090]].map((p, i) => (
        <mesh key={i} position={at(p as Px, 3)} rotation-y={0.785} scale={[m(40), 6, m(40)]} geometry={G.cone(4)} material={mat('#fdba9a')} castShadow />
      ))}
    </group>
  );
}

const texMats = new Map<THREE.Texture, THREE.Material>();
function mat2Tex(t: THREE.Texture) {
  let mm = texMats.get(t);
  if (!mm) { mm = new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }); texMats.set(t, mm); }
  return mm;
}

export function AmusementPark({ model, detail }: { model: AnyModel; detail: number }) {
  const carousel = useRef<THREE.Group>(null);
  const swing = useRef<THREE.Group>(null);
  const pendulum = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const t = sharedUniforms.uTime.value;
    if (carousel.current) carousel.current.rotation.y += dt * 0.5;
    if (swing.current) { swing.current.rotation.y += dt * 1.1; swing.current.children.forEach((c) => { c.rotation.z = 0.5 + 0.1 * Math.sin(t); }); }
    if (pendulum.current) pendulum.current.rotation.z = Math.sin(t * 0.9) * 1.6;
  });
  const [bx, , bz] = at(model.bumper);
  const cars = useMemo<InstanceSpec[]>(() => Array.from({ length: 10 }, (_, i) => ({ p: [bx - 10 + (i % 5) * 5, 0.6, bz - 4 + Math.floor(i / 5) * 7], s: [1.6, 0.9, 2.4], r: [0, i * 0.7, 0], c: ['#22d3ee', '#f472b6', '#facc15', '#a855f7'][i % 4] })), [bx, bz]);
  const swingSeats = detail >= 2 ? 16 : 8;
  return (
    <group>
      {/* bumper cars */}
      <mesh position={[bx, 0.2, bz]} scale={[28, 0.4, 18]} geometry={G.box()} material={mat('#d1d5db')} receiveShadow />
      <mesh position={[bx, 4.5, bz]} scale={[28, 0.4, 18]} geometry={G.box()} material={mat('#fbcfe8', { transparent: true, opacity: 0.55 })} />
      <InstancedSet geometry={G.box()} material={mat('#ffffff')} items={cars} />
      {/* carousel */}
      <group position={at(model.carousel)}>
        <mesh position-y={0.5} scale={[9, 1, 9]} geometry={G.cyl(24)} material={mat('#a21caf')} receiveShadow />
        <group ref={carousel}>
          <mesh position-y={1.1} scale={[8.2, 0.3, 8.2]} geometry={G.cyl(24)} material={mat('#fdf2f8')} />
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            return (
              <group key={i} position={[Math.cos(a) * 6.5, 0, Math.sin(a) * 6.5]}>
                <mesh position-y={3.5} scale={[0.1, 5, 0.1]} geometry={G.cyl(6)} material={mat('#facc15', { metal: 0.8 })} />
                <mesh position-y={2.4} scale={[0.6, 0.9, 1.6]} geometry={G.box()} material={mat(i % 2 ? '#f472b6' : '#ffffff')} />
              </group>
            );
          })}
          <mesh position-y={7.4} scale={[9.5, 3, 9.5]} geometry={G.cone(24)} material={mat('#ec4899', { emissive: '#ec4899', ei: 0.2 })} castShadow />
        </group>
      </group>
      {/* swing ride (Fly Tour) */}
      <group position={at(model.swing)}>
        <mesh position-y={9} scale={[0.9, 18, 0.9]} geometry={G.cyl(12)} material={mat('#e5e7eb', { metal: 0.7 })} castShadow />
        <group ref={swing} position-y={17}>
          <mesh scale={[6, 1, 6]} geometry={G.cone(24)} material={mat('#c026d3', { emissive: '#c026d3', ei: 0.3 })} />
          {Array.from({ length: swingSeats }, (_, i) => {
            const a = (i / swingSeats) * Math.PI * 2;
            return (
              <group key={i} rotation-y={a}>
                <group position={[5.5, -0.5, 0]} rotation-z={0.5}>
                  <mesh position-y={-3} scale={[0.04, 6, 0.04]} geometry={G.box()} material={mat('#d4d4d8')} />
                  <mesh position-y={-6} scale={[0.6, 0.3, 0.6]} geometry={G.box()} material={mat('#22d3ee', { emissive: '#22d3ee', ei: 0.3 })} />
                </group>
              </group>
            );
          })}
        </group>
      </group>
      {/* pendulum ride */}
      <group position={at(model.pendulum)}>
        {[-1, 1].map((s) => <mesh key={s} position={[0, 7, s * 3]} rotation-x={s * 0.3} scale={[0.8, 15, 0.8]} geometry={G.box()} material={mat('#9ca3af', { metal: 0.6 })} castShadow />)}
        <group ref={pendulum} position-y={14}>
          <mesh position-y={-6} scale={[0.8, 12, 0.8]} geometry={G.box()} material={mat('#f472b6')} />
          <mesh position-y={-12} scale={[3.2, 1.5, 3.2]} geometry={G.cyl(16)} material={mat('#7c3aed', { emissive: '#a855f7', ei: 0.4 })} />
        </group>
      </group>
    </group>
  );
}

const planetShader = {
  vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix*normal); vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
  fragmentShader: /* glsl */ `
    uniform vec3 c1; uniform vec3 c2; uniform float kind; uniform float uTime; uniform float uNight; varying vec3 vN; varying vec3 vP;
    float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
    float n3(vec3 p){ vec3 i=floor(p); vec3 f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
    void main(){
      vec3 p = normalize(vP);
      float b = kind > 0.5 ? sin(p.y*14.0 + n3(p*4.0)*3.0)*0.5+0.5 : n3(p*3.0 + uTime*0.02);
      vec3 col = mix(c1, c2, b);
      float l = max(0.0, dot(vN, normalize(vec3(0.4,0.8,0.3))))*0.75 + 0.35;
      if (kind > 1.5) { col = mix(vec3(1.0,0.55,0.1), vec3(1.0,0.85,0.3), n3(p*5.0 + uTime*0.2)); l = 1.4; }
      col *= l;
      col += uNight * 0.18 * c2;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function Planets({ model }: { model: AnyModel }) {
  const list = model.planets as { p: Px; r: number; kind: string; c1?: string; c2?: string }[];
  const SCALE = 0.55; // planet sculpture size ESTIMATED from the map drawing, reduced for realism
  const mats = useMemo(() => list.map((pl) => new THREE.ShaderMaterial({
    uniforms: {
      c1: { value: new THREE.Color(pl.c1 ?? '#f59e0b') }, c2: { value: new THREE.Color(pl.c2 ?? '#ef4444') },
      kind: { value: pl.kind === 'sun' ? 2 : pl.kind === 'banded' || pl.kind === 'ringed' ? 1 : 0 },
      uTime: sharedUniforms.uTime, uNight: sharedUniforms.uNight,
    },
    ...planetShader,
  })), [list]);
  useEffect(() => () => mats.forEach((x) => x.dispose()), [mats]);
  const ring = useMemo(() => new THREE.RingGeometry(1.4, 2.2, 48), []);
  useEffect(() => () => ring.dispose(), [ring]);
  return (
    <group>
      {list.map((pl, i) => {
        const r = m(pl.r) * SCALE;
        const [x, z] = w(pl.p);
        return (
          <group key={i} position={[x, r * 1.05 + 0.6, z]}>
            <mesh scale={r} geometry={G.sphere(32)} material={mats[i]} castShadow />
            {pl.kind === 'ringed' && <mesh rotation={[-1.2, 0, 0.3]} scale={r} geometry={ring} material={mat('#d6cbb5', { side: THREE.DoubleSide })} />}
            {pl.kind === 'sun' && <pointLight color="#fb923c" intensity={0} distance={r * 6} />}
            <mesh position-y={-r * 1.05 - 0.3} scale={[r * 0.5, 0.6, r * 0.5]} geometry={G.cyl(16)} material={mat('#e5e7eb')} receiveShadow />
          </group>
        );
      })}
    </group>
  );
}

export function PavilionTent({ model }: { model: AnyModel }) {
  const R = m(model.radius) * 0.8;
  const roof = useMemo(() => {
    const g = new THREE.ConeGeometry(R, R * 0.45, 24, 1, true);
    const cols: number[] = [];
    const pos = g.attributes.position;
    const a = new THREE.Color('#f9a8d4'), b = new THREE.Color('#fdf2f8');
    for (let i = 0; i < pos.count; i++) {
      const ang = Math.atan2(pos.getZ(i), pos.getX(i));
      const c = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 12) % 2 ? a : b;
      cols.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, [R]);
  const roofMat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.7, flatShading: true }), []);
  useEffect(() => () => { roof.dispose(); roofMat.dispose(); }, [roof, roofMat]);
  return (
    <group position={at(model.center)}>
      <mesh position-y={3} scale={[R * 0.98, 6, R * 0.98]} geometry={G.cyl(24)} material={mat('#fce7f3', { transparent: true, opacity: 0.75 })} castShadow />
      <mesh position-y={6 + R * 0.225} geometry={roof} material={roofMat} castShadow />
      <mesh position-y={10 + R * 0.2} scale={[0.4, 6, 0.4]} geometry={G.cyl(8)} material={mat('#ec4899')} />
      {[0.8, 2.4, 3.9, 5.5].map((a, i) => (
        <mesh key={i} position={[Math.cos(a) * R * 1.35, 3.5, Math.sin(a) * R * 1.35]} rotation-y={-a} rotation-z={0.0}
          scale={[0.08, 7, 0.08]} geometry={G.box()} material={mat('#9f1239')} />
      ))}
    </group>
  );
}

export function Zipline({ model }: { model: AnyModel }) {
  const [ax, az] = w(model.from);
  const [bx, bz] = w(model.to);
  const H1 = 16, H2 = 4;
  const curve = useMemo(() => new THREE.QuadraticBezierCurve3(new THREE.Vector3(ax, H1, az), new THREE.Vector3((ax + bx) / 2, (H1 + H2) / 2 - 2, (az + bz) / 2), new THREE.Vector3(bx, H2, bz)), [ax, az, bx, bz]);
  const tube = useMemo(() => new THREE.TubeGeometry(curve, 40, 0.06, 4, false), [curve]);
  useEffect(() => () => tube.dispose(), [tube]);
  const rider = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!rider.current) return;
    const f = (sharedUniforms.uTime.value * 0.08) % 1;
    rider.current.position.copy(curve.getPoint(f)).add(new THREE.Vector3(0, -1.2, 0));
  });
  return (
    <group>
      <mesh geometry={tube} material={mat('#1f2937')} />
      <group position={[ax, 0, az]}>
        <mesh position-y={H1 / 2} scale={[3, H1, 3]} geometry={G.box()} material={mat('#facc15')} castShadow />
        <mesh position-y={H1 + 0.3} scale={[5, 0.6, 5]} geometry={G.box()} material={mat('#1d4ed8')} />
      </group>
      <mesh position={[bx, H2 / 2, bz]} scale={[1.6, H2, 1.6]} geometry={G.box()} material={mat('#1d4ed8')} castShadow />
      <mesh ref={rider} scale={[0.5, 1.2, 0.5]} geometry={G.cyl(6)} material={mat('#ef4444', { emissive: '#ef4444', ei: 0.4 })} />
    </group>
  );
}

export function Court({ model }: { model: AnyModel }) {
  const [cx, , cz] = at(model.center);
  const W = m(model.size[0]) * 0.92, D = m(model.size[1]) * 0.92;
  const basket = model.kind === 'basketball';
  return (
    <group position={[cx, 0, cz]}>
      <mesh position-y={0.15} scale={[W, 0.1, D]} geometry={G.box()} material={mat(basket ? '#c2410c' : '#1d4ed8')} receiveShadow />
      <mesh position-y={0.22} scale={[W * 0.86, 0.02, D * 0.8]} geometry={G.box()} material={mat(basket ? '#ea580c' : '#2563eb')} receiveShadow />
      <mesh position-y={0.25} scale={[0.15, 0.02, D * 0.8]} geometry={G.box()} material={mat('#ffffff')} />
      {basket ? (
        <>
          <mesh position-y={0.26} rotation-x={-Math.PI / 2} scale={[2.2, 2.2, 1]} geometry={G.torus()} material={mat('#ffffff')} />
          {[-1, 1].map((s) => (
            <group key={s} position={[s * W * 0.45, 0, 0]}>
              <mesh position-y={1.6} scale={[0.15, 3.2, 0.15]} geometry={G.cyl(6)} material={mat('#374151')} />
              <mesh position={[-s * 0.3, 3.3, 0]} scale={[0.08, 1.1, 1.8]} geometry={G.box()} material={mat('#f8fafc')} />
            </group>
          ))}
        </>
      ) : (
        <>
          <mesh position-y={0.25} scale={[W * 0.86, 0.02, 0.12]} geometry={G.box()} material={mat('#ffffff')} />
          <mesh position-y={2} scale={[W, 4, D]} geometry={G.box()} material={mat('#bae6fd', { transparent: true, opacity: 0.18 })} />
          <mesh position-y={0.7} scale={[0.06, 0.9, D * 0.8]} geometry={G.box()} material={mat('#111827')} />
        </>
      )}
    </group>
  );
}

export function Rink({ model }: { model: AnyModel }) {
  const r = m(model.radius);
  return (
    <group position={at(model.center)}>
      <mesh position-y={0.15} scale={[r, 0.2, r]} geometry={G.cyl(48)} material={mat('#f0855a')} receiveShadow />
      <mesh position-y={0.28} scale={[r * 0.88, 0.05, r * 0.88]} geometry={G.cyl(48)} material={mat('#7c3aed', { rough: 0.25, metal: 0.1 })} receiveShadow />
      <mesh position-y={0.7} rotation-x={-Math.PI / 2} scale={[r, r, 14]} geometry={G.torus()} material={mat('#fdf2f8', { emissive: '#22d3ee', ei: 0.3 })} />
    </group>
  );
}

export function Store({ model }: { model: AnyModel }) {
  const [cx, , cz] = at(model.center);
  const W = m(model.size[0]) * 0.9, D = m(model.size[1]) * 0.85;
  const sign = useMemo(() => canvasTexture((c, s) => {
    c.fillStyle = '#0050aa'; c.fillRect(0, 0, s, s);
    c.fillStyle = '#ffe500'; c.beginPath(); c.arc(s / 2, s / 2, s * 0.38, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#e60a14'; c.lineWidth = s * 0.03; c.stroke();
    c.fillStyle = '#0050aa'; c.font = `bold ${s * 0.22}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('LIDL', s / 2, s / 2 + 4);
  }), []);
  const signMat = useMemo(() => new THREE.MeshStandardMaterial({ map: sign, emissive: '#ffffff', emissiveMap: sign, emissiveIntensity: 0.25 }), [sign]);
  useEffect(() => () => { sign.dispose(); signMat.dispose(); }, [sign, signMat]);
  return (
    <group position={[cx, 0, cz]}>
      <mesh position-y={3.5} scale={[W, 7, D]} geometry={G.box()} material={mat('#e5e7eb')} castShadow receiveShadow />
      <mesh position-y={7.2} scale={[W + 0.6, 0.5, D + 0.6]} geometry={G.box()} material={mat('#be185d')} castShadow />
      <mesh position={[-W / 2 - 0.06, 4, 0]} rotation-y={-Math.PI / 2} scale={[7, 7, 1]} geometry={G.plane()} material={signMat} />
      <mesh position={[-W / 2 - 0.05, 1.5, 0]} rotation-y={-Math.PI / 2} scale={[D * 0.6, 3, 1]} geometry={G.plane()} material={mat('#0f172a', { emissive: '#bae6fd', ei: 0.4 })} />
    </group>
  );
}

export function Medical({ model }: { model: AnyModel }) {
  const [cx, , cz] = at(model.center);
  const W = m(model.size[0]) * 0.7, D = m(model.size[1]) * 0.6;
  return (
    <group position={[cx, 0, cz]}>
      <mesh position-y={2.5} scale={[W, 5, D]} geometry={G.box()} material={mat('#f8fafc')} castShadow receiveShadow />
      <mesh position-y={5.1} scale={[W + 0.4, 0.3, D + 0.4]} geometry={G.box()} material={mat('#6d28d9')} />
      <mesh position-y={5.4} scale={[7, 0.3, 2]} geometry={G.box()} material={mat('#dc2626', { emissive: '#ef4444', ei: 0.6 })} />
      <mesh position-y={5.4} scale={[2, 0.3, 7]} geometry={G.box()} material={mat('#dc2626', { emissive: '#ef4444', ei: 0.6 })} />
      <mesh position={[W / 2 + 4, 1.3, 0]} scale={[2.4, 2.4, 5.5]} geometry={G.box()} material={mat('#ffffff')} castShadow />
    </group>
  );
}

export function Toilet({ model }: { model: AnyModel }) {
  const [cx, , cz] = at(model.center);
  const W = m(model.size[0]) * 0.8, D = m(model.size[1]) * 0.7;
  return (
    <group position={[cx, 0, cz]}>
      <mesh position-y={1.5} scale={[W, 3, D]} geometry={G.box()} material={mat('#e2e8f0')} castShadow receiveShadow />
      <mesh position-y={3.15} scale={[W + 0.4, 0.3, D + 0.4]} geometry={G.box()} material={mat('#db2777', { emissive: '#db2777', ei: 0.3 })} />
    </group>
  );
}

export function Gate({ model, label }: { model: AnyModel; label: boolean }) {
  const yaw = ((model.yaw ?? 0) * Math.PI) / 180;
  return (
    <group position={at(model.center)} rotation-y={yaw}>
      {[-9, 9].map((x) => <mesh key={x} position={[x, 4, 0]} scale={[1.6, 8, 1.6]} geometry={G.box()} material={mat('#3b0764')} castShadow />)}
      <mesh position={[0, 8.4, 0]} scale={[20, 1.6, 1.8]} geometry={G.box()} material={mat('#c026d3', { emissive: '#c026d3', ei: 0.5 })} castShadow />
      {label && <group position={[0, 9.6, 0.4]}><NeonWord text="NIBIRU" size={1.6} stroke={0.32} color="#f9a8d4" /></group>}
      {[-6, -3, 0, 3, 6].map((x) => <mesh key={x} position={[x, 0.6, 0]} scale={[0.5, 1.2, 1.4]} geometry={G.box()} material={mat('#9ca3af', { metal: 0.6 })} />)}
    </group>
  );
}

export function Boulevard({ model, detail }: { model: AnyModel; detail: number }) {
  const { poles, tops } = useMemo(() => {
    const poles: InstanceSpec[] = [], tops: InstanceSpec[] = [];
    (model.umbrellas as Px[]).forEach((p, i) => {
      const [x, z] = w(p);
      for (let k = 0; k < (detail >= 2 ? 3 : 1); k++) {
        const ox = (k - 1) * 9;
        poles.push({ p: [x + ox, 1.4, z], s: [0.08, 2.8, 0.08] });
        tops.push({ p: [x + ox, 2.9, z], s: [2.6, 0.7, 2.6], c: (i + k) % 2 ? '#fde68a' : '#fbcfe8' });
      }
    });
    return { poles, tops };
  }, [model.umbrellas, detail]);
  return (
    <group>
      <InstancedSet geometry={G.cyl(4)} material={mat('#e5e7eb')} items={poles} />
      <InstancedSet geometry={G.cone(8)} material={mat('#ffffff')} items={tops} castShadow />
      <StringLights from={[1270, 455]} to={[1960, 455]} y={5} count={detail >= 2 ? 70 : 34} color="#f0abfc" />
      <StringLights from={[1270, 495]} to={[1960, 500]} y={5} count={detail >= 2 ? 70 : 34} color="#a5f3fc" />
    </group>
  );
}

export function Lawn({ poly }: { poly: Px[] }) {
  const benches = useMemo<InstanceSpec[]>(() => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    return [-1, 1].flatMap((sx) => [-1, 0, 1].map((k) => {
      const [x, z] = w([cx + sx * 25, cy + k * 30]);
      return { p: [x, 0.4, z] as [number, number, number], s: [3, 0.8, 0.9] as [number, number, number], r: [0, Math.PI / 2, 0] as [number, number, number] };
    }));
  }, [poly]);
  return <InstancedSet geometry={G.box()} material={mat('#92400e')} items={benches} />;
}
