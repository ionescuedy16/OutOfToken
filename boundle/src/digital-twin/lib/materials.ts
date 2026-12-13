import * as THREE from 'three';

/** Shared material/geometry caches so identical surfaces reuse one GPU program and buffer. */
const matCache = new Map<string, THREE.Material>();
const geoCache = new Map<string, THREE.BufferGeometry>();
const texCache = new Map<string, THREE.CanvasTexture>();

export type GroundTexKind = 'grass' | 'sand' | 'plaza';

/** Smooth high-res procedural organic texture (bilinear + mipmaps) for realistic terrain & paving. */
function makeGroundTexture(kind: GroundTexKind, repeatX: number, repeatY: number): THREE.CanvasTexture {
  const key = `gnd:${kind}:${repeatX}:${repeatY}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Tileable multi-frequency organic noise (smooth, realistic, zero pixelation)
  const base =
    kind === 'grass'
      ? [64, 114, 48]
      : kind === 'sand'
        ? [226, 206, 162]
        : [218, 210, 194];
  const varAmp = kind === 'grass' ? 18 : kind === 'sand' ? 14 : 10;

  let seed = kind === 'grass' ? 101 : kind === 'sand' ? 202 : 303;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gridN = 32;
  const g = new Float32Array(gridN * gridN);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const sample = (u: number, v: number, freq: number) => {
    const x = ((u * freq) % gridN + gridN) % gridN;
    const y = ((v * freq) % gridN + gridN) % gridN;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = (x0 + 1) % gridN, y1 = (y0 + 1) % gridN;
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = g[y0 * gridN + x0] * (1 - sx) + g[y0 * gridN + x1] * sx;
    const b = g[y1 * gridN + x0] * (1 - sx) + g[y1 * gridN + x1] * sx;
    return a * (1 - sy) + b * sy;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const n1 = sample(u, v, 4);
      const n2 = sample(u, v, 10);
      const n3 = sample(u, v, 24);
      let f = (n1 * 0.52 + n2 * 0.32 + n3 * 0.16) - 0.5;
      if (kind === 'sand') {
        // Subtle wind-swept beach sand ripples
        f += Math.sin((u * 12 + n1 * 1.4) * Math.PI * 2) * 0.08;
      } else if (kind === 'plaza') {
        // Subtle architectural stone tile seams
        const gx = x % 64 === 0 || y % 64 === 0 ? -0.25 : 0;
        f += gx;
      }
      const grain = (rnd() - 0.5) * 0.14;
      const delta = (f + grain) * varAmp * 2;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(base[0] + delta * (kind === 'grass' ? 0.85 : 1))));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(base[1] + delta)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(base[2] + delta * (kind === 'grass' ? 0.7 : 0.92))));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

export function groundMat(kind: GroundTexKind, repeatX: number, repeatY: number, tint = '#ffffff', rough = 0.92) {
  const key = `gmat:${kind}:${repeatX}:${repeatY}:${tint}:${rough}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    const tex = makeGroundTexture(kind, repeatX, repeatY);
    m = new THREE.MeshStandardMaterial({
      color: tint,
      map: tex,
      bumpMap: tex,
      bumpScale: kind === 'plaza' ? 0.06 : 0.1,
      roughness: kind === 'grass' ? 1.0 : rough,
      metalness: 0.0,
      envMapIntensity: kind === 'grass' ? 0.12 : 0.25,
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
      uniform float uTime; varying vec3 vW; varying float vH; varying vec3 vN;
      void main(){
        vec4 wp = modelMatrix * vec4(position,1.0);
        float w1 = sin(wp.x*0.055 + uTime*0.95)*0.30;
        float w2 = sin(wp.z*0.085 - uTime*1.25)*0.22;
        float w3 = sin((wp.x*0.7+wp.z*0.7)*0.16 + uTime*1.9)*0.10;
        float h = w1 + w2 + w3;
        float dhdx = cos(wp.x*0.055 + uTime*0.95)*0.055*0.30 + cos((wp.x*0.7+wp.z*0.7)*0.16 + uTime*1.9)*0.112*0.10;
        float dhdz = cos(wp.z*0.085 - uTime*1.25)*0.085*0.22 + cos((wp.x*0.7+wp.z*0.7)*0.16 + uTime*1.9)*0.112*0.10;
        vN = normalize(vec3(-dhdx * 2.4, 1.0, -dhdz * 2.4));
        wp.y += h; vH = h; vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; varying vec3 vW; varying float vH; varying vec3 vN;
      void main(){
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = normalize(vec3(-0.48, 0.72, 0.36));
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

        vec3 deep = mix(vec3(0.04, 0.28, 0.48), vec3(0.01, 0.04, 0.11), uNight);
        vec3 shallow = mix(vec3(0.16, 0.64, 0.72), vec3(0.03, 0.12, 0.22), uNight);
        vec3 skyRefl = mix(vec3(0.68, 0.85, 0.96), vec3(0.07, 0.10, 0.22), uNight);

        float shore = smoothstep(95.0, 0.0, vW.x - 255.0);
        vec3 c = mix(deep, shallow, shore * 0.82);
        c = mix(c, skyRefl, fresnel * 0.52);

        // Realistic sun specular glint on wave facets
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 96.0);
        float micro = pow(max(0.0, sin(vW.x*0.75+uTime*2.4)*sin(vW.z*0.65-uTime*1.9)), 14.0);
        vec3 sunCol = mix(vec3(1.0, 0.96, 0.86), vec3(0.65, 0.78, 1.0), uNight);
        c += sunCol * (spec * 0.85 + micro * 0.28) * mix(1.0, 0.28, uNight);

        // Soft rolling shoreline surf foam
        float waveBand = sin((vW.x - 255.0) * 0.22 - uTime * 1.8) * 0.5 + 0.5;
        float foam = smoothstep(0.50, 0.72, vH + shore * 0.55 + waveBand * shore * 0.22) * shore;
        c = mix(c, vec3(0.95, 0.97, 0.98), foam * 0.68);
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}
