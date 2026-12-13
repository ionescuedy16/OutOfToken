import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';

export interface InstanceSpec {
  p: [number, number, number];
  s?: [number, number, number] | number;
  r?: [number, number, number];
  c?: string;
}

const _o = new THREE.Object3D();
const _c = new THREE.Color();

/** One draw call for many identical meshes (trees, cars, tents, stalls...). */
export function InstancedSet({
  geometry, material, items, castShadow = false, receiveShadow = false,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  items: InstanceSpec[];
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((it, i) => {
      _o.position.set(it.p[0], it.p[1], it.p[2]);
      const s = it.s ?? 1;
      if (typeof s === 'number') _o.scale.setScalar(s);
      else _o.scale.set(s[0], s[1], s[2]);
      const r = it.r ?? [0, 0, 0];
      _o.rotation.set(r[0], r[1], r[2]);
      _o.updateMatrix();
      mesh.setMatrixAt(i, _o.matrix);
      if (it.c) mesh.setColorAt(i, _c.set(it.c));
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);
  if (!items.length) return null;
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, items.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      key={items.length}
    />
  );
}
