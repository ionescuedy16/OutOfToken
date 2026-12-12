import { CameraControls } from '@react-three/drei';
import { type ComponentRef, useEffect, useRef } from 'react';
import { stagePoint } from '../lib/footprints';
import { bbox, w, zoneCentroidW } from '../lib/geo';
import { useStore } from '../state/store';

type CameraControlsRef = ComponentRef<typeof CameraControls>;

export const cameraControlsRef: { current: CameraControlsRef | null } = { current: null };

const ISO = { pos: [-210, 260, 330] as const, target: [10, 0, -20] as const };

export function CameraController() {
  const ref = useRef<CameraControlsRef>(null);
  const req = useStore((s) => s.cameraRequest);
  const layout = useStore((s) => s.layout);

  useEffect(() => {
    cameraControlsRef.current = ref.current;
    const c = ref.current;
    if (!c) return;
    c.setLookAt(...ISO.pos, ...ISO.target, false);
  }, []);

  useEffect(() => {
    const c = ref.current;
    if (!c || !req) return;
    c.minDistance = 4;
    c.maxPolarAngle = Math.PI * 0.47;
    switch (req.kind) {
      case 'iso':
      case 'reset':
        c.setLookAt(...ISO.pos, ...ISO.target, true);
        break;
      case 'top':
        c.setLookAt(10, 560, -19.9, 10, 0, -20, true);
        break;
      case 'ground': {
        const z = layout.zones.find((q) => q.id === (req.zoneId ?? useStore.getState().selected ?? 'arena')) ?? layout.zones[0];
        const [cx, cz] = zoneCentroidW(z.polygon);
        const sp = stagePoint(z);
        const [tx, tz] = sp ? w(sp) : [cx, cz - 30];
        // stand in the crowd, looking toward the stage / zone centre
        const dx = tx - cx, dz = tz - cz;
        const L = Math.hypot(dx, dz) || 1;
        c.maxPolarAngle = Math.PI * 0.53;
        c.minDistance = 0.5;
        c.setLookAt(cx - (dx / L) * 6, 1.7 * 1.6, cz - (dz / L) * 6, tx, 6, tz, true);
        break;
      }
      case 'focus': {
        const z = layout.zones.find((q) => q.id === req.zoneId);
        if (!z) break;
        const [cx, cz] = zoneCentroidW(z.polygon);
        const b = bbox(z.polygon.map((p) => w(p)));
        const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
        const d = Math.max(55, size * 1.5);
        c.setLookAt(cx - d * 0.45, d * 0.75, cz + d * 0.8, cx, 0, cz, true);
        break;
      }
    }
  }, [req, layout.zones]);

  return (
    <CameraControls
      ref={ref}
      makeDefault
      minDistance={4}
      maxDistance={950}
      maxPolarAngle={Math.PI * 0.47}
      smoothTime={0.45}
      draggingSmoothTime={0.12}
      dollyToCursor
    />
  );
}
