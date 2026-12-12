import { Line } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { Link2, MousePointer2, Move, PlusSquare, RotateCcw, Save, FolderOpen, Trash2, Play, Lock, Minus, Plus, ArrowUp, ArrowDown, ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { api } from '../../lib/api';
import { pointInPolygon, toPx, w, zoneAreaM2 } from '../../lib/geo';
import { G, mat } from '../../lib/materials';
import { TEMP_KINDS, makeTempZone, replaceZone, scaleZone, toggleEdge, translateZone, validateLayout } from '../../lib/layoutOps';
import type { LayoutDoc, Px } from '../../lib/types';
import { REFERENCE_LAYOUT, cloneLayout, useStore } from '../../state/store';
import { cameraControlsRef } from './CameraController';
import { Prov } from './Prov';

function commit(layout: LayoutDoc) {
  const s = useStore.getState();
  useStore.setState({ layout: { ...layout, id: s.layout.id === 'reference' ? 'draft' : s.layout.id, name: s.layout.id === 'reference' ? 'Draft layout' : s.layout.name, readOnly: false }, layoutDirty: true });
}

/** In-canvas editing helpers: draggable zones, path nodes for connections, click-to-place. */
export function MapEditor3D() {
  const editMode = useStore((s) => s.editMode);
  const tool = useStore((s) => s.editTool);
  const layout = useStore((s) => s.layout);
  const pending = useStore((s) => s.pendingNode);
  const drag = useRef<{ id: string; last: Px } | null>(null);

  const edgeLines = useMemo(() => {
    const idx = new Map(layout.pathways.nodes.map((n) => [n.id, n]));
    const pts: THREE.Vector3[] = [];
    for (const e of layout.pathways.edges) {
      const a = idx.get(e[0]), b = idx.get(e[1]);
      if (!a || !b) continue;
      const [ax, az] = w(a.p), [bx, bz] = w(b.p);
      pts.push(new THREE.Vector3(ax, 1.2, az), new THREE.Vector3(bx, 1.2, bz));
    }
    return pts;
  }, [layout.pathways]);
  const lineGeo = useMemo(() => new THREE.BufferGeometry().setFromPoints(edgeLines), [edgeLines]);
  useEffect(() => () => lineGeo.dispose(), [lineGeo]);

  if (!editMode) return null;

  const toPxEv = (e: ThreeEvent<PointerEvent | MouseEvent>): Px => toPx(e.point.x, e.point.z);

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    const s = useStore.getState();
    if (s.editTool !== 'move') return;
    const p = toPxEv(e);
    const hit = [...s.layout.zones].reverse().find((z) => pointInPolygon(p[0], p[1], z.polygon as [number, number][]));
    if (!hit) return;
    e.stopPropagation();
    if (s.selected !== hit.id) s.select(hit.id);
    drag.current = { id: hit.id, last: p };
    if (cameraControlsRef.current) cameraControlsRef.current.enabled = false;
    (e.target as Element | null)?.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    const p = toPxEv(e);
    const dx = p[0] - drag.current.last[0], dy = p[1] - drag.current.last[1];
    if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
    drag.current.last = p;
    const s = useStore.getState();
    const z = s.layout.zones.find((q) => q.id === drag.current!.id);
    if (z) commit(replaceZone(s.layout, translateZone(z, dx, dy)));
  };
  const onUp = () => {
    drag.current = null;
    if (cameraControlsRef.current) cameraControlsRef.current.enabled = true;
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    const s = useStore.getState();
    if (s.editTool !== 'add' || e.delta > 5) return;
    e.stopPropagation();
    const { layout: next, zone } = makeTempZone(s.layout, s.addKind, toPxEv(e));
    commit(next);
    useStore.setState({ selected: zone.id, rightPanel: 'editor', editTool: 'select' });
  };
  const onNode = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const s = useStore.getState();
    if (s.editTool !== 'connect') return;
    if (!s.pendingNode) { useStore.setState({ pendingNode: id }); return; }
    if (s.pendingNode !== id) commit(toggleEdge(s.layout, s.pendingNode, id).layout);
    useStore.setState({ pendingNode: null });
  };

  const planeActive = tool === 'move' || tool === 'add';
  return (
    <group>
      <lineSegments geometry={lineGeo}>
        <lineBasicMaterial color="#22d3ee" transparent opacity={0.8} depthTest={false} />
      </lineSegments>
      {planeActive && (
        <mesh rotation-x={-Math.PI / 2} position-y={0.9} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onClick={onClick}>
          <planeGeometry args={[1400, 1200]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      )}
      {(tool === 'connect' || tool === 'select') && layout.pathways.nodes.map((n) => {
        const [x, z] = w(n.p);
        const isP = pending === n.id;
        return (
          <mesh key={n.id} position={[x, 1.4, z]} scale={isP ? 2.4 : 1.4} geometry={G.sphere(10)} onClick={onNode(n.id)}
            material={mat(isP ? '#facc15' : n.entrance ? '#22c55e' : '#22d3ee', { emissive: isP ? '#facc15' : '#22d3ee', ei: 0.8 })} />
        );
      })}
      {pending && (() => {
        const n = layout.pathways.nodes.find((q) => q.id === pending);
        if (!n) return null;
        const [x, z] = w(n.p);
        return <Line points={[[x, 1.4, z], [x, 12, z]]} color="#facc15" lineWidth={2} />;
      })()}
    </group>
  );
}

