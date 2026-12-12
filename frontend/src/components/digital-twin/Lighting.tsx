import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sharedUniforms } from '../../lib/materials';
import { useStore } from '../../state/store';

/** Sunset at Costinești in mid-August is ~20:15 local time (ESTIMATED); dusk blends over ~60 min. */
export function nightFactorAt(clockMin: number) {
  const c = ((clockMin % 1440) + 1440) % 1440;
  const minutes = c < 12 * 60 ? c + 1440 : c; // treat after-midnight as continuation of the evening
  const dusk0 = 20 * 60, dusk1 = 21 * 60 + 10;
  const dawn0 = 24 * 60 + 5 * 60 + 30, dawn1 = 24 * 60 + 6 * 60 + 30;
  if (minutes < dusk0) return 0;
  if (minutes < dusk1) return (minutes - dusk0) / (dusk1 - dusk0);
  if (minutes < dawn0) return 1;
  if (minutes < dawn1) return 1 - (minutes - dawn0) / (dawn1 - dawn0);
  return 0;
}

const DAY_SKY = new THREE.Color('#9fd3f0');
const DUSK_SKY = new THREE.Color('#7a3a6b');
const NIGHT_SKY = new THREE.Color('#070512');

export function Lighting({ shadows, shadowMap }: { shadows: boolean; shadowMap: number }) {
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const amb = useRef<THREE.AmbientLight>(null);
  const scene = useThree((s) => s.scene);
  const bg = useMemo(() => new THREE.Color(), []);
  const fog = useMemo(() => new THREE.Fog('#9fd3f0', 700, 1700), []);
  useEffect(() => {
    scene.background = bg;
    scene.fog = fog;
    return () => { scene.background = null; scene.fog = null; };
  }, [scene, bg, fog]);

  useEffect(() => {
    const l = sun.current;
    if (!l) return;
    l.shadow.mapSize.set(shadowMap, shadowMap);
    l.shadow.map?.dispose();
    (l.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    const cam = l.shadow.camera as THREE.OrthographicCamera;
    cam.left = -320; cam.right = 320; cam.top = 320; cam.bottom = -320; cam.near = 10; cam.far = 1200;
    cam.updateProjectionMatrix();
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.6;
  }, [shadowMap]);

  useFrame((_, dt) => {
    sharedUniforms.uTime.value += dt;
    const st = useStore.getState();
    const sim = st.activeSim();
    const start = sim?.startMinute ?? 17 * 60;
    const target = st.dayMode === 'day' ? 0 : st.dayMode === 'night' ? 1 : nightFactorAt(start + st.time);
    const n = sharedUniforms.uNight.value + (target - sharedUniforms.uNight.value) * Math.min(1, dt * 3);
    sharedUniforms.uNight.value = n;
    const dusk = Math.max(0, 1 - Math.abs(n - 0.45) / 0.45);
    bg.copy(DAY_SKY).lerp(NIGHT_SKY, n).lerp(DUSK_SKY, dusk * 0.5);
    fog.color.copy(bg);
    if (sun.current) {
      sun.current.intensity = 2.6 * (1 - n) + 0.1 * n;
      sun.current.color.set(n > 0.5 ? '#93a5ff' : dusk > 0.3 ? '#ffb38a' : '#fff4e0');
      const elev = 1 - n * 0.6;
      sun.current.position.set(-260, 380 * elev + 60, 180);
    }
    if (hemi.current) hemi.current.intensity = 1.1 * (1 - n) + 0.1 * n;
    if (amb.current) amb.current.intensity = 0.25 * (1 - n) + 0.09 * n;
  });

  return (
    <>
      <hemisphereLight ref={hemi} args={['#dff3ff', '#5a6b3a', 1.1]} />
      <ambientLight ref={amb} intensity={0.25} color="#b4a7ff" />
      <directionalLight ref={sun} position={[-260, 440, 180]} intensity={2.6} castShadow={shadows} />
    </>
  );
}
