import { Pause, Play, RotateCcw } from 'lucide-react';
import { useRef } from 'react';
import { clockLabel, relStep } from '../lib/simUtils';
import { useStore } from '../state/store';

const SPEEDS = [1, 2, 5, 10, 20];
const STAGE_COLORS: Record<string, string> = {
  arena: '#141414',
  center_stage: '#0f766e',
  piateta: '#b45309',
  the_fool: '#4f46e5',
  beraria: '#be123c',
  eclipse: '#475569',
};

export function SimulationTimeline() {
  const sim = useStore((s) => s.activeSim());
  const time = useStore((s) => Math.round(s.time * 4) / 4);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const lineup = useStore((s) => (s.compare && s.viewScenario === 'B' && s.lineupB ? s.lineupB : s.lineup));
  const layout = useStore((s) => s.layout);
  const track = useRef<HTMLDivElement>(null);
  const steps = sim?.steps ?? 600;
  const start = sim?.startMinute ?? 17 * 60;

  const scrub = (clientX: number) => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    useStore.getState().setTime(f * (steps - 1));
  };
  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    scrub(e.clientX);
  };

  const stages = Array.from(new Set(lineup.performances.map((p) => p.stageId)));
  const hours: number[] = [];
  for (let s = 0; s < steps; s++) if ((start + s) % 60 === 0) hours.push(s);
  const stageName = (id: string) => layout.zones.find((z) => z.id === id)?.name ?? id;

  return (
    <div className="timeline">
      <div className="tl-controls">
        <button className="icon big" onClick={() => {
          const s = useStore.getState();
          if (!s.playing && s.time >= steps - 1) s.setTime(0);
          useStore.setState({ playing: !s.playing });
        }} title={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <button className="icon" onClick={() => useStore.setState({ time: 0, playing: false })} title="Restart"><RotateCcw size={16} /></button>
        <div className="tl-clock">{clockLabel(start, time)}</div>
        <div className="seg small">
          {SPEEDS.map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => useStore.setState({ speed: v })}>{v}x</button>)}
        </div>
        <span className="tiny muted">1x = 1 simulated minute / second</span>
      </div>
      <div className="tl-track"><div className="tl-inner" ref={track} onPointerDown={onDown} onPointerMove={(e) => e.buttons === 1 && scrub(e.clientX)}>
        <div className="tl-hours">
          {hours.map((h) => <span key={h} style={{ left: `${(h / (steps - 1)) * 100}%` }}>{clockLabel(start, h)}</span>)}
        </div>
        <div className="tl-lanes">
          {stages.map((sid) => (
            <div key={sid} className="tl-lane">
              <span className="tl-lane-name">{stageName(sid)}</span>
              {lineup.performances.filter((p) => p.stageId === sid).map((p) => {
                const s = relStep(p.start, start);
                let e = relStep(p.end, start);
                if (e <= s) e = s + 60;
                const live = time >= s && time < e;
                return (
                  <div key={p.id} className={`tl-perf ${live ? 'live' : ''}`} title={`${p.artist} · ${stageName(sid)} · ${p.start}–${p.end} · popularity ${p.popularity}`}
                    style={{ left: `${(s / (steps - 1)) * 100}%`, width: `${((e - s) / (steps - 1)) * 100}%`, background: STAGE_COLORS[sid] ?? '#334155' }}>
                    <span>{p.artist}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="tl-head" style={{ left: `${(time / (steps - 1)) * 100}%` }} />
      </div></div>
    </div>
  );
}
