import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sharedUniforms } from '../lib/materials';
import { useStore } from '../state/store';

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

const DAY_FOG = new THREE.Color('#d8e9f5');
const DUSK_FOG = new THREE.Color('#c07685');
const NIGHT_FOG = new THREE.Color('#0c1026');

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform vec3 uSunDir;
varying vec3 vWorldDir;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p *= 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, 0.0, 1.0);
  float dusk = clamp(1.0 - abs(uNight - 0.45) / 0.45, 0.0, 1.0);

  // Coastal daytime Rayleigh gradient
  vec3 dayHorizon = vec3(0.95, 0.92, 0.86);
  vec3 dayMid = vec3(0.56, 0.78, 0.94);
  vec3 dayZenith = vec3(0.24, 0.50, 0.78);
  vec3 daySky = mix(dayHorizon, dayMid, smoothstep(0.0, 0.28, h));
  daySky = mix(daySky, dayZenith, smoothstep(0.22, 0.85, h));

  // Warm sunset / golden-hour gradient
  vec3 duskHorizon = vec3(0.96, 0.58, 0.44);
  vec3 duskZenith = vec3(0.24, 0.16, 0.38);
  vec3 duskSky = mix(duskHorizon, duskZenith, smoothstep(0.0, 0.65, h));

  // Deep coastal night sky
  vec3 nightHorizon = vec3(0.07, 0.09, 0.20);
  vec3 nightZenith = vec3(0.02, 0.025, 0.07);
  vec3 nightSky = mix(nightHorizon, nightZenith, smoothstep(0.0, 0.7, h));

  vec3 col = mix(daySky, nightSky, uNight);
  col = mix(col, duskSky, dusk * 0.65);

  // Iconic Minecraft SQUARE glowing Sun + warm BSL Mie atmospheric halo
  vec3 sDir = normalize(uSunDir);
  vec3 sRight = normalize(cross(vec3(0.0, 1.0, 0.0), sDir));
  vec3 sUp = cross(sDir, sRight);
  float sunAmt = max(dot(dir, sDir), 0.0);
  vec2 sunLocal = vec2(dot(dir, sRight), dot(dir, sUp)) / max(0.05, sunAmt);
  float sqDist = max(abs(sunLocal.x), abs(sunLocal.y));
  float sunDisc = (1.0 - smoothstep(0.052, 0.058, sqDist)) * step(0.1, sunAmt);
  float sunGlow = pow(sunAmt, 7.0) * 0.38 + pow(sunAmt, 42.0) * 0.55;
  vec3 sunColor = mix(vec3(1.0, 0.95, 0.78), vec3(1.0, 0.58, 0.28), dusk);
  col += sunColor * (sunGlow + sunDisc * 1.9) * (1.0 - uNight * 0.92);

  // Subtle square Minecraft moon & pixel stars at night
  if (uNight > 0.25 && dir.y > 0.02) {
    vec2 starCell = floor(dir.xz / (dir.y + 0.15) * 45.0);
    float star = step(0.992, hash(starCell)) * uNight;
    col += vec3(0.85, 0.92, 1.0) * star * 0.9;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export function Lighting({ shadows, shadowMap }: { shadows: boolean; shadowMap: number }) {
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const amb = useRef<THREE.AmbientLight>(null);
  const scene = useThree((s) => s.scene);
  const bg = useMemo(() => new THREE.Color('#d8e9f5'), []);
  const fog = useMemo(() => new THREE.Fog('#d8e9f5', 620, 1850), []);

  const skyMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uNight: { value: 0 },
          uSunDir: { value: new THREE.Vector3(-0.45, 0.78, 0.32).normalize() },
        },
      }),
    []
  );

  useEffect(() => {
    scene.background = bg;
    scene.fog = fog;
    return () => {
      scene.background = null;
      scene.fog = null;
      skyMat.dispose();
    };
  }, [scene, bg, fog, skyMat]);

  useEffect(() => {
    const l = sun.current;
    if (!l) return;
    l.shadow.mapSize.set(shadowMap, shadowMap);
    l.shadow.map?.dispose();
    (l.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    const cam = l.shadow.camera as THREE.OrthographicCamera;
    cam.left = -340; cam.right = 340; cam.top = 340; cam.bottom = -340; cam.near = 10; cam.far = 1300;
    cam.updateProjectionMatrix();
    l.shadow.bias = -0.0005;
    l.shadow.normalBias = 0.5;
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
    bg.copy(DAY_FOG).lerp(NIGHT_FOG, n).lerp(DUSK_FOG, dusk * 0.55);
    fog.color.copy(bg);

    const elev = 1 - n * 0.62;
    const sunX = -260, sunY = 390 * elev + 55, sunZ = 190;
    skyMat.uniforms.uTime.value = sharedUniforms.uTime.value;
    skyMat.uniforms.uNight.value = n;
    skyMat.uniforms.uSunDir.value.set(sunX, sunY, sunZ).normalize();

    if (sun.current) {
      sun.current.intensity = 2.75 * (1 - n) + 0.22 * n;
      sun.current.color.set(n > 0.55 ? '#8ca8ff' : dusk > 0.28 ? '#ffae7a' : '#fff5e4');
      sun.current.position.set(sunX, sunY, sunZ);
    }
    if (hemi.current) hemi.current.intensity = 1.25 * (1 - n) + 0.22 * n;
    if (amb.current) amb.current.intensity = 0.28 * (1 - n) + 0.12 * n;
  });

  return (
    <>
      <mesh material={skyMat} renderOrder={-100} frustumCulled={false}>
        <sphereGeometry args={[2200, 32, 20]} />
      </mesh>
      <hemisphereLight ref={hemi} args={['#d8f0ff', '#8f7d60', 1.25]} />
      <ambientLight ref={amb} intensity={0.28} color="#f5efe4" />
      <directionalLight ref={sun} position={[-260, 445, 190]} intensity={2.75} castShadow={shadows} />
    </>
  );
}
