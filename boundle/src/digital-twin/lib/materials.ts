import * as THREE from 'three';

/** Shared material/geometry caches so identical surfaces reuse one GPU program and buffer. */
const matCache = new Map<string, THREE.Material>();
const geoCache = new Map<string, THREE.BufferGeometry>();
const texCache = new Map<string, THREE.CanvasTexture>();

export type VoxelTexKind = 'grass' | 'sand' | 'sandstone' | 'leaves' | 'bark';

const VOXEL_PALETTES: Record<VoxelTexKind, string[]> = {
  grass: ['#5ca63a', '#6ab845', '#529932', '#75c24f', '#63ae3f', '#4b8e2e'],
  sand: ['#ebd8a1', '#e2cd92', '#f2e2b0', '#d9c386', '#e8d49c'],
  sandstone: ['#e6d7b8', '#ddcca9', '#efe2c7', '#d4c29d'],
  leaves: ['#3b8c2a', '#4ba336', '#2e7520', '#5db544', '#439730'],
  bark: ['#6e4d2d', '#5d3e22', '#7c5936', '#52361c'],
};

/** Procedural crisp 16x16 Minecraft-style pixel-art block texture (NearestFilter). */
export function makeVoxelTexture(kind: VoxelTexKind, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const key = `${kind}:${repeatX}:${repeatY}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pal = VOXEL_PALETTES[kind];
  let seed = kind.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 1337);
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Bark has vertical grain; sandstone has subtle tile border; others crisp pixel noise
      let idx = Math.floor(rnd() * pal.length);
      if (kind === 'bark') idx = (x * 3 + Math.floor(rnd() * 2)) % pal.length;
      if (kind === 'sandstone' && (x === 0 || y === 0)) idx = pal.length - 1;
      ctx.fillStyle = pal[idx];
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

export function voxelMat(kind: VoxelTexKind, repeatX = 1, repeatY = 1, rough = 0.92, tint = '#ffffff') {
  const key = `voxel:${kind}:${repeatX}:${repeatY}:${rough}:${tint}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: tint,
      map: makeVoxelTexture(kind, repeatX, repeatY),
      roughness: rough,
      metalness: 0.02,
    });
    matCache.set(key, m);
  }
  return m;
}

export function mat(color: string, opts: { emissive?: string; ei?: number; rough?: number; metal?: number; transparent?: boolean; opacity?: number; side?: THREE.Side } = {}) {
  const key = JSON.stringify([color, opts]);
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      emissive: opts.emissive ?? '#000000',
      emissiveIntensity: opts.ei ?? 1,
      roughness: opts.rough ?? 0.75,
      metalness: opts.metal ?? 0.05,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1,
      side: opts.side ?? THREE.FrontSide,
    });
    matCache.set(key, m);
  }
  return m;
}

export function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

export const G = {
  box: () => geo('box', () => new THREE.BoxGeometry(1, 1, 1)),
  cyl: (seg = 16) => geo(`cyl${seg}`, () => new THREE.CylinderGeometry(1, 1, 1, seg)),
  cone: (seg = 12) => geo(`cone${seg}`, () => new THREE.ConeGeometry(1, 1, seg)),
  sphere: (seg = 24) => geo(`sph${seg}`, () => new THREE.SphereGeometry(1, seg, Math.max(8, seg / 2))),
  torus: () => geo('torus', () => new THREE.TorusGeometry(1, 0.04, 8, 64)),
  plane: () => geo('plane', () => new THREE.PlaneGeometry(1, 1)),
};

/** Night factor uniform shared by emissive shader materials (0 = day, 1 = night). */
export const sharedUniforms = {
  uTime: { value: 0 },
  uNight: { value: 0 },
};

export function disposeAllShared() {
  matCache.forEach((m) => m.dispose());
  geoCache.forEach((g) => g.dispose());
  texCache.forEach((t) => t.dispose());
  matCache.clear();
  geoCache.clear();
  texCache.clear();
}

