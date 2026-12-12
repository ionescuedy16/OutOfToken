import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Network,
  Sparkles,
  Loader2,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Globe,
  Cpu,
  BookOpen,
  Play,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ShieldAlert,
  HelpCircle,
} from 'lucide-react';
import type { AdminRole, DeepResearchReport, FeatureBundle, RawIdea, Workspace } from '../types';
import { apiUrl } from '../services/apiBase';
import { OverflowMenu, type ContextMenuItem } from './ContextualAdminMenu';

interface IdeaGraphTabProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  actorRole: AdminRole;
  searchQuery: string;
  initialBundleId?: string | null;
  onSaveDeepResearch: (workspaceId: string, bundleId: string, report: DeepResearchReport) => void;
  onEditBundle: (workspaceId: string, bundle: FeatureBundle) => void;
  onDeleteBundle: (workspaceId: string, bundle: FeatureBundle) => void;
  onDeleteResearch: (workspaceId: string, bundle: FeatureBundle) => void;
}

type GraphNode = {
  id: string;
  kind: 'workspace' | 'bundle' | 'idea';
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  workspaceId: string;
  status?: string;
  bundle?: FeatureBundle;
  idea?: RawIdea;
  hasResearch?: boolean;
};

type GraphEdge = {
  id: string;
  from: string;
  to: string;
  kind: 'contains' | 'bundled' | 'tag';
};

function shortLabel(text: string, max = 26): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

/** Lightweight deterministic repulsion + spring relaxation so nodes & labels never collide */
function relaxLayout(nodes: GraphNode[], edges: GraphEdge[]): GraphNode[] {
  const pts = nodes.map((n) => ({ ...n }));
  const byId = new Map(pts.map((p) => [p.id, p]));
  const idealDist = (kind: GraphEdge['kind']) =>
    kind === 'contains' ? 170 : kind === 'bundled' ? 115 : 150;

  for (let iter = 0; iter < 48; iter++) {
    // Repulsion between every pair
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 0.01) {
          dx = 1;
          dy = 0.5;
          dist = 1.12;
        }
        const minGap =
          a.kind === 'workspace' || b.kind === 'workspace'
            ? 140
            : a.kind === 'bundle' || b.kind === 'bundle'
              ? 110
              : 86;
        if (dist < minGap) {
          const push = ((minGap - dist) / dist) * 0.42;
          const fx = dx * push;
          const fy = dy * push;
          if (a.kind !== 'workspace') {
            a.x -= fx;
            a.y -= fy;
          }
          if (b.kind !== 'workspace') {
            b.x += fx;
            b.y += fy;
          }
        }
      }
    }

    // Spring attraction along structural edges
    for (const e of edges) {
      if (e.kind === 'tag') continue;
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const target = idealDist(e.kind);
      const pull = ((dist - target) / dist) * 0.14;
      if (a.kind !== 'workspace') {
        a.x += dx * pull * 0.3;
        a.y += dy * pull * 0.3;
      }
      if (b.kind !== 'workspace') {
        b.x -= dx * pull;
        b.y -= dy * pull;
      }
    }
  }
  return pts;
}