export function MapEditorPanel() {
  const s = useStore();
  const [tokenInput, setTokenInput] = useState('');
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [saveId, setSaveId] = useState('my-scenario-layout');
  const [saveName, setSaveName] = useState('My scenario layout');
  const [list, setList] = useState<{ id: string; name: string; readOnly: boolean }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const zone = s.layout.zones.find((z) => z.id === s.selected);
  const issues = useMemo(() => validateLayout(s.layout), [s.layout]);
  const authed = !!s.editorToken;

  useEffect(() => {
    if (!authed || s.backendOnline === false) return;
    api.layouts().then(setList).catch(() => setList([]));
  }, [authed, s.backendOnline, msg]);

  const login = async () => {
    setAuthMsg(null);
    try {
      await api.checkToken(tokenInput.trim());
      sessionStorage.setItem('crowdos-editor-token', tokenInput.trim());
      useStore.setState({ editorToken: tokenInput.trim() });
    } catch (e) {
      setAuthMsg(e instanceof Error && e.message.startsWith('401') ? 'Invalid editor token.' : 'Cannot verify token: CROWDOS API unreachable.');
    }
  };

  if (!authed) {
    return (
      <div className="panel-body">
        <h3><Lock size={15} /> Edit Map: authorised users</h3>
        <p className="muted small">Editing requires the CROWDOS editor token (set <code>CROWDOS_EDITOR_TOKEN</code> on the API, or use the one-off token printed in the API log).</p>
        <div className="row">
          <input type="password" placeholder="Editor token" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && login()} />
          <button className="btn primary" onClick={login}>Unlock</button>
        </div>
        {authMsg && <p className="warn small">{authMsg}</p>}
      </div>
    );
  }

  const updateZone = (patch: Partial<NonNullable<typeof zone>>) => { if (zone) commit(replaceZone(s.layout, { ...zone, ...patch })); };
  const nudge = (dx: number, dy: number) => zone && commit(replaceZone(s.layout, translateZone(zone, dx, dy)));
  const scale = (k: number) => zone && commit(replaceZone(s.layout, scaleZone(zone, k)));
  const area = zone ? zoneAreaM2(zone.polygon) : 0;

  const save = async () => {
    setMsg(null);
    try {
      const doc: LayoutDoc = { ...s.layout, id: saveId, name: saveName, readOnly: false, baseLayout: 'reference' };
      await api.saveLayout(saveId, doc, s.editorToken!);
      useStore.setState({ layout: doc });
      setMsg(`Saved "${saveName}" as ${saveId}.`);
    } catch (e) { setMsg(`Save failed: ${e instanceof Error ? e.message : e}`); }
  };
  const load = async (id: string) => {
    try {
      const doc = await api.layout(id);
      useStore.setState({ layout: { ...doc, readOnly: id === 'reference' }, layoutDirty: id !== 'reference', selected: null });
      setMsg(`Loaded ${doc.name}. Re-simulate to update crowds.`);
    } catch (e) { setMsg(`Load failed: ${e instanceof Error ? e.message : e}`); }
  };
  const remove = async (id: string) => {
    try { await api.deleteLayout(id, s.editorToken!); setMsg(`Deleted ${id}.`); } catch (e) { setMsg(`Delete failed: ${e instanceof Error ? e.message : e}`); }
  };
  const reset = () => { useStore.setState({ layout: cloneLayout(REFERENCE_LAYOUT), layoutDirty: false, selected: null }); setMsg('Reset to the NIBIRU reference layout.'); };

  const tools = [
    { k: 'select', icon: <MousePointer2 size={14} />, label: 'Select' },
    { k: 'move', icon: <Move size={14} />, label: 'Move' },
    { k: 'connect', icon: <Link2 size={14} />, label: 'Connect' },
    { k: 'add', icon: <PlusSquare size={14} />, label: 'Add' },
  ] as const;

  return (
    <div className="panel-body">
      <h3>Edit Map <span className="chip">{s.layout.id === 'reference' ? 'reference (read-only copy)' : s.layout.name}</span></h3>
      <p className="muted small">Edits apply to a scenario copy. The reference NIBIRU layout is never modified.</p>
      <div className="seg">
        {tools.map((t) => (
          <button key={t.k} className={s.editTool === t.k ? 'on' : ''} onClick={() => useStore.setState({ editTool: t.k, pendingNode: null })}>{t.icon}{t.label}</button>
        ))}
      </div>
      {s.editTool === 'move' && <p className="hint">Drag a zone on the map to move it. Camera rotation pauses while dragging.</p>}
      {s.editTool === 'connect' && <p className="hint">Click two path nodes to add a pedestrian connection, or click both ends of an existing one to remove it.{s.pendingNode && <> First node: <b>{s.pendingNode}</b></>}</p>}
      {s.editTool === 'add' && (
        <div className="stack">
          <label className="small">Temporary attraction type</label>
          <select value={s.addKind} onChange={(e) => useStore.setState({ addKind: e.target.value })}>
            {Object.entries(TEMP_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <p className="hint">Click on the map to place it. It is auto-connected to the nearest path node.</p>
        </div>
      )}

      {zone && (
        <div className="card">
          <div className="card-title">{zone.name} {zone.temporary && <span className="chip">temporary</span>}</div>
          <div className="grid2">
            <label>Name<input value={zone.name} onChange={(e) => updateZone({ name: e.target.value.slice(0, 80) })} /></label>
            <label>Planning density (p/m²)<input type="number" step={0.1} min={0.05} max={5} value={zone.planningDensity} onChange={(e) => updateZone({ planningDensity: Math.max(0.05, Math.min(5, +e.target.value || 0.05)) })} /></label>
            <label>Capacity override<input type="number" min={0} placeholder={`${Math.round(area * zone.planningDensity)} (auto)`} value={zone.capacityOverride ?? ''} onChange={(e) => updateZone({ capacityOverride: e.target.value === '' ? null : Math.max(1, Math.round(+e.target.value)) })} /></label>
            <label>Area (traced) <span className="val">{Math.round(area).toLocaleString()} m² <Prov s="ESTIMATED" /></span></label>
          </div>
          <div className="row gap">
            <span className="small muted">Move</span>
            <button className="icon" onClick={() => nudge(-8, 0)}><ArrowLeft size={14} /></button>
            <button className="icon" onClick={() => nudge(0, -8)}><ArrowUp size={14} /></button>
            <button className="icon" onClick={() => nudge(0, 8)}><ArrowDown size={14} /></button>
            <button className="icon" onClick={() => nudge(8, 0)}><ArrowRight size={14} /></button>
            <span className="small muted">Resize</span>
            <button className="icon" onClick={() => scale(0.9)}><Minus size={14} /></button>
            <button className="icon" onClick={() => scale(1.1)}><Plus size={14} /></button>
            {zone.temporary && <button className="icon danger" title="Delete temporary attraction" onClick={() => { commit({ ...s.layout, zones: s.layout.zones.filter((q) => q.id !== zone.id) }); s.select(null); }}><Trash2 size={14} /></button>}
          </div>
        </div>
      )}

      {issues.length > 0 && <div className="warn small">{issues.map((i) => <div key={i}>⚠ {i}</div>)}</div>}

      <div className="row gap">
        <button className="btn primary" disabled={issues.length > 0 || s.simBusy || s.backendOnline === false} onClick={() => s.runSimulation()}><Play size={14} /> Re-simulate with this layout</button>
        <button className="btn" onClick={reset}><RotateCcw size={14} /> Reset to reference</button>
      </div>

      <div className="card">
        <div className="card-title">Save / restore layouts</div>
        <div className="grid2">
          <label>Layout id<input value={saveId} onChange={(e) => setSaveId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40))} /></label>
          <label>Name<input value={saveName} onChange={(e) => setSaveName(e.target.value.slice(0, 120))} /></label>
        </div>
        <button className="btn" disabled={!saveId || saveId === 'reference' || s.backendOnline === false} onClick={save}><Save size={14} /> Save layout</button>
        <ul className="list">
          {list.map((l) => (
            <li key={l.id}>
              <span>{l.name} <span className="muted small">({l.id})</span></span>
              <span className="row">
                <button className="icon" title="Load" onClick={() => load(l.id)}><FolderOpen size={14} /></button>
                {!l.readOnly && <button className="icon danger" title="Delete" onClick={() => remove(l.id)}><Trash2 size={14} /></button>}
              </span>
            </li>
          ))}
        </ul>
        {msg && <p className="small">{msg}</p>}
      </div>
      <button className="btn ghost small" onClick={() => { sessionStorage.removeItem('crowdos-editor-token'); useStore.setState({ editorToken: null, editMode: false, rightPanel: null }); }}><Lock size={12} /> Lock editor</button>
    </div>
  );
}