/** Animated LED wall shader. `uEnergy` rises when a performance is live on that stage. */
export function makeLedMaterial(seed: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: sharedUniforms.uTime, uNight: sharedUniforms.uNight, uEnergy: { value: 0.2 }, uSeed: { value: seed } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; uniform float uEnergy; uniform float uSeed;
      varying vec2 vUv;
      vec3 pal(float t){ return 0.5 + 0.5*cos(6.2831*(vec3(0.85,0.55,0.95)*t + vec3(0.0,0.33,0.67))); }
      void main(){
        vec2 uv = vUv;
        float t = uTime*(0.4+uEnergy*1.6) + uSeed;
        vec2 cell = floor(uv*vec2(48.0,18.0));
        vec2 f = fract(uv*vec2(48.0,18.0));
        float led = smoothstep(0.5,0.35,length(f-0.5));
        float wave = sin(uv.x*9.0 + t*2.0) * 0.5 + 0.5;
        float bars = step(uv.y, 0.15 + 0.75*abs(sin(cell.x*0.37 + t*3.0))*uEnergy + 0.1*wave);
        float ring = 0.5+0.5*sin(length(uv-0.5)*28.0 - t*4.0);
        vec3 col = mix(vec3(0.75,0.1,0.85), vec3(0.1,0.85,0.95), wave);
        col = mix(col, pal(uv.x*0.6 + t*0.1), 0.5);
        col *= mix(0.35, 1.0, max(bars, ring*0.6));
        float b = mix(0.9, 2.4, uNight) * (0.35 + uEnergy);
        gl_FragColor = vec4(col * led * b + col*0.08, 1.0);
      }
    `,
    toneMapped: false,
  });
}

export function makeWaterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: sharedUniforms.uTime, uNight: sharedUniforms.uNight },
    vertexShader: /* glsl */ `
      uniform float uTime; varying vec3 vW; varying float vH;
      void main(){
        vec4 wp = modelMatrix * vec4(position,1.0);
        float h = sin(wp.x*0.07 + uTime*1.1)*0.28 + sin(wp.z*0.10 - uTime*1.4)*0.22 + sin((wp.x+wp.z)*0.19 + uTime*2.3)*0.10;
        wp.y += h; vH = h; vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; varying vec3 vW; varying float vH;
      void main(){
        // BSL / Complementary Shaders crystal-clear coastal Minecraft water
        vec3 deep = mix(vec3(0.04, 0.34, 0.62), vec3(0.01, 0.05, 0.14), uNight);
        vec3 shallow = mix(vec3(0.14, 0.78, 0.84), vec3(0.04, 0.16, 0.28), uNight);
        float shore = smoothstep(95.0, 0.0, vW.x - 255.0);
        vec3 c = mix(deep, shallow, shore * 0.85);

        // Crisp block-aligned animated caustics & shimmering water ripples
        vec2 blockUv = floor(vW.xz * 0.65) * 0.65;
        float caustics = sin(blockUv.x * 0.55 + uTime * 1.8) * cos(blockUv.y * 0.55 - uTime * 1.5);
        c += vec3(0.10, 0.24, 0.28) * max(0.0, caustics) * (1.0 - uNight * 0.75) * (0.35 + shore * 0.65);

        // Golden BSL sun-glint specular sparkles
        float glint1 = sin(vW.x * 0.72 + uTime * 2.6) * sin(vW.z * 0.68 - uTime * 2.1);
        float glint2 = sin((vW.x - vW.z) * 0.45 + uTime * 1.9);
        float sparkle = pow(max(0.0, glint1 * 0.7 + glint2 * 0.3), 12.0);
        vec3 sunTint = mix(vec3(1.0, 0.96, 0.82), vec3(0.65, 0.78, 1.0), uNight);
        c += sunTint * sparkle * mix(0.65, 0.22, uNight);

        // Crisp shoreline foam
        float foam = smoothstep(0.48, 0.66, vH + shore * 0.52) * shore;
        c = mix(c, vec3(0.96, 0.98, 1.0), foam * 0.72);

        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}