export function IdeaGraphTab({
  workspaces,
  activeWorkspace,
  actorRole,
  searchQuery,
  initialBundleId,
  onSaveDeepResearch,
  onEditBundle,
  onDeleteBundle,
  onDeleteResearch,
}: IdeaGraphTabProps) {
  const [scope, setScope] = useState<string>(activeWorkspace.id);
  const [statusFilter, setStatusFilter] = useState<'all' | 'bundled' | 'pending' | 'rejected'>('all');
  const [showTagLinks, setShowTagLinks] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialBundleId ? `bundle:${activeWorkspace.id}:${initialBundleId}` : null,
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [runningBundleId, setRunningBundleId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync graph scope when user switches active workspace in the left sidebar
  useEffect(() => {
    setScope((prev) => (prev === 'all' ? 'all' : activeWorkspace.id));
    setSelectedId(null);
  }, [activeWorkspace.id]);

  // Pan / Zoom / Node drag state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  const draggingRef = useRef<
    | { mode: 'pan'; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | { mode: 'node'; nodeId: string; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | null
  >(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const visibleWorkspaces = useMemo(() => {
    if (scope === 'all') return workspaces;
    const match = workspaces.find((w) => w.id === scope);
    return match ? [match] : [activeWorkspace];
  }, [scope, workspaces, activeWorkspace]);

  const { baseNodes, edges, stats, allBundles } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const outNodes: GraphNode[] = [];
    const outEdges: GraphEdge[] = [];
    const bundleList: Array<{ ws: Workspace; bundle: FeatureBundle; nodeId: string }> = [];
    const wsCount = visibleWorkspaces.length;
    const cx = 540;
    const cy = 320;

    let totalIdeas = 0;
    let totalBundles = 0;
    let researchedBundles = 0;

    visibleWorkspaces.forEach((ws, wsIdx) => {
      const wsAngle = (wsIdx / Math.max(1, wsCount)) * Math.PI * 2 - Math.PI / 2;
      const wsRadius = wsCount === 1 ? 0 : 210;
      const wx = cx + wsRadius * Math.cos(wsAngle);
      const wy = cy + wsRadius * Math.sin(wsAngle);
      const wsNodeId = `ws:${ws.id}`;
      outNodes.push({
        id: wsNodeId,
        kind: 'workspace',
        label: ws.name,
        sublabel: `${ws.bundles.length} bundles · ${ws.ideas.length} ideas`,
        x: wx,
        y: wy,
        workspaceId: ws.id,
      });

      const bundles = ws.bundles;
      totalBundles += bundles.length;
      researchedBundles += bundles.filter((b) => Boolean(b.deepResearch)).length;

      const filteredIdeas = ws.ideas.filter((idea) => {
        if (statusFilter !== 'all' && idea.status !== statusFilter) return false;
        if (q && !idea.text.toLowerCase().includes(q) && !idea.tags.some((t) => t.toLowerCase().includes(q))) {
          return false;
        }
        return true;
      });
      totalIdeas += filteredIdeas.length;

      const bundleCoords = new Map<string, { x: number; y: number; nodeId: string }>();
      bundles.forEach((b, bIdx) => {
        const spread = wsCount === 1 ? Math.PI * 2 : (Math.PI * 1.35) / Math.max(1, wsCount);
        const startAngle = wsCount === 1 ? -Math.PI / 2 : wsAngle - spread / 2;
        const angle = startAngle + ((bIdx + 0.5) / Math.max(1, bundles.length)) * spread;
        const r = wsCount === 1 ? 185 : 145;
        const bx = wx + r * Math.cos(angle);
        const by = wy + r * Math.sin(angle);
        const bNodeId = `bundle:${ws.id}:${b.id}`;
        bundleCoords.set(b.id, { x: bx, y: by, nodeId: bNodeId });
        bundleList.push({ ws, bundle: b, nodeId: bNodeId });
        outNodes.push({
          id: bNodeId,
          kind: 'bundle',
          label: shortLabel(b.title, 26),
          sublabel: b.deepResearch ? `${b.deepResearch.sources.length} WWW sources` : `${b.sourceIdeaIds.length} ideas`,
          x: bx,
          y: by,
          workspaceId: ws.id,
          status: b.status,
          bundle: b,
          hasResearch: Boolean(b.deepResearch),
        });
        outEdges.push({ id: `e:${wsNodeId}->${bNodeId}`, from: wsNodeId, to: bNodeId, kind: 'contains' });
      });

      const unbundled = filteredIdeas.filter((i) => !i.bundleId || !bundleCoords.has(i.bundleId));
      const byBundle = new Map<string, RawIdea[]>();
      for (const idea of filteredIdeas) {
        if (idea.bundleId && bundleCoords.has(idea.bundleId)) {
          const list = byBundle.get(idea.bundleId) ?? [];
          list.push(idea);
          byBundle.set(idea.bundleId, list);
        }
      }

      byBundle.forEach((ideas, bId) => {
        const anchor = bundleCoords.get(bId)!;
        const baseAngle = Math.atan2(anchor.y - wy, anchor.x - wx);
        ideas.forEach((idea, idx) => {
          const offset = (idx - (ideas.length - 1) / 2) * 0.58;
          const dist = 115;
          const ix = anchor.x + dist * Math.cos(baseAngle + offset);
          const iy = anchor.y + dist * Math.sin(baseAngle + offset);
          const iNodeId = `idea:${ws.id}:${idea.id}`;
          outNodes.push({
            id: iNodeId,
            kind: 'idea',
            label: shortLabel(idea.text, 24),
            x: ix,
            y: iy,
            workspaceId: ws.id,
            status: idea.status,
            idea,
          });
          outEdges.push({ id: `e:${anchor.nodeId}->${iNodeId}`, from: anchor.nodeId, to: iNodeId, kind: 'bundled' });
        });
      });

      unbundled.forEach((idea, idx) => {
        const angle = wsAngle + Math.PI + (idx - (unbundled.length - 1) / 2) * 0.42;
        const r = wsCount === 1 ? 250 : 185;
        const ix = wx + r * Math.cos(angle);
        const iy = wy + r * Math.sin(angle);
        const iNodeId = `idea:${ws.id}:${idea.id}`;
        outNodes.push({
          id: iNodeId,
          kind: 'idea',
          label: shortLabel(idea.text, 24),
          x: ix,
          y: iy,
          workspaceId: ws.id,
          status: idea.status,
          idea,
        });
        outEdges.push({ id: `e:${wsNodeId}->${iNodeId}`, from: wsNodeId, to: iNodeId, kind: 'contains' });
      });
    });

    const ideaNodes = outNodes.filter((n) => n.kind === 'idea' && n.idea && n.idea.tags.length > 0);
    let tagEdges = 0;
    for (let i = 0; i < ideaNodes.length && tagEdges < 24; i++) {
      for (let j = i + 1; j < ideaNodes.length && tagEdges < 24; j++) {
        const a = ideaNodes[i].idea!;
        const b = ideaNodes[j].idea!;
        if (a.bundleId && a.bundleId === b.bundleId) continue;
        if (a.tags.some((t) => b.tags.includes(t))) {
          outEdges.push({
            id: `tag:${ideaNodes[i].id}->${ideaNodes[j].id}`,
            from: ideaNodes[i].id,
            to: ideaNodes[j].id,
            kind: 'tag',
          });
          tagEdges++;
        }
      }
    }

    const relaxed = relaxLayout(outNodes, outEdges);
    return {
      baseNodes: relaxed,
      edges: outEdges,
      stats: { totalIdeas, totalBundles, researchedBundles },
      allBundles: bundleList,
    };
  }, [visibleWorkspaces, statusFilter, searchQuery]);

  // Reset drag overrides when scope/filter changes
  useEffect(() => {
    setDragPositions({});
  }, [scope, statusFilter]);

  const nodes = useMemo(
    () =>
      baseNodes.map((n) =>
        dragPositions[n.id] ? { ...n, x: dragPositions[n.id].x, y: dragPositions[n.id].y } : n,
      ),
    [baseNodes, dragPositions],
  );

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? (nodeMap.get(selectedId) ?? null) : null;
  const focusId = hoveredId ?? selectedNode?.id ?? null;

  const connectedIds = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>([focusId]);
    for (const e of edges) {
      if (e.kind === 'tag' && !showTagLinks) continue;
      if (e.from === focusId) set.add(e.to);
      if (e.to === focusId) set.add(e.from);
    }
    return set;
  }, [focusId, edges, showTagLinks]);

  const selectedWorkspace = selectedNode
    ? workspaces.find((w) => w.id === selectedNode.workspaceId) ?? activeWorkspace
    : activeWorkspace;

  const selectedBundle: FeatureBundle | null = useMemo(() => {
    if (!selectedNode) return null;
    if (selectedNode.kind === 'bundle' && selectedNode.bundle) return selectedNode.bundle;
    if (selectedNode.kind === 'idea' && selectedNode.idea?.bundleId) {
      return selectedWorkspace.bundles.find((b) => b.id === selectedNode.idea!.bundleId) ?? null;
    }
    return null;
  }, [selectedNode, selectedWorkspace]);

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragPositions({});
  }

  function centerOnNode(nodeId: string) {
    setSelectedId(nodeId);
    const n = nodeMap.get(nodeId);
    if (n) {
      setPan({ x: 540 - n.x * zoom, y: 320 - n.y * zoom });
    }
  }

  function handleSvgPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if ((e.target as Element).closest('[data-node-id]')) return;
    draggingRef.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleNodePointerDown(e: React.PointerEvent<SVGGElement>, node: GraphNode) {
    e.stopPropagation();
    setSelectedId(node.id);
    draggingRef.current = {
      mode: 'node',
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  }

  function handleSvgPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const drag = draggingRef.current;
    if (!drag || !svgRef.current) return;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    const rect = svgRef.current.getBoundingClientRect();
    const scaleX = 1080 / Math.max(1, rect.width);
    const scaleY = 640 / Math.max(1, rect.height);
    const dx = (e.clientX - drag.startX) * scaleX;
    const dy = (e.clientY - drag.startY) * scaleY;
    if (drag.mode === 'pan') {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else {
      setDragPositions((prev) => ({
        ...prev,
        [drag.nodeId]: { x: drag.origX + dx / zoom, y: drag.origY + dy / zoom },
      }));
    }
  }

  function handleSvgPointerUp() {
    const drag = draggingRef.current;
    if (drag && drag.mode === 'pan' && !drag.moved) {
      setSelectedId(null);
      setHoveredId(null);
    }
    draggingRef.current = null;
  }

  function handleWheel(e: React.WheelEvent<SVGSVGElement>) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.45, Math.min(2.4, Number((z * factor).toFixed(2)))));
  }

  async function runDeepResearchForBundle(ws: Workspace, bundle: FeatureBundle) {
    setRunningBundleId(bundle.id);
    setError(null);
    try {
      const bundledIdeas = ws.ideas
        .filter((i) => i.bundleId === bundle.id || bundle.sourceIdeaIds.includes(i.id))
        .map((i) => i.text);
      const res = await fetch(apiUrl('/api/ai/deep-research'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bundleId: bundle.id,
          bundleTitle: bundle.title,
          bundleSummary: bundle.summary,
          domain: ws.domain,
          workspaceName: ws.name,
          techStack: ws.techStack,
          ideas: bundledIdeas,
        }),
      });
      const data = (await res.json()) as { report?: DeepResearchReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Deep research failed');
      }
      onSaveDeepResearch(ws.id, bundle.id, data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep research failed');
    } finally {
      setRunningBundleId(null);
    }
  }

  async function runAllBundledResearch() {
    setBatchRunning(true);
    setError(null);
    try {
      for (const ws of visibleWorkspaces) {
        for (const bundle of ws.bundles) {
          if (!bundle.deepResearch) {
            await runDeepResearchForBundle(ws, bundle);
          }
        }
      }
    } finally {
      setBatchRunning(false);
    }
  }

  const visibleEdges = showTagLinks ? edges : edges.filter((e) => e.kind !== 'tag');

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E3DC] bg-[#FAF9F6] px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-[#141414]">
            <Network className="h-4 w-4" />
            <span className="text-sm font-semibold">Database Idea Graph & WWW Deep Research</span>
          </div>
          <span className="rounded-full border border-[#E5E3DC] bg-white px-2.5 py-0.5 text-xs text-[#555]">
            {stats.totalIdeas} ideas · {stats.totalBundles} bundles · {stats.researchedBundles}/{stats.totalBundles} researched
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Graph workspace scope"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setSelectedId(null);
            }}
            className="rounded-lg border border-[#E5E3DC] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141414]"
          >
            <option value="all">All DB Workspaces ({workspaces.length})</option>
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}{ws.id === activeWorkspace.id ? ' (Current)' : ''}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="rounded-lg border border-[#E5E3DC] bg-white px-2.5 py-1.5 text-xs text-[#141414]"
          >
            <option value="all">All statuses</option>
            <option value="bundled">Bundled</option>
            <option value="pending">Pending</option>
            <option value="rejected">Rejected</option>
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E5E3DC] bg-white px-2.5 py-1.5 text-xs text-[#444]">
            <input
              type="checkbox"
              checked={showTagLinks}
              onChange={(e) => setShowTagLinks(e.target.checked)}
              className="accent-[#141414]"
            />
            Tag links
          </label>

          <button
            type="button"
            disabled={batchRunning || runningBundleId !== null}
            onClick={() => void runAllBundledResearch()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2a] disabled:opacity-50"
          >
            {batchRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Deep Research All Bundled
          </button>
        </div>
      </div>

      {/* Quick-jump Bundle Strip */}
      {allBundles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-wider text-[#666]">Jump to Bundle:</span>
          {allBundles.map(({ bundle, nodeId }) => {
            const isSel = selectedNode?.id === nodeId;
            return (
              <button
                key={nodeId}
                type="button"
                onClick={() => centerOnNode(nodeId)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                  isSel
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[#E5E3DC] bg-white text-[#222] hover:border-[#141414]'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${bundle.deepResearch ? 'bg-teal-500' : 'bg-blue-500'}`}
                />
                <span>{shortLabel(bundle.title, 30)}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Split: Interactive Pan/Zoom/Drag Graph + Deep Research Inspector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Interactive Canvas */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-[#E5E3DC] bg-[#FCFCFA] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#666]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#141414]" /> Workspace</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#0F766E]" /> Researched Bundle</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#2563EB]" /> Bundle</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#16A34A]" /> Bundled Idea</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" /> Pending</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" /> Rejected</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z * 1.15).toFixed(2))))}
                className="rounded border border-[#E5E3DC] bg-white p-1 text-[#333] hover:bg-[#F5F4EF]"
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.45, Number((z * 0.87).toFixed(2))))}
                className="rounded border border-[#E5E3DC] bg-white p-1 text-[#333] hover:bg-[#F5F4EF]"
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetView}
                className="inline-flex items-center gap-1 rounded border border-[#E5E3DC] bg-white px-2 py-1 text-[11px] text-[#333] hover:bg-[#F5F4EF]"
                title="Reset pan, zoom & positions"
              >
                <RotateCcw className="h-3 w-3" /> {Math.round(zoom * 100)}%
              </button>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-lg border border-[#ECEAE3] bg-white">
            <svg
              ref={svgRef}
              viewBox="0 0 1080 640"
              className="h-[580px] w-full cursor-default select-none"
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
              onWheel={handleWheel}
            >
              <defs>
                <pattern id="bf-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="2" cy="2" r="1" fill="#E5E3DC" />
                </pattern>
                <filter id="bf-shadow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="1" stdDeviation="2" floodColor="#141414" floodOpacity="0.12" />
                </filter>
              </defs>

              <rect width="1080" height="640" fill="url(#bf-dot-grid)" />

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Curved Bézier Edges */}
                {visibleEdges.map((edge) => {
                  const a = nodeMap.get(edge.from);
                  const b = nodeMap.get(edge.to);
                  if (!a || !b) return null;
                  const isHighlighted =
                    !connectedIds || (connectedIds.has(edge.from) && connectedIds.has(edge.to));
                  const mx = (a.x + b.x) / 2;
                  const my = (a.y + b.y) / 2;
                  const dx = b.x - a.x;
                  const dy = b.y - a.y;
                  const curve = edge.kind === 'tag' ? 0.18 : 0.08;
                  const cxp = mx - dy * curve;
                  const cyp = my + dx * curve;

                  return (
                    <path
                      key={edge.id}
                      d={`M ${a.x} ${a.y} Q ${cxp} ${cyp} ${b.x} ${b.y}`}
                      fill="none"
                      stroke={
                        edge.kind === 'tag'
                          ? '#94A3B8'
                          : isHighlighted
                            ? edge.kind === 'bundled'
                              ? '#0F766E'
                              : '#141414'
                            : '#D6D3C9'
                      }
                      strokeWidth={
                        edge.kind === 'tag'
                          ? 1.1
                          : isHighlighted
                            ? 2.1
                            : 1.2
                      }
                      strokeDasharray={edge.kind === 'tag' ? '5 4' : undefined}
                      opacity={isHighlighted ? (edge.kind === 'tag' ? 0.75 : 0.9) : 0.22}
                    />
                  );
                })}

                {/* Draggable Nodes with Pill Labels */}
                {nodes.map((node) => {
                  const isSel = selectedNode?.id === node.id;
                  const isDimmed = connectedIds !== null && !connectedIds.has(node.id);
                  const radius = node.kind === 'workspace' ? 20 : node.kind === 'bundle' ? 14 : 9;
                  const fill =
                    node.kind === 'workspace'
                      ? '#141414'
                      : node.kind === 'bundle'
                        ? node.hasResearch
                          ? '#0F766E'
                          : '#2563EB'
                        : node.status === 'bundled'
                          ? '#16A34A'
                          : node.status === 'pending'
                            ? '#D97706'
                            : '#DC2626';

                  const pillWidth = Math.max(74, Math.min(180, node.label.length * 6.2 + 16));

                  return (
                    <g
                      key={node.id}
                      data-node-id={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onMouseEnter={() => setHoveredId(node.id)}
                      onMouseLeave={() => setHoveredId((cur) => (cur === node.id ? null : cur))}
                      className="cursor-pointer"
                      style={{ opacity: isDimmed ? 0.28 : 1, transition: 'opacity 140ms ease' }}
                    >
                      {isSel && (
                        <circle
                          r={radius + 6}
                          fill="none"
                          stroke="#141414"
                          strokeWidth={2}
                          strokeDasharray="3 2"
                        />
                      )}
                      {node.kind === 'bundle' && node.hasResearch && (
                        <circle r={radius + 3.5} fill="none" stroke="#14B8A6" strokeWidth={1.6} opacity={0.75} />
                      )}
                      <circle r={radius} fill={fill} stroke="#FFFFFF" strokeWidth={2.2} filter="url(#bf-shadow)" />

                      {/* Node glyph text */}
                      <text
                        y={3.5}
                        textAnchor="middle"
                        className="fill-white text-[9px] font-bold pointer-events-none"
                      >
                        {node.kind === 'workspace' ? 'WS' : node.kind === 'bundle' ? 'B' : ''}
                      </text>

                      {/* Clean pill label */}
                      <g transform={`translate(0, ${radius + 14})`}>
                        <rect
                          x={-pillWidth / 2}
                          y={-9}
                          width={pillWidth}
                          height={node.sublabel ? 25 : 16}
                          rx={5}
                          fill={isSel ? '#141414' : '#FFFFFF'}
                          fillOpacity={0.94}
                          stroke={isSel ? '#141414' : '#E5E3DC'}
                          strokeWidth={1}
                        />
                        <text
                          y={2}
                          textAnchor="middle"
                          className={`text-[9.5px] font-medium pointer-events-none ${
                            isSel ? 'fill-white' : 'fill-[#1F1F1F]'
                          }`}
                        >
                          {node.label}
                        </text>
                        {node.sublabel && (
                          <text
                            y={12}
                            textAnchor="middle"
                            className={`text-[8px] pointer-events-none ${
                              isSel ? 'fill-[#D4D4D4]' : 'fill-[#777]'
                            }`}
                          >
                            {node.sublabel}
                          </text>
                        )}
                      </g>
                    </g>
                  );
                })}
              </g>
            </svg>
            <div className="pointer-events-none absolute bottom-2 left-3 rounded bg-white/90 px-2 py-0.5 text-[10px] text-[#666] border border-[#ECEAE3]">
              Scroll to zoom · Drag canvas to pan · Drag any node to rearrange
            </div>
          </div>
        </div>

        {/* Right Inspector & WWW Deep Research Panel */}
        <div className="xl:col-span-5 flex flex-col gap-4 rounded-xl border border-[#E5E3DC] bg-white p-4">
          {selectedBundle ? (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-[#ECEAE3] pb-3">
                <div>
                  <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-[#666]">
                    <Layers className="h-3.5 w-3.5" />
                    <span>{selectedWorkspace.name} · Bundled Feature</span>
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-[#141414]">{selectedBundle.title}</h3>
                  <p className="mt-1 text-xs text-[#555]">{selectedBundle.summary}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={runningBundleId !== null || batchRunning}
                    onClick={() => void runDeepResearchForBundle(selectedWorkspace, selectedBundle)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0d625c] disabled:opacity-50"
                  >
                    {runningBundleId === selectedBundle.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {selectedBundle.deepResearch ? 'Re-run WWW Research' : 'Run Deep Research'}
                  </button>
                  <OverflowMenu
                    label={`Actions for ${selectedBundle.title}`}
                    items={(() => {
                      const isSuper = actorRole.kind === 'admin';
                      const items: ContextMenuItem[] = [];
                      if (isSuper || actorRole.kind === 'departmentAdmin') {
                        items.push({ label: 'Rename / Edit bundle', onClick: () => onEditBundle(selectedWorkspace.id, selectedBundle) });
                      }
                      if (selectedBundle.deepResearch && isSuper) {
                        items.push({ label: 'Delete Deep Research', onClick: () => onDeleteResearch(selectedWorkspace.id, selectedBundle), danger: true, dividerBefore: items.length > 0 });
                      }
                      if (isSuper) {
                        items.push({ label: 'Delete bundle', onClick: () => onDeleteBundle(selectedWorkspace.id, selectedBundle), danger: true, dividerBefore: !selectedBundle.deepResearch && items.length > 0 });
                      }
                      return items;
                    })()}
                  />
                </div>
              </div>

              {/* Ideas inside this bundle */}
              <div>
                <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                  Bundled Ideas ({selectedBundle.sourceIdeaIds.length})
                </h4>
                <ul className="space-y-1">
                  {selectedWorkspace.ideas
                    .filter((i) => i.bundleId === selectedBundle.id || selectedBundle.sourceIdeaIds.includes(i.id))
                    .map((idea) => (
                      <li key={idea.id} className="rounded-md border border-[#ECEAE3] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#222]">
                        {idea.text}
                      </li>
                    ))}
                </ul>
              </div>

              {/* Deep Research Report */}
              {selectedBundle.deepResearch ? (
                <div className="space-y-3 overflow-y-auto max-h-[430px] pr-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="h-4 w-4 text-teal-700" />
                      Deep Research ({selectedBundle.deepResearch.sources.length} WWW &amp; OSS Sources)
                    </span>
                    <span className="text-[11px] opacity-80">{selectedBundle.deepResearch.engineUsed}</span>
                  </div>

                  <div>
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#666]">Executive Verdict</h4>
                    <p className="mt-1 text-xs leading-relaxed text-[#222]">{selectedBundle.deepResearch.executiveVerdict}</p>
                  </div>

                  <div>
                    <h4 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                      <Cpu className="h-3.5 w-3.5" /> Architecture Recommendations
                    </h4>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#222]">
                      {selectedBundle.deepResearch.architectureRecommendations.map((rec, idx) => (
                        <li key={idx}>{rec}</li>
                      ))}
                    </ul>
                  </div>

                  {selectedBundle.deepResearch.risksAndTradeoffs.length > 0 && (
                    <div>
                      <h4 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                        <ShieldAlert className="h-3.5 w-3.5" /> Risks &amp; Trade-offs
                      </h4>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#222]">
                        {selectedBundle.deepResearch.risksAndTradeoffs.map((risk, idx) => (
                          <li key={idx}>{risk}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h4 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                      <BookOpen className="h-3.5 w-3.5" /> Evidence-Backed Claims ({selectedBundle.deepResearch.evidenceClaims.length})
                    </h4>
                    <div className="mt-1 space-y-1.5">
                      {selectedBundle.deepResearch.evidenceClaims.map((c, idx) => (
                        <div key={idx} className="rounded-md border border-[#ECEAE3] p-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#141414]">{c.claim}</span>
                            <span className="shrink-0 rounded bg-[#F1F0EA] px-1.5 py-0.5 text-[10px] uppercase">{c.confidence}</span>
                          </div>
                          {c.sourceUrls.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-2">
                              {c.sourceUrls.map((u, uIdx) => (
                                <a key={uIdx} href={u} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-teal-700 hover:underline">
                                  Source {uIdx + 1} <ExternalLink className="h-3 w-3" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {selectedBundle.deepResearch.openQuestions.length > 0 && (
                    <div>
                      <h4 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                        <HelpCircle className="h-3.5 w-3.5" /> Open Questions
                      </h4>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#555]">
                        {selectedBundle.deepResearch.openQuestions.map((q, idx) => (
                          <li key={idx}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h4 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                      <Globe className="h-3.5 w-3.5" /> Live Retrieved Sources ({selectedBundle.deepResearch.sources.length})
                    </h4>
                    <div className="mt-1 space-y-1">
                      {selectedBundle.deepResearch.sources.map((s) => (
                        <a
                          key={s.id}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="block rounded-md border border-[#ECEAE3] px-2.5 py-1.5 text-xs hover:bg-[#FAF9F6]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#141414]">{s.title}</span>
                            <span className="shrink-0 rounded bg-[#F1F0EA] px-1.5 py-0.5 text-[10px] text-[#444]">
                              {s.provider}
                            </span>
                          </div>
                          {s.venue && <div className="mt-0.5 text-[10px] text-[#777]">{s.venue} {s.publishedAt ? `· ${s.publishedAt}` : ''}</div>}
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-[#D6D3C9] bg-[#FAF9F6] p-5 text-center">
                  <Sparkles className="mx-auto h-6 w-6 text-[#0F766E]" />
                  <p className="mt-2 text-xs font-medium text-[#141414]">No Deep Research run yet for this bundle</p>
                  <p className="mt-1 text-[11px] text-[#666]">
                    Click <strong>Run Deep Research</strong> to search the live <strong>WWW</strong>, <strong>Hacker News</strong>, <strong>Wikipedia</strong>, <strong>GitHub</strong>, <strong>OpenAlex</strong> &amp; <strong>Crossref</strong> and synthesize findings with Qwen 3.5 (Unsloth).
                  </p>
                </div>
              )}
            </>
          ) : selectedNode?.idea ? (
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#666]">
                {selectedWorkspace.name} · {selectedNode.idea.status} idea
              </div>
              <p className="text-sm font-medium text-[#141414]">{selectedNode.idea.text}</p>
              <p className="text-xs text-[#555]">{selectedNode.idea.aiReasoning}</p>
              <div className="flex flex-wrap gap-1.5">
                {selectedNode.idea.tags.map((t) => (
                  <span key={t} className="rounded-full border border-[#E5E3DC] bg-[#FAF9F6] px-2 py-0.5 text-[11px] text-[#444]">
                    #{t}
                  </span>
                ))}
              </div>
              <p className="text-xs text-[#666]">
                Select any <strong>Bundle</strong> node on the graph to run or inspect its WWW Deep Research report.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#666]">Select a bundle or idea node in the graph to inspect details.</p>
          )}
        </div>
      </div>
    </div>
  );
}
