import * as THREE from 'three';

/** Shared material/geometry caches so identical surfaces reuse one GPU program and buffer. */
const matCache = new Map<string, THREE.Material>();
const geoCache = new Map<string, THREE.BufferGeometry>();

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
  matCache.clear();
  geoCache.clear();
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
        float h = sin(wp.x*0.06 + uTime*0.9)*0.35 + sin(wp.z*0.09 - uTime*1.3)*0.25 + sin((wp.x+wp.z)*0.17 + uTime*2.1)*0.12;
        wp.y += h; vH = h; vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; varying vec3 vW; varying float vH;
      void main(){
        vec3 deep = mix(vec3(0.05,0.36,0.55), vec3(0.01,0.04,0.10), uNight);
        vec3 shallow = mix(vec3(0.25,0.72,0.82), vec3(0.04,0.12,0.22), uNight);
        float shore = smoothstep(80.0, 0.0, vW.x - 255.0);
        vec3 c = mix(deep, shallow, shore*0.8);
        float sparkle = pow(max(0.0, sin(vW.x*0.8+uTime*3.0)*sin(vW.z*0.7-uTime*2.0)), 18.0);
        c += sparkle * mix(0.35, 0.12, uNight);
        float foam = smoothstep(0.55, 0.7, vH + shore*0.5) * shore;
        c = mix(c, vec3(0.95), foam*0.6);
        c += vec3(0.5,0.1,0.6) * uNight * 0.08 * (0.5+0.5*sin(vW.z*0.05+uTime));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}
