import { AdaptiveDpr, PerformanceMonitor } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import {
  Bloom,
  BrightnessContrast,
  EffectComposer,
  HueSaturation,
  ToneMapping,
  Vignette,
} from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { Suspense, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { sharedUniforms } from '../lib/materials';
import { GRAPHICS, useStore } from '../state/store';
import { CameraController } from './CameraController';
import { CrowdAgents } from './CrowdAgents';
import { CrowdHeatmap } from './CrowdHeatmap';
import { EnvironmentScene } from './Environment';
import { Lighting } from './Lighting';
import { MapEditor3D } from './MapEditor';
import { VenueGeometry } from './VenueGeometry';
import { HoverTooltip, PoiLabels } from './ZoneLabels';

function FpsProbe() {
  const acc = useRef({ t: 0, f: 0 });
  useFrame((_, dt) => {
    acc.current.t += dt; acc.current.f++;
    if (acc.current.t > 1) {
      useStore.setState({ fps: Math.round(acc.current.f / acc.current.t) });
      acc.current = { t: 0, f: 0 };
    }
  });
  return null;
}

/** Advances simulation time while playing (1x = 1 simulated minute per real second). */
function Clock() {
  useFrame((_, dt) => {
    const s = useStore.getState();
    if (!s.playing) return;
    const sim = s.activeSim();
    const max = sim ? sim.steps - 1 : 600;
    const t = s.time + Math.min(dt, 0.1) * s.speed;
    if (t >= max) useStore.setState({ time: max, playing: false });
    else useStore.setState({ time: t });
  });
  return null;
}

/** Minecraft BSL / Complementary Shaders-inspired golden bloom, vibrance & ACES tone mapping. */
function CinematicPostFX() {
  const bloomRef = useRef<{ intensity: number } | null>(null);
  useFrame(() => {
    if (bloomRef.current) {
      bloomRef.current.intensity = 0.38 + sharedUniforms.uNight.value * 0.9;
    }
  });
  return (
    <EffectComposer multisampling={0}>
      <Bloom
        ref={bloomRef as never}
        mipmapBlur
        luminanceThreshold={0.72}
        luminanceSmoothing={0.28}
        intensity={0.38}
        radius={0.72}
      />
      <BrightnessContrast brightness={0.03} contrast={0.12} />
      <HueSaturation hue={0} saturation={0.22} />
      <Vignette eskil={false} offset={0.24} darkness={0.28} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}

export default function NibiruScene() {
  const preset = useStore((s) => s.graphics);
  const layout = useStore((s) => s.layout);
  const layers = useStore((s) => s.layers);
  const cfg = GRAPHICS[preset];
  const [dpr, setDpr] = useState(cfg.dpr[1]);
  useEffect(() => setDpr(cfg.dpr[1]), [cfg.dpr]);

  return (
    <Canvas
      shadows={cfg.shadows ? 'soft' : false}
      dpr={dpr}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.06,
      }}
      camera={{ fov: 42, near: 0.5, far: 3800, position: [-210, 260, 330] }}
      onPointerMissed={() => { if (!useStore.getState().editMode) useStore.getState().select(null); }}
    >
      <PerformanceMonitor
        bounds={() => [45, 60]}
        onDecline={() => setDpr((d) => Math.max(cfg.dpr[0], +(d - 0.25).toFixed(2)))}
        onIncline={() => setDpr((d) => Math.min(cfg.dpr[1], +(d + 0.15).toFixed(2)))}
        flipflops={4}
      />
      <AdaptiveDpr pixelated={false} />
      <Clock />
      <FpsProbe />
      <Lighting shadows={cfg.shadows} shadowMap={cfg.shadowMap} />
      <CameraController />
      <Suspense fallback={null}>
        <EnvironmentScene detail={cfg.detail} treeFactor={cfg.treeFactor} />
        <VenueGeometry layout={layout} detail={cfg.detail} />
        <CrowdAgents count={cfg.agents} detail={cfg.detail} />
        <CrowdHeatmap layout={layout} />
        {layers.poi && <PoiLabels zones={layout.zones} />}
        <HoverTooltip zones={layout.zones} />
        <MapEditor3D />
      </Suspense>
      {preset !== 'low' && <CinematicPostFX />}
    </Canvas>
  );
}
