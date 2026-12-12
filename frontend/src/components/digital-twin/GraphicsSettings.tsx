import { Cpu } from 'lucide-react';
import type { GraphicsPreset } from '../../lib/types';
import { GRAPHICS, useStore } from '../../state/store';

const PRESETS: GraphicsPreset[] = ['low', 'medium', 'high', 'ultra'];

export function GraphicsSettings() {
  const preset = useStore((s) => s.graphics);
  const fps = useStore((s) => s.fps);
  const cfg = GRAPHICS[preset];
  return (
    <div className="gfx" title={`${cfg.agents.toLocaleString()} agents · shadows ${cfg.shadows ? cfg.shadowMap : 'off'} · bloom ${cfg.bloom ? 'on' : 'off'} · DPR ${cfg.dpr.join('–')}`}>
      <Cpu size={14} />
      <div className="seg small">
        {PRESETS.map((p) => (
          <button key={p} className={preset === p ? 'on' : ''} onClick={() => useStore.setState({ graphics: p })}>{p[0].toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      <span className={`fps ${fps < 30 ? 'bad' : fps < 50 ? 'mid' : 'ok'}`}>{fps} FPS</span>
    </div>
  );
}
