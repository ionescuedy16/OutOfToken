import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Comparison, CrowdFrame, Zone } from "./CrowdSimulation";
import { buildNibiruWorld, createToonGradient } from "./nibiruWorld";
import {
  findWalkwayRoute,
  mapZoneToNibiruNode,
  NIBIRU_EDGES,
  NODE_BY_ID,
  sampleRoute,
  type RoadNode,
  type RoutedPolyline,
} from "./nibiruRoadGraph";

interface VenueMap3DProps {
  data: Comparison;
  frames: CrowdFrame[];
  minute: number;
  heat: boolean;
  mode: "original" | "optimized";
  preview?: boolean;
}

const MAX_ZONES = 16;
const MAX_HEAT_SEGS = 68;

// Animated glowing neon pedestrian corridor shader drawn directly onto each 2D Nibiru road segment
function createFlowPathMaterial(length: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uLoad: { value: 0.12 },
      uLength: { value: length },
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
      uniform float uLoad;
      uniform float uLength;
      varying vec2 vUv;
      void main() {
        float edgeDist = abs(vUv.y - 0.5) * 2.0;
        float rail = smoothstep(0.68, 0.88, edgeDist) * (1.0 - smoothstep(0.92, 1.0, edgeDist));
        float core = 1.0 - smoothstep(0.0, 0.82, edgeDist);

        float along = vUv.x * uLength * 1.45 - uTime * (1.4 + uLoad * 2.5) + abs(vUv.y - 0.5) * 1.2;
        float chevron = smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(along * 6.2831));

        // Color reflects live traffic along this exact 2D walkway
        vec3 idleCol = vec3(0.14, 0.82, 0.95);
        vec3 midCol  = vec3(0.98, 0.76, 0.16);
        vec3 hiCol   = vec3(1.0, 0.22, 0.38);
        vec3 col = mix(idleCol, midCol, smoothstep(0.12, 0.55, uLoad));
        col = mix(col, hiCol, smoothstep(0.55, 0.95, uLoad));

        float activeBoost = smoothstep(0.02, 0.15, uLoad);
        float alpha = core * (0.12 + activeBoost * (0.28 + 0.30 * chevron + 0.22 * uLoad))
                    + rail * (0.35 + activeBoost * 0.52);
        gl_FragColor = vec4(col * (0.95 + 0.4 * chevron * activeBoost), clamp(alpha, 0.0, 0.9));
      }
    `,
  });
}

// Continuous GPU thermal heatmap sheet rendered ON TOP of zones AND the exact 2D Nibiru walkways
function createThermalHeatmapMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uZoneCount: { value: 0 },
      uZones: { value: Array.from({ length: MAX_ZONES }, () => new THREE.Vector4(0, 0, 1, 0)) },
      uPathCount: { value: 0 },
      uPathSegs: { value: Array.from({ length: MAX_HEAT_SEGS }, () => new THREE.Vector4(0, 0, 0, 0)) },
      uPathHeat: { value: new Float32Array(MAX_HEAT_SEGS) },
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
      uniform float uTime;
      uniform int uZoneCount;
      uniform vec4 uZones[${MAX_ZONES}];
      uniform int uPathCount;
      uniform vec4 uPathSegs[${MAX_HEAT_SEGS}];
      uniform float uPathHeat[${MAX_HEAT_SEGS}];
      varying vec3 vWorldPos;

      float distToSeg(vec2 p, vec2 a, vec2 b) {
        vec2 ab = b - a;
        float lenSq = dot(ab, ab);
        if (lenSq < 1e-5) return length(p - a);
        float t = clamp(dot(p - a, ab) / lenSq, 0.0, 1.0);
        return length(p - (a + ab * t));
      }

      vec3 thermalRamp(float t) {
        vec3 c0 = vec3(0.04, 0.72, 0.92); // electric cyan
        vec3 c1 = vec3(0.16, 0.90, 0.48); // vibrant emerald
        vec3 c2 = vec3(0.98, 0.84, 0.14); // warm gold
        vec3 c3 = vec3(1.00, 0.42, 0.10); // blazing orange
        vec3 c4 = vec3(0.98, 0.12, 0.36); // hot crimson-magenta
        if (t < 0.25) return mix(c0, c1, t / 0.25);
        if (t < 0.52) return mix(c1, c2, (t - 0.25) / 0.27);
        if (t < 0.78) return mix(c2, c3, (t - 0.52) / 0.26);
        return mix(c3, c4, clamp((t - 0.78) / 0.22, 0.0, 1.0));
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float heat = 0.0;

        for (int i = 0; i < ${MAX_ZONES}; i++) {
          if (i >= uZoneCount) break;
          vec4 z = uZones[i];
          if (z.w <= 0.001) continue;
          float d = length(p - z.xy) / max(0.5, z.z);
          heat += z.w * exp(-d * d * 1.45);
        }

        for (int i = 0; i < ${MAX_HEAT_SEGS}; i++) {
          if (i >= uPathCount) break;
          float ph = uPathHeat[i];
          if (ph <= 0.01) continue;
          vec4 seg = uPathSegs[i];
          float d = distToSeg(p, seg.xy, seg.zw) / 0.68;
          heat += ph * exp(-d * d * 1.85);
        }

        if (heat < 0.04) discard;
        float h = clamp(heat, 0.0, 1.25);
        float norm = clamp(h / 1.1, 0.0, 1.0);
        vec3 col = thermalRamp(norm);

        float pulse = 0.5 + 0.5 * sin(uTime * 2.2 - h * 6.0);
        float contour = smoothstep(0.86, 0.97, abs(sin(h * 14.0)));
        col += contour * 0.22 * (0.7 + 0.3 * pulse);

        float alpha = smoothstep(0.04, 0.22, h) * (0.36 + 0.4 * norm);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
      }
    `,
  });
}

