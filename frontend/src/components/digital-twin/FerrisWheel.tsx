import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { w } from '../../lib/geo';
import { G, mat, sharedUniforms } from '../../lib/materials';
import type { Px } from '../../lib/types';
import { useStore } from '../../state/store';

/**
 * NIBIRU Ferris wheel. Height 40 m is VERIFIED (nibiru.net/en/promenade); spoke and gondola
 * counts are ESTIMATED for visual reconstruction.
 */
export function FerrisWheel({ center, axisTo, height = 40, detail }: { center: Px; axisTo: Px; height?: number; detail: number }) {
  const [x, z] = w(center);
  const [ax, az] = w(axisTo);
  const yaw = Math.atan2(ax - x, az - z); // wheel plane is perpendicular to the axis direction
  const R = height / 2 - 2;
  const hub = R + 2.5;
  const gondolas = detail >= 2 ? 24 : 16;
  const spokes = detail >= 2 ? 24 : 12;
  const wheel = useRef<THREE.Group>(null);
  const gondolaRefs = useRef<THREE.Group[]>([]);
  const rimMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f5f5f5', emissive: '#e879f9', emissiveIntensity: 0.2, metalness: 0.6, roughness: 0.35 }), []);
  const rimGeo = useMemo(() => new THREE.TorusGeometry(R, 0.35, 8, 96), [R]);
  const innerGeo = useMemo(() => new THREE.TorusGeometry(R * 0.93, 0.18, 6, 96), [R]);
  const colors = ['#f472b6', '#a855f7', '#22d3ee', '#facc15', '#fb7185', '#c084fc'];
  useEffect(() => () => { rimMat.dispose(); rimGeo.dispose(); innerGeo.dispose(); }, [rimMat, rimGeo, innerGeo]);

  useFrame((_, dt) => {
    const playing = useStore.getState().playing;
    const speed = playing ? 0.05 : 0.02;
    if (wheel.current) wheel.current.rotation.z += dt * speed;
    const rot = wheel.current?.rotation.z ?? 0;
    gondolaRefs.current.forEach((g) => { if (g) g.rotation.z = -rot; });
    const night = sharedUniforms.uNight.value;
    rimMat.emissiveIntensity = 0.15 + night * (1.6 + 0.6 * Math.sin(sharedUniforms.uTime.value * 2));
  });

  return (
    <group position={[x, 0, z]} rotation-y={yaw}>
      {/* A-frame legs */}
      {[-1, 1].map((side) => (
        <group key={side} position={[0, 0, side * 3.2]}>
          {[-1, 1].map((lean) => (
            <mesh key={lean} position={[lean * (hub * 0.28), hub / 2, 0]} rotation-z={-lean * 0.52} scale={[0.7, hub * 1.16, 0.7]} geometry={G.box()} material={mat('#e5e7eb', { metal: 0.6, rough: 0.35 })} castShadow />
          ))}
        </group>
      ))}
      <mesh position-y={hub} rotation-x={Math.PI / 2} scale={[1.2, 7.4, 1.2]} geometry={G.cyl(12)} material={mat('#9ca3af', { metal: 0.8, rough: 0.3 })} />
      <mesh position-y={0.4} scale={[24, 0.8, 12]} geometry={G.box()} material={mat('#be185d')} receiveShadow castShadow />
      <mesh position={[0, 2, 7]} scale={[8, 4, 3]} geometry={G.box()} material={mat('#f9a8d4')} castShadow />
      <group ref={wheel} position-y={hub}>
        {[-1.6, 1.6].map((o) => (
          <group key={o} position-z={o}>
            <mesh geometry={rimGeo} material={rimMat} />
            <mesh geometry={innerGeo} material={mat('#d4d4d8', { metal: 0.6 })} />
          </group>
        ))}
        {Array.from({ length: spokes }, (_, i) => {
          const a = (i / spokes) * Math.PI * 2;
          return <mesh key={i} rotation-z={a} scale={[0.18, R * 2, 0.18]} geometry={G.box()} material={mat('#e5e7eb', { metal: 0.6, rough: 0.4 })} />;
        })}
        {Array.from({ length: gondolas }, (_, i) => {
          const a = (i / gondolas) * Math.PI * 2;
          return (
            <group key={i} position={[Math.cos(a) * R, Math.sin(a) * R, 0]}>
              <group ref={(el) => { if (el) gondolaRefs.current[i] = el; }}>
                <mesh position-y={-1.6} scale={[1.6, 1.8, 1.9]} geometry={G.sphere(10)} material={mat(colors[i % colors.length], { emissive: colors[i % colors.length], ei: 0.25, rough: 0.4 })} castShadow={detail >= 3} />
                <mesh position-y={-0.4} scale={[0.08, 1.1, 0.08]} geometry={G.box()} material={mat('#9ca3af')} />
              </group>
            </group>
          );
        })}
      </group>
    </group>
  );
}
