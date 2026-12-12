import * as THREE from "three";
import {
  MAP_WORLD_D,
  MAP_WORLD_W,
  NIBIRU_EDGES,
  NIBIRU_NODES,
  NODE_BY_ID,
  uvToWorld,
} from "./nibiruRoadGraph";

// 3-band dark-friendly toon gradient for crisp low-poly architectural shading
export function createToonGradient(): THREE.DataTexture {
  const colors = new Uint8Array([
    126, 128, 152, 255,
    202, 205, 224, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(colors, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Dark forest-emerald festival grass shader (#0d2c1c - #1a4c30)
function createDarkGrassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDark: { value: new THREE.Color("#0d2c1c") },
      uMid: { value: new THREE.Color("#133a25") },
      uLight: { value: new THREE.Color("#1a4c30") },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uDark;
      uniform vec3 uMid;
      uniform vec3 uLight;
      varying vec3 vWorldPos;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      void main() {
        float patch1 = sin(vWorldPos.x * 0.48) * cos(vWorldPos.z * 0.44);
        float patch2 = sin((vWorldPos.x - vWorldPos.z) * 0.9) * 0.45;
        float grain = (hash(floor(vWorldPos.xz * 9.0)) - 0.5) * 0.16;
        float n = patch1 * 0.5 + patch2 * 0.35 + grain;
        vec3 col = mix(uMid, uLight, smoothstep(0.05, 0.55, n));
        col = mix(col, uDark, smoothstep(-0.1, -0.65, n));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Procedural cool slate cobblestone/paver shader (#414962) matching Nibiru 3D avenues & plazas
function createCobbleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color("#434c66") },
      uGrout: { value: new THREE.Color("#32384e") },
      uHi: { value: new THREE.Color("#566080") },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uBase;
      uniform vec3 uGrout;
      uniform vec3 uHi;
      varying vec3 vWorldPos;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453);
      }
      void main() {
        vec2 cell = vWorldPos.xz * 5.4;
        float row = floor(cell.y);
        cell.x += mod(row, 2.0) * 0.5;
        vec2 f = fract(cell);
        vec2 id = floor(cell);
        float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
        float grout = smoothstep(0.06, 0.14, edge);
        float shade = hash(id);
        vec3 stone = mix(uBase, uHi, shade * 0.45);
        vec3 col = mix(uGrout, stone, grout);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Deep cobalt-midnight Black Sea shader
function createDarkSeaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color("#031568") },
      uMid: { value: new THREE.Color("#062499") },
      uGlow: { value: new THREE.Color("#2b66d4") },
      uFoam: { value: new THREE.Color("#9cc2ff") },
    },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying float vWave;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float w = sin(pos.x * 0.7 + uTime * 1.3) * 0.04 + cos(pos.y * 0.6 - uTime * 1.0) * 0.03;
        pos.z += w;
        vWave = w;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uMid;
      uniform vec3 uGlow;
      uniform vec3 uFoam;
      varying vec2 vUv;
      varying float vWave;
      void main() {
        float shore = smoothstep(0.0, 0.2, vUv.x);
        vec3 col = mix(uMid, uDeep, shore);
        float ripple = sin(vUv.x * 38.0 - uTime * 1.8 + sin(vUv.y * 16.0) * 1.1);
        float foam = step(0.88, ripple) * (1.0 - shore) * 0.4;
        float edgeFoam = smoothstep(0.03, 0.0, vUv.x + sin(vUv.y * 22.0 + uTime * 1.4) * 0.005);
        float glint = pow(max(0.0, sin(vUv.x * 24.0 + vUv.y * 18.0 + uTime * 1.1) * cos(vUv.y * 20.0 - uTime * 0.9)), 8.0);
        col = mix(col, uGlow, glint * 0.3);
        col = mix(col, uFoam, clamp(foam + edgeFoam * 0.65, 0.0, 0.7));
        col += vWave * 0.25;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Giant glowing pink Planet Nibiru shader
function createPlanetNibiruMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBase: { value: new THREE.Color("#e84797") },
      uBright: { value: new THREE.Color("#ff85c1") },
      uDark: { value: new THREE.Color("#a8226b") },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uBase;
      uniform vec3 uBright;
      uniform vec3 uDark;
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        vec3 n = normalize(vPos);
        float c1 = sin(n.x * 5.0 + uTime * 0.05) * cos(n.y * 4.5) * sin(n.z * 4.0);
        float c2 = sin(n.x * 11.0 - n.y * 8.0) * 0.5;
        vec3 col = mix(uBase, uBright, smoothstep(0.18, 0.52, c1));
        col = mix(col, uDark, smoothstep(-0.12, -0.48, c1 + c2 * 0.4));
        float fresnel = pow(1.0 - max(dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0), 2.2);
        col = mix(col, vec3(1.0, 0.72, 0.88), fresnel * 0.55);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Animated LED stage screen shader
export function createStageScreenMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uActive: { value: 1.0 },
      uOverload: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uActive;
      uniform float uOverload;
      varying vec2 vUv;
      void main() {
        if (uActive < 0.5) {
          gl_FragColor = vec4(0.06, 0.07, 0.13, 1.0);
          return;
        }
        float bars = 0.5 + 0.5 * sin(vUv.x * 26.0 + uTime * 4.8);
        float wave = 0.5 + 0.5 * sin(uTime * 3.0 + vUv.y * 9.0);
        vec3 c1 = mix(vec3(0.92, 0.27, 0.59), vec3(0.98, 0.2, 0.2), uOverload);
        vec3 c2 = mix(vec3(0.22, 0.82, 0.96), vec3(1.0, 0.62, 0.15), uOverload);
        vec3 col = mix(c1, c2, vUv.y * 0.65 + wave * 0.35);
        float eq = step(vUv.y, 0.25 + bars * 0.58);
        col *= (0.55 + 0.65 * eq);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function makeBasketballTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 320;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#11131a";
  ctx.fillRect(0, 0, 512, 320);
  ctx.strokeStyle = "#eab308";
  ctx.lineWidth = 6;
  ctx.strokeRect(20, 20, 472, 280);
  ctx.beginPath();
  ctx.moveTo(256, 20);
  ctx.lineTo(256, 300);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 160, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeRect(20, 108, 92, 104);
  ctx.strokeRect(400, 108, 92, 104);
  ctx.beginPath();
  ctx.arc(46, 160, 112, -Math.PI * 0.44, Math.PI * 0.44);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(466, 160, 112, Math.PI * 0.56, Math.PI * 1.44);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePadelTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#1490d8";
  ctx.fillRect(0, 0, 256, 512);
  ctx.strokeStyle = "#f1f5f9";
  ctx.lineWidth = 6;
  ctx.strokeRect(18, 18, 220, 476);
  ctx.beginPath();
  ctx.moveTo(18, 256);
  ctx.lineTo(238, 256);
  ctx.moveTo(18, 128);
  ctx.lineTo(238, 128);
  ctx.moveTo(18, 384);
  ctx.lineTo(238, 384);
  ctx.moveTo(128, 128);
  ctx.lineTo(128, 384);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStripedTexture(c1: string, c2: string, stripes = 12): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const w = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? c1 : c2;
    ctx.fillRect(i * w, 0, w + 1, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRadialHaloTexture(inner: string, outer: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.5, outer);
  grad.addColorStop(1, "rgba(232,71,151,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export interface NibiruWorldHandles {
  arenaScreenMat: THREE.ShaderMaterial;
  centralScreenMat: THREE.ShaderMaterial;
  update: (elapsed: number) => void;
  dispose: () => void;
}

export function buildNibiruWorld(scene: THREE.Scene, toonGrad: THREE.DataTexture): NibiruWorldHandles {
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const toon = (color: number, extra: Partial<THREE.MeshToonMaterialParameters> = {}) =>
    track(new THREE.MeshToonMaterial({ color, gradientMap: toonGrad, ...extra }));

  const tmpObj = new THREE.Object3D();
  const tmpCol = new THREE.Color();

  // --- 1. COSMIC NIGHT SKYBOX + GIANT PINK PLANET NIBIRU ---
  const starCount = 460;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI * 0.44;
    const r = 50 + Math.random() * 16;
    starPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    starPos[i * 3 + 1] = Math.sin(phi) * r + 3.5;
    starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
  }
  const starGeo = track(new THREE.BufferGeometry());
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  scene.add(
    new THREE.Points(
      starGeo,
      track(new THREE.PointsMaterial({ color: 0xe6e8ff, size: 0.25, transparent: true, opacity: 0.88 }))
    )
  );

  const planetMat = track(createPlanetNibiruMaterial());
  const nibiruPlanet = new THREE.Mesh(track(new THREE.SphereGeometry(5.2, 32, 24)), planetMat);
  nibiruPlanet.position.set(14, 14.5, -28);
  scene.add(nibiruPlanet);

  const haloTex = track(makeRadialHaloTexture("rgba(232,71,151,0.52)", "rgba(232,71,151,0.16)"));
  const planetHalo = new THREE.Sprite(
    track(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  );
  planetHalo.position.copy(nibiruPlanet.position);
  planetHalo.scale.set(21, 21, 1);
  scene.add(planetHalo);

  // --- 2. OUTER INDIGO VOID + PURPLE GRID + PLUM-VIOLET COSTINEȘTI + MAREA NEAGRĂ ---
  const voidPlane = new THREE.Mesh(
    track(new THREE.PlaneGeometry(160, 160)),
    track(new THREE.MeshBasicMaterial({ color: 0x08051a }))
  );
  voidPlane.rotation.x = -Math.PI / 2;
  voidPlane.position.y = -0.24;
  scene.add(voidPlane);

  const grid = new THREE.GridHelper(120, 60, 0x3b1c7a, 0x200e47);
  grid.position.y = -0.21;
  scene.add(grid);

  const townMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(34, 34)), toon(0x270e58));
  townMesh.rotation.x = -Math.PI / 2;
  townMesh.position.set(2.5, -0.1, 2.5);
  scene.add(townMesh);

  // Marea Neagră (East Coast, right of Str. Emil Costinescu)
  const seaMat = track(createDarkSeaMaterial());
  const sea = new THREE.Mesh(track(new THREE.PlaneGeometry(36, 96, 36, 36)), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(13.2 + 18, -0.06, 0);
  scene.add(sea);

  // Sandy coastal beach strip
  const beach = new THREE.Mesh(track(new THREE.BoxGeometry(1.7, 0.07, 36)), toon(0xc9b792));
  beach.position.set(12.6, -0.02, 0);
  scene.add(beach);

  // 3D Epava Evangelia shipwreck in Marea Neagră (southeast coast, exact match to 2D map!)
  const wreckGroup = new THREE.Group();
  wreckGroup.position.set(14.6, 0.08, 6.2);
  wreckGroup.rotation.y = -0.35;
  const wreckMat = toon(0x3a2e54);
  const hullA = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.48, 0.48)), wreckMat);
  hullA.position.set(-0.45, 0.16, 0);
  hullA.rotation.z = 0.08;
  const hullB = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.42, 0.46)), wreckMat);
  hullB.position.set(0.7, 0.14, 0.05);
  hullB.rotation.z = -0.1;
  const bridge = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.4, 0.34)), toon(0x28203d));
  bridge.position.set(-0.3, 0.52, 0);
  wreckGroup.add(hullA, hullB, bridge);
  scene.add(wreckGroup);

  // External Costinești streets & cobalt-blue buildings
  const extRoadMat = toon(0x6c5ba6);
  const strEmil = new THREE.Mesh(track(new THREE.BoxGeometry(0.6, 0.03, 22)), extRoadMat);
  strEmil.position.set(11.3, -0.03, 0.5);
  const southStr = new THREE.Mesh(track(new THREE.BoxGeometry(26, 0.03, 0.6)), extRoadMat);
  southStr.position.set(0, -0.03, 9.2);
  scene.add(strEmil, southStr);

  // West Railway (running N-S along the left edge of the 2D map!)
  for (const [rx, w, col] of [[-12.5, 0.75, 0x24293a], [-12.66, 0.05, 0x8892b0], [-12.34, 0.05, 0x8892b0]] as const) {
    const m = new THREE.Mesh(track(new THREE.BoxGeometry(w, 0.05, 28)), toon(col));
    m.position.set(rx, -0.01, 0);
    scene.add(m);
  }

  // North Camping strip (above the top festival boundary)
  const campPad = new THREE.Mesh(track(new THREE.BoxGeometry(18, 0.04, 1.9)), toon(0x16103b));
  campPad.position.set(-0.5, -0.03, -8.8);
  scene.add(campPad);
  for (const cz of [-9.25, -8.35]) {
    const lane = new THREE.Mesh(track(new THREE.BoxGeometry(17.6, 0.045, 0.12)), toon(0x64748b));
    lane.position.set(-0.5, -0.01, cz);
    scene.add(lane);
  }

  // Cobalt-blue Costinești town buildings outside south/east perimeter
  const townBldgCoords: [number, number, number, number, number][] = [
    [-8.5, 10.6, 1.5, 0.75, 1.0], [-4.5, 10.8, 1.4, 0.85, 1.1], [-0.5, 10.6, 1.6, 0.7, 1.0],
    [3.8, 10.9, 1.5, 0.9, 1.0], [8.2, 10.7, 1.4, 0.8, 1.1],
    [11.2, -5.5, 1.0, 0.8, 1.3], [11.2, -1.5, 1.1, 0.9, 1.2], [11.1, 3.2, 1.0, 0.75, 1.3],
  ];
  const townBldgs = new THREE.InstancedMesh(track(new THREE.BoxGeometry(1, 1, 1)), toon(0x2b4fa3), townBldgCoords.length);
  townBldgCoords.forEach(([x, z, w, h, d], i) => {
    tmpObj.position.set(x, h / 2 - 0.06, z);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(w, h, d);
    tmpObj.updateMatrix();
    townBldgs.setMatrixAt(i, tmpObj.matrix);
  });
  scene.add(townBldgs);

  // --- 3. FESTIVAL GROUNDS (EXACT 2D MAP PROPORTIONS 24 × 16) ---
  const grassMat = track(createDarkGrassMaterial());
  const grounds = new THREE.Mesh(track(new THREE.PlaneGeometry(MAP_WORLD_W - 0.6, MAP_WORLD_D - 0.4)), grassMat);
  grounds.rotation.x = -Math.PI / 2;
  grounds.position.set(-0.2, 0.01, 0.2);
  scene.add(grounds);

  // --- 4. EXACT 2D WALKING PATHS GENERATED 1:1 FROM NIBIRU_EDGES & NIBIRU_NODES! ---
  const cobbleMat = track(createCobbleMaterial());
  const lampPositions: [number, number][] = [];

  for (const edge of NIBIRU_EDGES) {
    const na = NODE_BY_ID.get(edge.a)!;
    const nb = NODE_BY_ID.get(edge.b)!;
    const dx = nb.wx - na.wx;
    const dz = nb.wz - na.wz;
    const len = edge.length;
    if (len < 0.02) continue;

    // Paved cobblestone roadway
    const road = new THREE.Mesh(track(new THREE.BoxGeometry(len, 0.036, edge.width)), cobbleMat);
    road.position.set((na.wx + nb.wx) / 2, 0.026, (na.wz + nb.wz) / 2);
    road.rotation.y = -Math.atan2(dz, dx);
    scene.add(road);

    // Subtle crisp border curb lines on both sides so every 2D walkway stands out cleanly
    const nx = -dz / len;
    const nz = dx / len;
    if (len > 1.35) {
      const mx = (na.wx + nb.wx) / 2 + nx * (edge.width * 0.56);
      const mz = (na.wz + nb.wz) / 2 + nz * (edge.width * 0.56);
      lampPositions.push([mx, mz]);
    }
  }

  // Smooth circular junction caps & exact Roundabouts (R1, R2, R3) so curves have zero seams!
  for (const node of NIBIRU_NODES) {
    if (node.roundabout) {
      const out = new THREE.Mesh(
        track(new THREE.CylinderGeometry(node.roundabout.outerR, node.roundabout.outerR, 0.04, 28)),
        cobbleMat
      );
      out.position.set(node.wx, 0.028, node.wz);
      const inn = new THREE.Mesh(
        track(new THREE.CylinderGeometry(node.roundabout.innerR, node.roundabout.innerR, 0.055, 22)),
        grassMat
      );
      inn.position.set(node.wx, 0.035, node.wz);
      scene.add(out, inn);
    } else {
      const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.42, 0.036, 16)), cobbleMat);
      cap.position.set(node.wx, 0.026, node.wz);
      scene.add(cap);
    }
  }

  // --- 5. EXACT 2D PLAZAS & HERO LANDMARKS PLACED AT EXACT (u, v) COORDINATES ---
  const blackMat = toon(0x0d0e16);
  const silverMat = toon(0x94a3b8);
  const whiteMat = toon(0xe2e8f0);
  const goldMat = track(new THREE.MeshBasicMaterial({ color: 0xd4a429 }));
  const magentaMat = track(new THREE.MeshBasicMaterial({ color: 0xec4899 }));
  const boardwalkMat = toon(0x3e2b20);

  // [A] NIBIRU ARENA GRAND PLAZA (u=0.525, v=0.84) + STAGE (u=0.525, v=0.935)
  const [ax, az] = uvToWorld(0.525, 0.845);
  const arenaPlaza = new THREE.Mesh(track(new THREE.BoxGeometry(4.9, 0.044, 3.6)), cobbleMat);
  arenaPlaza.position.set(ax, 0.028, az);
  scene.add(arenaPlaza);

  // Twin circular green palm/lawn islands inside Arena Plaza
  for (const du of [-0.048, 0.048]) {
    const [lx, lz] = uvToWorld(0.525 + du, 0.785);
    const lawn = new THREE.Mesh(track(new THREE.CylinderGeometry(0.56, 0.56, 0.055, 24)), grassMat);
    lawn.position.set(lx, 0.034, lz);
    scene.add(lawn);
  }

  // Monumental Nibiru Arena Stage (A) along bottom edge facing North
  const [stAx, stAz] = uvToWorld(0.525, 0.942);
  const arenaGroup = new THREE.Group();
  arenaGroup.position.set(stAx, 0, stAz);
  const arenaDeck = new THREE.Mesh(track(new THREE.BoxGeometry(4.2, 0.3, 1.05)), blackMat);
  arenaDeck.position.y = 0.17;
  const arenaGold = new THREE.Mesh(track(new THREE.BoxGeometry(4.25, 0.07, 1.08)), goldMat);
  arenaGold.position.y = 0.33;
  arenaGroup.add(arenaDeck, arenaGold);
  for (const sx of [-1.45, 1.45]) {
    const w = new THREE.Mesh(track(new THREE.BoxGeometry(1.0, 0.56, 0.78)), blackMat);
    w.position.set(sx, 0.58, 0.05);
    const g = new THREE.Mesh(track(new THREE.BoxGeometry(1.04, 0.06, 0.81)), goldMat);
    g.position.set(sx, 0.87, 0.05);
    arenaGroup.add(w, g);
  }
  const portalOuter = new THREE.Mesh(track(new THREE.TorusGeometry(0.76, 0.11, 12, 32)), blackMat);
  portalOuter.position.set(0, 1.0, -0.05);
  const portalSilver = new THREE.Mesh(track(new THREE.TorusGeometry(0.66, 0.04, 10, 32)), silverMat);
  portalSilver.position.set(0, 1.0, -0.13);
  const arenaScreenMat = track(createStageScreenMaterial());
  const arenaScreen = new THREE.Mesh(track(new THREE.CircleGeometry(0.6, 28)), arenaScreenMat);
  arenaScreen.position.set(0, 1.0, -0.12);
  arenaScreen.rotation.y = Math.PI;
  arenaGroup.add(portalOuter, portalSilver, arenaScreen);
  scene.add(arenaGroup);

  // UVIP & VIP flanking buildings on left & right of Arena Plaza
  for (const [vu, vv] of [[0.435, 0.845], [0.612, 0.845]]) {
    const [vx, vz] = uvToWorld(vu, vv);
    const vip = new THREE.Mesh(track(new THREE.BoxGeometry(0.85, 0.42, 1.35)), blackMat);
    vip.position.set(vx, 0.23, vz);
    const trim = new THREE.Mesh(track(new THREE.BoxGeometry(0.88, 0.06, 1.38)), magentaMat);
    trim.position.set(vx, 0.45, vz);
    scene.add(vip, trim);
  }

  // [B] NIBIRU CENTRAL STAGE (u=0.835, v=0.225, facing SW) + ZIPLINE + [E] LIDL (u=0.905, v=0.355)
  const [stBx, stBz] = uvToWorld(0.838, 0.225);
  const centralGroup = new THREE.Group();
  centralGroup.position.set(stBx, 0, stBz);
  centralGroup.rotation.y = -0.58;
  const csDeck = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 0.26, 1.2)), blackMat);
  csDeck.position.y = 0.15;
  const csBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.2, 0.9, 0.95)), blackMat);
  csBody.position.set(0, 0.68, -0.08);
  for (const sx of [-1.12, 1.12]) {
    const tw = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 1.18, 0.6)), silverMat);
    tw.position.set(sx, 0.74, 0.04);
    const col = new THREE.Mesh(track(new THREE.BoxGeometry(0.07, 1.0, 0.08)), magentaMat);
    col.position.set(sx * 0.84, 0.68, 0.36);
    centralGroup.add(tw, col);
  }
  const csArch = new THREE.Mesh(track(new THREE.TorusGeometry(0.84, 0.08, 8, 24, Math.PI)), silverMat);
  csArch.position.set(0, 0.58, 0.38);
  const csEmblem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.22, 0.22, 0.09, 16)), toon(0x7c3aed));
  csEmblem.rotation.x = Math.PI / 2;
  csEmblem.position.set(0, 1.4, 0.4);
  const centralScreenMat = track(createStageScreenMaterial());
  const csScreen = new THREE.Mesh(track(new THREE.PlaneGeometry(1.48, 0.64)), centralScreenMat);
  csScreen.position.set(0, 0.68, 0.37);
  centralGroup.add(csDeck, csBody, csArch, csEmblem, csScreen);
  scene.add(centralGroup);

  // Diagonal Zipline Towers matching exact 2D line from (0.73, 0.195) to (0.878, 0.455)
  const [z1x, z1z] = uvToWorld(0.73, 0.195);
  const [z2x, z2z] = uvToWorld(0.878, 0.455);
  for (const [px, pz] of [[z1x, z1z], [z2x, z2z]]) {
    const tw = new THREE.Mesh(track(new THREE.BoxGeometry(0.26, 1.65, 0.26)), blackMat);
    tw.position.set(px, 0.84, pz);
    const cap = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.08, 0.4)), goldMat);
    cap.position.set(px, 1.68, pz);
    scene.add(tw, cap);
  }
  scene.add(
    new THREE.Line(
      track(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(z1x, 1.6, z1z), new THREE.Vector3(z2x, 1.6, z2z)])),
      track(new THREE.LineBasicMaterial({ color: 0x94a3b8 }))
    )
  );

  // [E] Lidl Building (u=0.905, v=0.355)
  const [lx, lz] = uvToWorld(0.905, 0.355);
  const lidl = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 0.58, 1.25)), toon(0xcbd5e1));
  lidl.position.set(lx, 0.3, lz);
  const lidlBlue = new THREE.Mesh(track(new THREE.BoxGeometry(0.5, 0.05, 0.5)), toon(0x1d4ed8));
  lidlBlue.position.set(lx, 0.6, lz);
  const lidlYellow = new THREE.Mesh(track(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 12)), goldMat);
  lidlYellow.position.set(lx, 0.62, lz);
  scene.add(lidl, lidlBlue, lidlYellow);

  // [C] BERĂRIA NIBIRU (u=0.155, v=0.295) + WC + SPITAL + [Q] ROLLER RINK
  const [cx, cz] = uvToWorld(0.155, 0.295);
  const beerYard = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.044, 2.3)), cobbleMat);
  beerYard.position.set(cx, 0.028, cz);
  const beerBar = new THREE.Mesh(track(new THREE.BoxGeometry(2.1, 0.48, 0.45)), blackMat);
  beerBar.position.set(cx, 0.26, cz - 0.92);
  const beerTrim = new THREE.Mesh(
    track(new THREE.BoxGeometry(2.14, 0.07, 0.48)),
    track(new THREE.MeshBasicMaterial({ color: 0x22c55e }))
  );
  beerTrim.position.set(cx, 0.51, cz - 0.92);
  scene.add(beerYard, beerBar, beerTrim);
  const tableGeo = track(new THREE.BoxGeometry(0.28, 0.1, 0.16));
  const tablesMesh = new THREE.InstancedMesh(tableGeo, toon(0xb48252), 25);
  let ti = 0;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      tmpObj.position.set(cx - 0.8 + c * 0.4, 0.1, cz - 0.45 + r * 0.32);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      tablesMesh.setMatrixAt(ti++, tmpObj.matrix);
    }
  }
  scene.add(tablesMesh);

  // Spital (Medical, u=0.075, v=0.435) + Roller Rink Q (u=0.138, v=0.465)
  const [mx, mz] = uvToWorld(0.075, 0.435);
  const med = new THREE.Mesh(track(new THREE.BoxGeometry(1.55, 0.52, 1.6)), toon(0x181c2b));
  med.position.set(mx, 0.27, mz);
  scene.add(med);
  const [qx, qz] = uvToWorld(0.138, 0.465);
  const rink = new THREE.Mesh(track(new THREE.CylinderGeometry(0.52, 0.54, 0.12, 16)), toon(0x7c3aed));
  rink.position.set(qx, 0.08, qz);
  scene.add(rink);

  // [F] PARC DE DISTRACȚII (u=0.28, v=0.165) & [H] ROATA PANORAMICĂ (u=0.252, v=0.458)
  const [fx, fz] = uvToWorld(0.28, 0.165);
  const parkPad = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.04, 1.5)), cobbleMat);
  parkPad.position.set(fx, 0.025, fz);
  const carousel = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 0.48, 0.32, 8)), magentaMat);
  carousel.position.set(fx - 0.45, 0.18, fz);
  scene.add(parkPad, carousel);

  const [wx, wz] = uvToWorld(0.252, 0.458);
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(wx, 1.55, wz);
  wheelGroup.rotation.y = 0.2;
  const rimA = new THREE.Mesh(track(new THREE.TorusGeometry(1.1, 0.05, 8, 26)), whiteMat);
  rimA.position.z = -0.15;
  const rimB = rimA.clone();
  rimB.position.z = 0.15;
  const hub = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.18, 0.4, 12)), magentaMat);
  hub.rotation.x = Math.PI / 2;
  wheelGroup.add(rimA, rimB, hub);
  const spokeGeo = track(new THREE.CylinderGeometry(0.018, 0.018, 2.15, 6));
  for (let i = 0; i < 8; i++) {
    const sp = new THREE.Mesh(spokeGeo, silverMat);
    sp.rotation.z = (i * Math.PI) / 8;
    wheelGroup.add(sp);
  }
  const podGeo = track(new THREE.BoxGeometry(0.2, 0.2, 0.28));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const pod = new THREE.Mesh(podGeo, whiteMat);
    pod.position.set(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0);
    wheelGroup.add(pod);
  }
  scene.add(wheelGroup);
  const wheelLegGeo = track(new THREE.CylinderGeometry(0.045, 0.07, 1.65, 6));
  for (const [dz, rx] of [[-0.35, -0.2], [0.35, 0.2]]) {
    const leg = new THREE.Mesh(wheelLegGeo, silverMat);
    leg.position.set(wx, 0.8, wz + dz);
    leg.rotation.x = rx;
    scene.add(leg);
  }

  // [O] BASKETBALL COURT (u=0.398, v=0.345) & [P] TWO CYAN PADEL COURTS (u=0.445, v=0.345)
  const [bx, bz] = uvToWorld(0.395, 0.345);
  const bballTex = track(makeBasketballTexture());
  const bball = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.35, 0.06, 0.92)),
    track(new THREE.MeshBasicMaterial({ map: bballTex }))
  );
  bball.position.set(bx, 0.04, bz);
  scene.add(bball);

  const padelTex = track(makePadelTexture());
  const padelMat = track(new THREE.MeshBasicMaterial({ map: padelTex }));
  for (const pu of [0.434, 0.456]) {
    const [px, pz] = uvToWorld(pu, 0.345);
    const pc = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.06, 0.95)), padelMat);
    pc.position.set(px, 0.04, pz);
    scene.add(pc);
  }

  // [V] PIAȚETA NIBIRU, [I] SPACE THEATER & [D] THE FOOL AMPHITHEATER
  const [vx, vz] = uvToWorld(0.662, 0.555);
  const piatetaPlaza = new THREE.Mesh(track(new THREE.CylinderGeometry(1.15, 1.18, 0.044, 24)), cobbleMat);
  piatetaPlaza.position.set(vx, 0.028, vz);
  const spaceTheater = new THREE.Mesh(track(new THREE.BoxGeometry(1.35, 0.68, 0.9)), whiteMat);
  spaceTheater.position.set(vx - 0.15, 0.36, vz - 0.55);
  const thCyan = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.38, 0.1, 0.93)),
    track(new THREE.MeshBasicMaterial({ color: 0x22d3ee }))
  );
  thCyan.position.set(vx - 0.15, 0.64, vz - 0.55);
  scene.add(piatetaPlaza, spaceTheater, thCyan);

  // [D] The Fool Amphitheater (u=0.672, v=0.655)
  const [dx, dz] = uvToWorld(0.672, 0.655);
  const foolArc = new THREE.Mesh(track(new THREE.CylinderGeometry(0.68, 0.72, 0.36, 16, 1, false, 0, Math.PI)), toon(0x5b21b6));
  foolArc.position.set(dx, 0.2, dz);
  foolArc.rotation.y = Math.PI;
  scene.add(foolArc);

  // Two cream Geodesic Domes in the Central Square Park (matching 2D & 3D)
  const domeGeo = track(new THREE.IcosahedronGeometry(0.42, 1));
  for (const [du, dv] of [[0.51, 0.565], [0.585, 0.545]]) {
    const [gx, gz] = uvToWorld(du, dv);
    const d = new THREE.Mesh(domeGeo, toon(0xf1eee4));
    d.position.set(gx, 0.1, gz);
    d.scale.set(1, 0.72, 1);
    scene.add(d);
  }

  // [E] HYPE PLAY (u=0.705, v=0.835) + Big Geodesic Dome (u=0.665, v=0.745)
  const [hx, hz] = uvToWorld(0.705, 0.835);
  const hypePad = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 0.044, 2.7)), cobbleMat);
  hypePad.position.set(hx, 0.028, hz);
  const hypeTrack1 = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.22, 0.55)), toon(0x2563eb));
  hypeTrack1.position.set(hx - 0.2, 0.14, hz - 0.15);
  const hypeTrack2 = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.18, 0.45)), magentaMat);
  hypeTrack2.position.set(hx - 0.2, 0.12, hz + 0.55);
  const [bdx, bdz] = uvToWorld(0.662, 0.748);
  const bigDome = new THREE.Mesh(track(new THREE.IcosahedronGeometry(0.55, 2)), silverMat);
  bigDome.position.set(bdx, 0.16, bdz);
  bigDome.scale.set(1, 0.72, 1);
  scene.add(hypePad, hypeTrack1, hypeTrack2, bigDome);

  // [G] MUZEUL PLANETELOR + COLORFUL PLANETS + BOTTOM-LEFT STRIPED TENT (SW PARK)
  const planetSpecs: [number, number, number, number, boolean][] = [
    [0.162, 0.625, 0.42, 0xf59e0b, false], // orange Jupiter
    [0.325, 0.585, 0.36, 0xec4899, false], // bright pink planet
    [0.382, 0.612, 0.34, 0xb45309, false], // bronze planet
    [0.315, 0.675, 0.30, 0x60a5fa, false], // blue planet
    [0.368, 0.725, 0.36, 0x4f46e5, false], // purple-indigo G planet
    [0.245, 0.780, 0.38, 0x7f1d1d, false], // dark crimson planet
    [0.140, 0.755, 0.26, 0x94a3b8, true],  // ringed Saturn
  ];
  const planetsToSpin: THREE.Mesh[] = [];
  for (const [pu, pv, pr, pcol, ringed] of planetSpecs) {
    const [px, pz] = uvToWorld(pu, pv);
    const sp = new THREE.Mesh(track(new THREE.SphereGeometry(pr, 16, 14)), toon(pcol));
    sp.position.set(px, pr + 0.05, pz);
    scene.add(sp);
    planetsToSpin.push(sp);
    if (ringed) {
      const rg = new THREE.Mesh(track(new THREE.TorusGeometry(pr * 1.65, 0.045, 6, 24)), silverMat);
      rg.position.copy(sp.position);
      rg.rotation.set(Math.PI / 2.5, 0.3, 0);
      scene.add(rg);
    }
  }

  // Iconic Striped Circular Tent at bottom-left of 2D map (u=0.155, v=0.925)
  const [tx, tz] = uvToWorld(0.155, 0.925);
  const tentStripeTex = track(makeStripedTexture("#ec4899", "#f8fafc", 16));
  const circusTent = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.95, 0.72, 16)),
    track(new THREE.MeshBasicMaterial({ map: tentStripeTex }))
  );
  circusTent.position.set(tx, 0.38, tz);
  scene.add(circusTent);

  // --- 6. WOODEN BOARDWALKS & COLORFUL MODULAR BOOTHS (EXACT 2D FOOD CORNER / FASHION STREET) ---
  const stallSpots: [number, number][] = [
    // North Promenade row (above Top Boulevard)
    [0.40, 0.205], [0.43, 0.205], [0.46, 0.205], [0.51, 0.205], [0.54, 0.205],
    [0.57, 0.205], [0.60, 0.205], [0.63, 0.205],
    // Oval Island North & South rows (between Top Blvd & Space Theater)
    [0.535, 0.385], [0.565, 0.385], [0.595, 0.385], [0.625, 0.385],
    [0.515, 0.455], [0.545, 0.455], [0.575, 0.455], [0.605, 0.455], [0.635, 0.455],
    // East Curve booths around K & M
    [0.725, 0.455], [0.742, 0.505], [0.748, 0.555], [0.742, 0.605], [0.728, 0.655],
    // Spine booths along J (left of Central Square Park)
    [0.448, 0.545], [0.448, 0.585], [0.448, 0.625], [0.448, 0.665],
  ];
  const stallGeo = track(new THREE.BoxGeometry(0.42, 0.32, 0.38));
  const stallsMesh = new THREE.InstancedMesh(stallGeo, toon(0xffffff), stallSpots.length);
  const stallPalette = [0x14151c, 0xe84393, 0x0ea5e9, 0xf59e0b, 0x881337, 0xe2e8f0, 0x1e3a8a, 0xdc2626, 0x10b981];
  stallSpots.forEach(([su, sv], i) => {
    const [sx, sz] = uvToWorld(su, sv);
    tmpObj.position.set(sx, 0.19, sz);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(1, 0.85 + (i % 3) * 0.16, 1);
    tmpObj.updateMatrix();
    stallsMesh.setMatrixAt(i, tmpObj.matrix);
    tmpCol.setHex(stallPalette[i % stallPalette.length]);
    stallsMesh.setColorAt(i, tmpCol);
  });
  scene.add(stallsMesh);

  // Subtle wooden boardwalk pads beneath North & Oval Food rows
  for (const [bu, bv, bw, bd] of [[0.56, 0.205, 3.8, 0.65], [0.58, 0.425, 3.8, 1.45]]) {
    const [bwx, bwz] = uvToWorld(bu, bv);
    const pad = new THREE.Mesh(track(new THREE.BoxGeometry(bw, 0.04, bd)), boardwalkMat);
    pad.position.set(bwx, 0.024, bwz);
    scene.add(pad);
  }

  // --- 7. GLOWING PINK STREETLAMPS ALONG THE EXACT 2D WALKWAYS + LOW-POLY TREES ---
  const poleGeo = track(new THREE.CylinderGeometry(0.018, 0.022, 0.42, 5));
  const bulbGeo = track(new THREE.SphereGeometry(0.055, 6, 6));
  const polesMesh = new THREE.InstancedMesh(poleGeo, toon(0x334155), lampPositions.length);
  const bulbsMesh = new THREE.InstancedMesh(
    bulbGeo,
    track(new THREE.MeshBasicMaterial({ color: 0xf464ae })),
    lampPositions.length
  );
  lampPositions.forEach(([lx, lz], i) => {
    tmpObj.position.set(lx, 0.22, lz);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    polesMesh.setMatrixAt(i, tmpObj.matrix);
    tmpObj.position.set(lx, 0.46, lz);
    tmpObj.updateMatrix();
    bulbsMesh.setMatrixAt(i, tmpObj.matrix);
  });
  scene.add(polesMesh, bulbsMesh);

  // Low-poly dark-emerald trees framing the borders & parks (zero overlap with 2D paths!)
  const treeUVs: [number, number][] = [
    [0.055, 0.19], [0.055, 0.34], [0.055, 0.56], [0.055, 0.68], [0.055, 0.80], [0.055, 0.90],
    [0.095, 0.58], [0.11, 0.70], [0.10, 0.84], [0.22, 0.88], [0.30, 0.86], [0.36, 0.88],
    [0.24, 0.655], [0.51, 0.66], [0.57, 0.66], [0.51, 0.54], [0.57, 0.49],
    [0.86, 0.52], [0.87, 0.62], [0.87, 0.75], [0.87, 0.86], [0.92, 0.25], [0.76, 0.16],
    [0.37, 0.15], [0.52, 0.16], [0.65, 0.15], [0.18, 0.08], [0.28, 0.08],
  ];
  const trunkGeo = track(new THREE.CylinderGeometry(0.045, 0.07, 0.38, 6));
  const roundGeo = track(new THREE.DodecahedronGeometry(0.26, 0));
  const pineGeo = track(new THREE.ConeGeometry(0.22, 0.58, 6));
  const trunks = new THREE.InstancedMesh(trunkGeo, toon(0x4a3525), treeUVs.length);
  const rounds = new THREE.InstancedMesh(roundGeo, toon(0x165b36), Math.ceil(treeUVs.length / 2));
  const pines = new THREE.InstancedMesh(pineGeo, toon(0x0f4729), Math.floor(treeUVs.length / 2));
  let ri = 0;
  let pi = 0;
  treeUVs.forEach(([tu, tv], i) => {
    const [tx, tz] = uvToWorld(tu, tv);
    const s = 0.8 + (i % 3) * 0.18;
    tmpObj.position.set(tx, 0.19 * s, tz);
    tmpObj.rotation.set(0, i * 0.8, 0);
    tmpObj.scale.set(s, s, s);
    tmpObj.updateMatrix();
    trunks.setMatrixAt(i, tmpObj.matrix);
    if (i % 2 === 0) {
      tmpObj.position.set(tx, 0.5 * s, tz);
      tmpObj.updateMatrix();
      rounds.setMatrixAt(ri++, tmpObj.matrix);
    } else {
      tmpObj.position.set(tx, 0.56 * s, tz);
      tmpObj.updateMatrix();
      pines.setMatrixAt(pi++, tmpObj.matrix);
    }
  });
  scene.add(trunks, rounds, pines);

  return {
    arenaScreenMat,
    centralScreenMat,
    update: (elapsed: number) => {
      seaMat.uniforms.uTime.value = elapsed;
      planetMat.uniforms.uTime.value = elapsed;
      wheelGroup.rotation.z = elapsed * 0.28;
      for (const sp of planetsToSpin) sp.rotation.y = elapsed * 0.25;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