interface ZoneMarker {
  zone: Zone;
  node: RoadNode;
  ringMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  barFill?: THREE.Mesh;
  barMat?: THREE.MeshBasicMaterial;
}

interface BackendEdgeRoute {
  start: Zone;
  end: Zone;
  route: RoutedPolyline;
}

export function VenueMap3D({ data, frames, minute, heat, mode, preview = false }: VenueMap3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [cameraView, setCameraView] = useState<"overview" | "horizon" | "top">("overview");
  const [localHeat, setLocalHeat] = useState<boolean>(heat);

  useEffect(() => {
    setLocalHeat(heat);
  }, [heat]);

  const stateRef = useRef({ data, frames, minute, heat: localHeat, mode });
  stateRef.current = { data, frames, minute, heat: localHeat, mode };

  const setPreset = (preset: "overview" | "horizon" | "top") => {
    setCameraView(preset);
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (preset === "overview") {
      cam.position.set(0.0, 16.0, 16.8);
      ctrl.target.set(0.0, 0, 0.2);
    } else if (preset === "horizon") {
      cam.position.set(-14.0, 6.2, 14.0);
      ctrl.target.set(3.2, 2.0, -5.8);
    } else {
      cam.position.set(0.0, 24.5, 0.01);
      ctrl.target.set(0.0, 0, 0.2);
    }
    ctrl.update();
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#060718");
    scene.fog = new THREE.Fog("#0b0820", 32, 78);

    const width = container.clientWidth || 960;
    const height = container.clientHeight || (preview ? 440 : 540);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 150);
    camera.position.set(0.0, 16.0, 16.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2.08;
    controls.minDistance = 5.5;
    controls.maxDistance = 44;
    controls.target.set(0.0, 0, 0.2);
    controls.update();
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0x9cb4ff, 0x160a33, 1.2);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xe0ecff, 1.18);
    keyLight.position.set(-10, 24, 15);
    scene.add(keyLight);

    const planetRim = new THREE.DirectionalLight(0xe84797, 0.55);
    planetRim.position.set(14, 14, -24);
    scene.add(planetRim);

    const toonGrad = createToonGradient();

    // 1. Build the 3D Nibiru world aligned 1:1 to the exact 2D walking paths & landmarks
    const world = buildNibiruWorld(scene, toonGrad);

    // 2. Map every backend simulation zone onto its exact 2D Nibiru landmark node
    const zoneById = new Map(data.zones.map((z) => [z.id, z]));
    const zoneNodeMap = new Map<string, RoadNode>();
    for (const z of data.zones) {
      zoneNodeMap.set(z.id, mapZoneToNibiruNode(z));
    }

    // Precompute Dijkstra shortest-path routes along the exact 2D Nibiru road graph
    const backendRoutes: BackendEdgeRoute[] = [];
    const usedRoadEdges = new Set<number>();
    for (const p of data.paths) {
      const s = zoneById.get(p.start_zone);
      const t = zoneById.get(p.end_zone);
      if (!s || !t) continue;
      const sn = zoneNodeMap.get(s.id)!;
      const tn = zoneNodeMap.get(t.id)!;
      const route = findWalkwayRoute(sn.id, tn.id);
      for (const eid of route.edgeIds) usedRoadEdges.add(eid);
      backendRoutes.push({ start: s, end: t, route });
    }

    // 3. Draw animated neon pedestrian corridors DIRECTLY along every exact 2D Nibiru road segment!
    const roadMats: THREE.ShaderMaterial[] = [];
    const pathDisposables: { dispose: () => void }[] = [];

    for (const edge of NIBIRU_EDGES) {
      const na = NODE_BY_ID.get(edge.a)!;
      const nb = NODE_BY_ID.get(edge.b)!;
      const dx = nb.wx - na.wx;
      const dz = nb.wz - na.wz;
      const geo = new THREE.PlaneGeometry(edge.length, edge.width * 0.72);
      const mat = createFlowPathMaterial(edge.length);
      pathDisposables.push(geo, mat);

      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.rotation.x = -Math.PI / 2;
      ribbon.rotation.z = Math.atan2(dz, dx);
      ribbon.position.set((na.wx + nb.wx) / 2, 0.14, (na.wz + nb.wz) / 2);
      ribbon.renderOrder = 10;
      scene.add(ribbon);

      roadMats.push(mat);
    }

    // 4. Sleek glowing zone rings & 3D capacity bars positioned at each Nibiru landmark
    const zoneMarkers: ZoneMarker[] = [];
    const markerDisposables: { dispose: () => void }[] = [];

    for (const z of data.zones) {
      const node = zoneNodeMap.get(z.id)!;
      const isStage = z.kind === "stage";
      const group = new THREE.Group();
      group.position.set(node.wx, 0, node.wz);

      const ringGeo = new THREE.RingGeometry(isStage ? 1.05 : 0.56, isStage ? 1.22 : 0.68, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: isStage ? 0xf472b6 : 0x38bdf8,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.22;
      ring.renderOrder = 12;
      group.add(ring);

      const coreGeo = new THREE.CylinderGeometry(isStage ? 0.16 : 0.1, isStage ? 0.22 : 0.14, isStage ? 0.62 : 0.38, 12);
      const coreMat = new THREE.MeshBasicMaterial({
        color: isStage ? 0xe84393 : 0x22d3ee,
        transparent: true,
        opacity: 0.82,
      });
      const beacon = new THREE.Mesh(coreGeo, coreMat);
      beacon.position.y = isStage ? 0.4 : 0.28;
      group.add(beacon);
      markerDisposables.push(ringGeo, ringMat, coreGeo, coreMat);

      let barFill: THREE.Mesh | undefined;
      let barMat: THREE.MeshBasicMaterial | undefined;
      if (isStage) {
        const bgGeo = new THREE.BoxGeometry(1.55, 0.07, 0.12);
        const bgMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
        const bg = new THREE.Mesh(bgGeo, bgMat);
        bg.position.set(0, 0.28, 1.32);
        group.add(bg);

        const fillGeo = new THREE.BoxGeometry(1.55, 0.08, 0.13);
        barMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
        barFill = new THREE.Mesh(fillGeo, barMat);
        barFill.position.set(0, 0.285, 1.32);
        group.add(barFill);
        markerDisposables.push(bgGeo, bgMat, fillGeo, barMat);
      }

      scene.add(group);
      zoneMarkers.push({ zone: z, node, ringMat, coreMat, barFill, barMat });
    }

    // 5. Continuous GPU Thermal Heatmap Overlay ON TOP of zones AND all 2D Nibiru walkways
    const heatmapGeo = new THREE.PlaneGeometry(25, 17);
    const heatmapMat = createThermalHeatmapMaterial();
    const heatmapSheet = new THREE.Mesh(heatmapGeo, heatmapMat);
    heatmapSheet.rotation.x = -Math.PI / 2;
    heatmapSheet.position.set(0, 0.26, 0.1);
    heatmapSheet.renderOrder = 16;
    scene.add(heatmapSheet);

    const segsUniform = heatmapMat.uniforms.uPathSegs.value as THREE.Vector4[];
    const pathHeatUniform = heatmapMat.uniforms.uPathHeat.value as Float32Array;
    const clampedRoadCount = Math.min(NIBIRU_EDGES.length, MAX_HEAT_SEGS);
    heatmapMat.uniforms.uPathCount.value = clampedRoadCount;
    for (let i = 0; i < clampedRoadCount; i++) {
      const e = NIBIRU_EDGES[i];
      const na = NODE_BY_ID.get(e.a)!;
      const nb = NODE_BY_ID.get(e.b)!;
      segsUniform[i].set(na.wx, na.wz, nb.wx, nb.wz);
    }

    // 6. Luminous Instanced 3D Crowd Agents routed directly along the 2D Nibiru walkways
    const MAX_AGENTS = 5500;
    const agentGeo = new THREE.CapsuleGeometry(0.068, 0.145, 4, 6);
    const agentMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const agentsMesh = new THREE.InstancedMesh(agentGeo, agentMat, MAX_AGENTS);
    agentsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    agentsMesh.count = 0;
    agentsMesh.renderOrder = 20;
    scene.add(agentsMesh);

    const dummy = new THREE.Object3D();
    const colorMoving = new THREE.Color("#fde047");
    const colorStationary = new THREE.Color("#5eead4");

    // Project a backend point onto a backend edge and return progress f ∈ [0..1] if on it
    const edgeProgress = (p: { x: number; y: number }, s: Zone, t: Zone): number | null => {
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const len = dx * dx + dy * dy;
      if (len < 1e-10) return null;
      const f = ((p.x - s.x) * dx + (p.y - s.y) * dy) / len;
      if (f < -0.015 || f > 1.015) return null;
      const dist = Math.hypot(s.x + f * dx - p.x, s.y + f * dy - p.y);
      return dist < 0.016 ? Math.max(0, Math.min(1, f)) : null;
    };

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();

      world.update(elapsed);
      heatmapMat.uniforms.uTime.value = elapsed;

      const { data: curData, frames: curFrames, minute: curMinute, heat: curHeat, mode: curMode } = stateRef.current;
      heatmapSheet.visible = curHeat;

      if (curFrames.length) {
        const index = Math.max(0, curFrames.findLastIndex((f) => f.minute <= curMinute));
        const a = curFrames[index];
        const b = curFrames[Math.min(index + 1, curFrames.length - 1)];
        const mix = b.minute === a.minute ? 0 : Math.min(1, (curMinute - a.minute) / (b.minute - a.minute));
        const artists = new Map(curData[curMode].schedule.map((s) => [s.performance_id, s.artist_name]));
        const nextMap = new Map(b.points.map((p) => [p.id, p]));

        let anyLive = false;
        let anyOverload = false;

        const zonesUniform = heatmapMat.uniforms.uZones.value as THREE.Vector4[];
        const clampedZoneCount = Math.min(zoneMarkers.length, MAX_ZONES);
        heatmapMat.uniforms.uZoneCount.value = clampedZoneCount;

        for (let i = 0; i < zoneMarkers.length; i++) {
          const zm = zoneMarkers[i];
          const z = zm.zone;
          const pop = a.zone_population[z.id] ?? 0;
          const ratio = z.modeled_capacity ? pop / z.modeled_capacity : 0;
          const live = Boolean(artists.get(a.active_performances[z.id]));
          if (live) anyLive = true;
          if (ratio > 1) anyOverload = true;

          const activeColor = ratio > 1 ? 0xff2d55 : live ? 0xf472b6 : 0x38bdf8;
          zm.ringMat.color.setHex(activeColor);
          zm.coreMat.color.setHex(activeColor);

          if (zm.barFill && zm.barMat) {
            const clamped = Math.max(0.03, Math.min(1, ratio));
            zm.barFill.scale.x = clamped;
            zm.barFill.position.x = -0.775 * (1 - clamped);
            zm.barMat.color.setHex(ratio > 1 ? 0xff2d55 : 0x22d3ee);
          }

          if (i < clampedZoneCount) {
            const radius = (z.kind === "stage" ? 2.1 : 1.45) + Math.min(2.0, Math.sqrt(pop) * 0.022);
            const intensity = pop <= 0 ? 0 : Math.min(1.25, 0.24 + ratio * 0.92 + Math.sqrt(pop) * 0.004);
            zonesUniform[i].set(zm.node.wx, zm.node.wz, radius, intensity);
          }
        }

        world.arenaScreenMat.uniforms.uTime.value = elapsed;
        world.arenaScreenMat.uniforms.uActive.value = anyLive ? 1.0 : 0.35;
        world.arenaScreenMat.uniforms.uOverload.value = anyOverload ? 1.0 : 0.0;
        world.centralScreenMat.uniforms.uTime.value = elapsed;
        world.centralScreenMat.uniforms.uActive.value = anyLive ? 1.0 : 0.35;
        world.centralScreenMat.uniforms.uOverload.value = anyOverload ? 1.0 : 0.0;

        // Route every crowd point onto the exact 2D Nibiru walkways & accumulate per-road-edge traffic
        const roadTraffic = new Float32Array(NIBIRU_EDGES.length);
        const pts = a.points;
        const n = Math.min(pts.length, MAX_AGENTS);

        for (let i = 0; i < n; i++) {
          const p = pts[i];
          const q = nextMap.get(p.id);
          let wx = 0;
          let wz = 0;
          let routed = false;

          if (p.moving || q?.moving) {
            for (let r = 0; r < backendRoutes.length; r++) {
              const br = backendRoutes[r];
              const fa = edgeProgress(p, br.start, br.end);
              if (fa !== null) {
                const fb = q ? edgeProgress(q, br.start, br.end) : null;
                const f = fb !== null ? fa + (fb - fa) * mix : fa;
                const sampled = sampleRoute(br.route, f);
                // Natural perpendicular lane spread along the walkway width
                const lane = (((p.id * 2654435761) >>> 0) % 100) / 100 - 0.5;
                wx = sampled.wx + lane * 0.28;
                wz = sampled.wz + (((p.id * 1103515245) >>> 0) % 100 / 100 - 0.5) * 0.28;
                if (sampled.edgeId >= 0) roadTraffic[sampled.edgeId] += 1;
                routed = true;
                break;
              }
            }
          }

          if (!routed) {
            // Stationary agent: find its nearest backend zone and place in that zone's Nibiru plaza
            let nearest = curData.zones[0];
            let bestD = Infinity;
            for (const z of curData.zones) {
              const d = (p.x - z.x) * (p.x - z.x) + (p.y - z.y) * (p.y - z.y);
              if (d < bestD) {
                bestD = d;
                nearest = z;
              }
            }
            const node = zoneNodeMap.get(nearest.id)!;
            const spread = nearest.kind === "stage" ? 16.0 : 10.0;
            wx = node.wx + (p.x - nearest.x) * spread;
            wz = node.wz + (p.y - nearest.y) * spread;
          }

          const bob = p.moving ? Math.abs(Math.sin(elapsed * 8 + p.id)) * 0.045 : 0;
          dummy.position.set(wx, 0.30 + bob, wz);
          const s = p.moving ? 1.12 : 0.88;
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          agentsMesh.setMatrixAt(i, dummy.matrix);
          agentsMesh.setColorAt(i, p.moving ? colorMoving : colorStationary);
        }

        // Update animated neon flow corridors & thermal heatmap intensity on every exact 2D Nibiru road edge
        const normDiv = Math.max(8, n * 0.028);
        for (let e = 0; e < NIBIRU_EDGES.length; e++) {
          const cnt = roadTraffic[e];
          const load = Math.min(1.0, cnt / normDiv);
          const isRouteEdge = usedRoadEdges.has(e);
          roadMats[e].uniforms.uTime.value = elapsed;
          roadMats[e].uniforms.uLoad.value = cnt > 0 ? Math.max(0.18, load) : isRouteEdge ? 0.06 : 0.0;

          if (e < clampedRoadCount) {
            pathHeatUniform[e] = cnt > 0 ? Math.min(1.15, 0.25 + load * 0.92) : isRouteEdge ? 0.07 : 0.0;
          }
        }

        agentsMesh.count = n;
        agentsMesh.instanceMatrix.needsUpdate = true;
        if (agentsMesh.instanceColor) agentsMesh.instanceColor.needsUpdate = true;
      }

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      world.dispose();
      toonGrad.dispose();
      heatmapGeo.dispose();
      heatmapMat.dispose();
      agentGeo.dispose();
      agentMat.dispose();
      for (const d of pathDisposables) d.dispose();
      for (const d of markerDisposables) d.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [data, preview]);

  return (
    <div className="venue-map-3d-wrap">
      <div
        ref={mountRef}
        className="venue-map-3d"
        role="img"
        aria-label="3D Nibiru festival map with exact 2D walking paths, routed crowd flow, and thermal heatmap"
      />
      <div className="venue-map-3d-hud">
        <span className="venue-map-3d-badge">3D · NIBIRU 2D Paths + Heatmap</span>
        <div className="venue-map-3d-controls">
          <button
            type="button"
            className={localHeat ? "active" : ""}
            onClick={() => setLocalHeat((v) => !v)}
          >
            Heatmap
          </button>
          <button
            type="button"
            className={cameraView === "overview" ? "active" : ""}
            onClick={() => setPreset("overview")}
          >
            Overview
          </button>
          <button
            type="button"
            className={cameraView === "horizon" ? "active" : ""}
            onClick={() => setPreset("horizon")}
          >
            Horizon
          </button>
          <button
            type="button"
            className={cameraView === "top" ? "active" : ""}
            onClick={() => setPreset("top")}
          >
            Top
          </button>
        </div>
      </div>
      <div className="venue-map-3d-hint">Drag to orbit · Scroll to zoom</div>
    </div>
  );
}
