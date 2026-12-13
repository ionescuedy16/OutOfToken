/**
 * Client-side crowd agent controller.
 *
 * The CROWDOS backend is the single source of truth for crowd distribution: it returns
 * per-minute zone occupancy and in-transit counts. This controller maintains a FIXED pool of
 * K representative agents (1 agent ~= population / K attendees) and, every simulated minute,
 * reconciles agent-to-zone assignments with the backend counts (largest-remainder allocation,
 * so totals are conserved). Agents that change zone walk along the pedestrian graph.
 * Nothing here creates or removes attendees; it only samples the simulated population.
 */
import { footprints, stagePoint } from './footprints';
import { bbox, pointInPolygon, w } from './geo';
import { hashString, mulberry32 } from './rng';
import type { LayoutDoc, Px, SimResult } from './types';

const MAXR = 40;
export const GRID_CELL = 3; // metres
export const GRID_X0 = -260, GRID_Z0 = -290, GRID_W = 190, GRID_H = 175; // covers venue + camping

export const AGENT_HIDDEN = 0, AGENT_ROUTE = 1, AGENT_WANDER = 2, AGENT_IDLE = 3;

export class CrowdController {
  readonly K: number;
  // graph
  nodeIds: string[] = [];
  nx!: Float32Array; nz!: Float32Array;
  nDist!: Float32Array; nNext!: Int16Array;
  edgeWidth = new Map<number, number>();
  // zones (simulation order)
  zoneIds: string[] = [];
  zoneConn: number[][] = [];
  zoneSpots: Float32Array[] = [];
  zoneStage: ([number, number] | null)[] = [];
  zoneCat: string[] = [];
  zoneDist!: Float32Array;
  zoneValid: boolean[] = [];
  entranceNodes: number[] = [];
  entranceWeights: number[] = [];
  // agents
  px: Float32Array; pz: Float32Array; heading: Float32Array;
  speed: Float32Array; lane: Float32Array;
  zone: Int16Array; mode: Uint8Array;
  route: Int16Array; routeLen: Uint8Array; routeIdx: Uint8Array;
  fx: Float32Array; fz: Float32Array; idle: Float32Array;
  exiting: Uint8Array;
  rng: () => number;
  // spatial grid (agent counts per cell)
  grid = new Uint16Array(GRID_W * GRID_H);
  // O(K) spatial hash for non-overlapping agent separation
  private sepHead = new Int32Array(GRID_W * GRID_H);
  private sepNext: Int32Array;
  private zoneBox: Float32Array = new Float32Array(0);
  lastStep = -1;
  lastSimKey = '';
  ratio = 1;
  activeCount = 0;
  walkingCount = 0;

  constructor(K: number, seed = 1) {
    this.K = K;
    this.px = new Float32Array(K); this.pz = new Float32Array(K); this.heading = new Float32Array(K);
    this.speed = new Float32Array(K); this.lane = new Float32Array(K);
    this.zone = new Int16Array(K).fill(-1); this.mode = new Uint8Array(K);
    this.route = new Int16Array(K * MAXR); this.routeLen = new Uint8Array(K); this.routeIdx = new Uint8Array(K);
    this.fx = new Float32Array(K); this.fz = new Float32Array(K); this.idle = new Float32Array(K);
    this.exiting = new Uint8Array(K);
    this.sepNext = new Int32Array(K);
    this.rng = mulberry32(seed);
    for (let i = 0; i < K; i++) {
      this.speed[i] = 0.9 + this.rng() * 0.6; // m/s, ESTIMATED walking speed spread
      this.lane[i] = this.rng() * 2 - 1;
    }
  }

  setVenue(layout: LayoutDoc, sim: SimResult) {
    const pw = layout.pathways;
    this.nodeIds = pw.nodes.map((n) => n.id);
    const n = this.nodeIds.length;
    const idx = new Map(this.nodeIds.map((id, i) => [id, i]));
    this.nx = new Float32Array(n); this.nz = new Float32Array(n);
    pw.nodes.forEach((nd, i) => { const [x, z] = w(nd.p); this.nx[i] = x; this.nz[i] = z; });
    // Floyd–Warshall (n is small)
    const D = new Float32Array(n * n).fill(Infinity);
    const NX = new Int16Array(n * n).fill(-1);
    for (let i = 0; i < n; i++) { D[i * n + i] = 0; NX[i * n + i] = i; }
    this.edgeWidth.clear();
    for (const e of pw.edges) {
      const a = idx.get(e[0]), b = idx.get(e[1]);
      if (a === undefined || b === undefined || a === b) continue;
      const d = Math.hypot(this.nx[a] - this.nx[b], this.nz[a] - this.nz[b]);
      if (d < D[a * n + b]) { D[a * n + b] = d; D[b * n + a] = d; NX[a * n + b] = b; NX[b * n + a] = a; }
      this.edgeWidth.set(a * n + b, e[2]); this.edgeWidth.set(b * n + a, e[2]);
    }
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++) {
        const dik = D[i * n + k];
        if (dik === Infinity) continue;
        for (let j = 0; j < n; j++) {
          const v = dik + D[k * n + j];
          if (v < D[i * n + j]) { D[i * n + j] = v; NX[i * n + j] = NX[i * n + k]; }
        }
      }
    this.nDist = D; this.nNext = NX;

    // zones in simulation order
    const byId = new Map(layout.zones.map((z) => [z.id, z]));
    this.zoneIds = sim.zones.map((z) => z.id);
    this.zoneConn = []; this.zoneSpots = []; this.zoneStage = []; this.zoneCat = []; this.zoneValid = [];
    this.entranceNodes = []; this.entranceWeights = [];
    this.zoneBox = new Float32Array(sim.zones.length * 4);
    for (let zIdx = 0; zIdx < sim.zones.length; zIdx++) {
      const sz = sim.zones[zIdx];
      const z = byId.get(sz.id);
      const conns = (z?.connectors ?? []).map((c) => idx.get(c)).filter((v): v is number => v !== undefined);
      this.zoneConn.push(conns);
      this.zoneCat.push(sz.category);
      this.zoneValid.push(!!z && conns.length > 0 && z.polygon.length >= 3);
      if (!z) { this.zoneSpots.push(new Float32Array(0)); this.zoneStage.push(null); continue; }
      const sp = stagePoint(z);
      this.zoneStage.push(sp ? w(sp) : null);
      const wpoly = z.polygon.map((p) => w(p));
      const bb = bbox(wpoly);
      this.zoneBox[zIdx * 4] = bb.x0;
      this.zoneBox[zIdx * 4 + 1] = bb.x1;
      this.zoneBox[zIdx * 4 + 2] = bb.y0;
      this.zoneBox[zIdx * 4 + 3] = bb.y1;
      const spotCount = sz.category === 'stage' || sz.category === 'promenade' ? 512 : 256;
      this.zoneSpots.push(sampleSpots(z.polygon, footprints(z), sp, hashString(z.id), spotCount));
      if (sz.category === 'entrance' && conns.length) {
        this.entranceNodes.push(conns[0]);
        this.entranceWeights.push(sim.params.entranceWeights?.[sz.id] ?? 1);
      }
    }
    const Z = this.zoneIds.length;
    this.zoneDist = new Float32Array(Z * Z);
    for (let a = 0; a < Z; a++)
      for (let b = 0; b < Z; b++) {
        let best = Infinity;
        for (const ca of this.zoneConn[a]) for (const cb of this.zoneConn[b]) best = Math.min(best, D[ca * n + cb]);
        this.zoneDist[a * Z + b] = best === Infinity ? 1e6 : best;
      }
    this.lastStep = -1;
  }

  private nearestNode(x: number, z: number, candidates?: number[]) {
    let best = -1, bd = Infinity;
    const list = candidates && candidates.length ? candidates : null;
    const n = list ? list.length : this.nodeIds.length;
    for (let k = 0; k < n; k++) {
      const i = list ? list[k] : k;
      const d = (this.nx[i] - x) ** 2 + (this.nz[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  private pickSpot(zi: number, i: number) {
    const s = this.zoneSpots[zi];
    if (!s.length) return;
    const total = s.length / 2;
    // Spread agents across unique slots via prime-stepped index + random offset to avoid clumping
    const k = (((i * 37 + Math.floor(this.rng() * total)) % total) + total) % total;
    const jitter = 2.4;
    this.fx[i] = s[k * 2] + (this.rng() - 0.5) * jitter;
    this.fz[i] = s[k * 2 + 1] + (this.rng() - 0.5) * jitter;
  }

  /** Fast O(K) spatial-hash repulsion so agents never stack or overlap each other. */
  private separateAgents(passes = 1, minDist = 1.65) {
    const K = this.K;
    const head = this.sepHead;
    const next = this.sepNext;
    const minDistSq = minDist * minDist;
    for (let pass = 0; pass < passes; pass++) {
      head.fill(-1);
      for (let i = 0; i < K; i++) {
        if (this.mode[i] === AGENT_HIDDEN) continue;
        const gx = Math.floor((this.px[i] - GRID_X0) / GRID_CELL);
        const gz = Math.floor((this.pz[i] - GRID_Z0) / GRID_CELL);
        if (gx < 0 || gz < 0 || gx >= GRID_W || gz >= GRID_H) continue;
        const cell = gz * GRID_W + gx;
        next[i] = head[cell];
        head[cell] = i;
      }
      for (let i = 0; i < K; i++) {
        if (this.mode[i] === AGENT_HIDDEN) continue;
        const gx = Math.floor((this.px[i] - GRID_X0) / GRID_CELL);
        const gz = Math.floor((this.pz[i] - GRID_Z0) / GRID_CELL);
        if (gx < 0 || gz < 0 || gx >= GRID_W || gz >= GRID_H) continue;
        let pushX = 0;
        let pushZ = 0;
        let hits = 0;
        const x0 = Math.max(0, gx - 1), x1 = Math.min(GRID_W - 1, gx + 1);
        const z0 = Math.max(0, gz - 1), z1 = Math.min(GRID_H - 1, gz + 1);
        for (let cz = z0; cz <= z1; cz++) {
          for (let cx = x0; cx <= x1; cx++) {
            let j = head[cz * GRID_W + cx];
            while (j !== -1) {
              if (j !== i) {
                const dx = this.px[i] - this.px[j];
                const dz = this.pz[i] - this.pz[j];
                const d2 = dx * dx + dz * dz;
                if (d2 < minDistSq) {
                  if (d2 < 1e-4) {
                    const ang = ((i * 2.399963) % (Math.PI * 2));
                    pushX += Math.cos(ang) * minDist * 0.5;
                    pushZ += Math.sin(ang) * minDist * 0.5;
                  } else {
                    const d = Math.sqrt(d2);
                    const overlap = (minDist - d) * 0.52;
                    pushX += (dx / d) * overlap;
                    pushZ += (dz / d) * overlap;
                  }
                  if (++hits >= 12) break;
                }
              }
              j = next[j];
            }
            if (hits >= 12) break;
          }
          if (hits >= 12) break;
        }
        if (hits > 0) {
          let nx = this.px[i] + Math.max(-1.2, Math.min(1.2, pushX));
          let nz = this.pz[i] + Math.max(-1.2, Math.min(1.2, pushZ));
          const zi = this.zone[i];
          if (zi >= 0 && this.mode[i] === AGENT_IDLE && this.zoneBox.length >= (zi + 1) * 4) {
            const b0 = zi * 4;
            nx = Math.max(this.zoneBox[b0] + 1, Math.min(this.zoneBox[b0 + 1] - 1, nx));
            nz = Math.max(this.zoneBox[b0 + 2] + 1, Math.min(this.zoneBox[b0 + 3] - 1, nz));
            const st = this.zoneStage[zi];
            if (st) {
              const sdx = nx - st[0], sdz = nz - st[1];
              const sd = Math.hypot(sdx, sdz);
              if (sd > 0.01 && sd < 9.5) {
                nx = st[0] + (sdx / sd) * 9.5;
                nz = st[1] + (sdz / sd) * 9.5;
              }
            }
          }
          this.px[i] = nx;
          this.pz[i] = nz;
        }
      }
    }
  }

  /** Build a node route from the agent's position to zone zi (or to an exit node when zi < 0). */
  private routeTo(i: number, zi: number, exitNode = -1) {
    const n = this.nodeIds.length;
    const cur = this.zone[i];
    const start = this.nearestNode(this.px[i], this.pz[i], cur >= 0 ? this.zoneConn[cur] : undefined);
    let goal = exitNode;
    if (zi >= 0) {
      let bd = Infinity;
      for (const c of this.zoneConn[zi]) { const d = this.nDist[start * n + c]; if (d < bd) { bd = d; goal = c; } }
      this.pickSpot(zi, i);
    } else {
      this.fx[i] = this.nx[goal]; this.fz[i] = this.nz[goal];
    }
    let len = 0, u = start;
    if (start >= 0 && goal >= 0 && this.nDist[start * n + goal] < Infinity) {
      this.route[i * MAXR + len++] = u;
      while (u !== goal && len < MAXR) { u = this.nNext[u * n + goal]; if (u < 0) break; this.route[i * MAXR + len++] = u; }
    }
    this.routeLen[i] = len; this.routeIdx[i] = 0;
    this.mode[i] = AGENT_ROUTE;
  }

  private nearestExit(i: number) {
    const n = this.nodeIds.length;
    const s = this.nearestNode(this.px[i], this.pz[i], this.zone[i] >= 0 ? this.zoneConn[this.zone[i]] : undefined);
    let best = this.entranceNodes[0], bd = Infinity;
    for (const e of this.entranceNodes) { const d = this.nDist[s * n + e]; if (d < bd) { bd = d; best = e; } }
    return best;
  }

  private spawnAt(i: number) {
    const tot = this.entranceWeights.reduce((a, b) => a + b, 0) || 1;
    let r = this.rng() * tot, k = 0;
    while (k < this.entranceWeights.length - 1 && r > this.entranceWeights[k]) { r -= this.entranceWeights[k]; k++; }
    const node = this.entranceNodes[k] ?? 0;
    this.px[i] = this.nx[node] + (this.rng() - 0.5) * 4;
    this.pz[i] = this.nz[node] + (this.rng() - 0.5) * 4;
  }

  /** Desired agent count per zone for step t (largest-remainder, conserves the sampled total). */
  private desired(sim: SimResult, step: number) {
    const Z = this.zoneIds.length;
    const occ = sim.frames.occ[step], tt = sim.frames.transitTo[step];
    const raw = new Float64Array(Z);
    let sum = 0;
    for (let j = 0; j < Z; j++) { raw[j] = this.zoneValid[j] ? occ[j] + tt[j] : 0; sum += raw[j]; }
    const target = Math.min(this.K, Math.round(sum / this.ratio));
    const out = new Int32Array(Z);
    if (sum <= 0 || target <= 0) return out;
    const fr: [number, number][] = [];
    let used = 0;
    for (let j = 0; j < Z; j++) {
      const v = (raw[j] / sum) * target;
      out[j] = Math.floor(v); used += out[j];
      fr.push([v - out[j], j]);
    }
    fr.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; k < target - used; k++) out[fr[k % fr.length][1]]++;
    return out;
  }

  reconcile(sim: SimResult, t: number, simKey: string) {
    const step = Math.max(0, Math.min(sim.steps - 1, Math.floor(t)));
    const keyChanged = simKey !== this.lastSimKey;
    if (!keyChanged && step === this.lastStep) return;
    this.ratio = sim.params.population / this.K;
    const hard = keyChanged || this.lastStep < 0 || step < this.lastStep || step - this.lastStep > 4;
    this.lastSimKey = simKey;
    this.lastStep = step;
    const Z = this.zoneIds.length;
    const want = this.desired(sim, step);
    const K = this.K;

    if (hard) {
      let i = 0;
      const tt = sim.frames.transitTo[step], occ = sim.frames.occ[step];
      for (let j = 0; j < Z; j++) {
        const transitShare = occ[j] + tt[j] > 0 ? tt[j] / (occ[j] + tt[j]) : 0;
        for (let c = 0; c < want[j] && i < K; c++, i++) {
          this.zone[i] = j; this.exiting[i] = 0;
          const s = this.zoneSpots[j];
          const total = Math.max(1, s.length / 2);
          const slotIdx = (c * 13 + Math.floor(this.rng() * 5)) % total;
          const k = slotIdx * 2;
          this.px[i] = s[k] + (this.rng() - 0.5) * 2.2; this.pz[i] = s[k + 1] + (this.rng() - 0.5) * 2.2;
          if (this.rng() < transitShare && this.zoneConn.length) {
            // place in-transit agents on a nearby graph node, walking in
            const other = Math.floor(this.rng() * Z);
            const c0 = this.zoneConn[other][0];
            if (c0 !== undefined && this.zoneValid[other]) {
              const f = this.rng();
              this.px[i] = this.nx[c0] * (1 - f) + this.px[i] * f; this.pz[i] = this.nz[c0] * (1 - f) + this.pz[i] * f;
              this.zone[i] = other; this.routeTo(i, j); this.zone[i] = j;
              continue;
            }
          }
          this.fx[i] = this.px[i]; this.fz[i] = this.pz[i];
          this.mode[i] = AGENT_IDLE; this.idle[i] = this.rng() * 120;
        }
      }
      for (; i < K; i++) { this.zone[i] = -1; this.mode[i] = AGENT_HIDDEN; this.exiting[i] = 0; }
      this.separateAgents(4, 1.75);
      this.count();
      return;
    }

    // --- incremental reconciliation ---
    const have = new Int32Array(Z);
    const members: number[][] = Array.from({ length: Z }, () => []);
    const hidden: number[] = [];
    for (let i = 0; i < K; i++) {
      const z = this.zone[i];
      if (z >= 0) { have[z]++; members[z].push(i); }
      else if (this.mode[i] === AGENT_HIDDEN) hidden.push(i);
    }
    // release surplus (prefer idle agents, deterministic order)
    const free: { i: number; from: number }[] = [];
    for (let j = 0; j < Z; j++) {
      let extra = have[j] - want[j];
      if (extra <= 0) continue;
      const list = members[j];
      list.sort((a, b) => (this.mode[b] === AGENT_IDLE ? 1 : 0) - (this.mode[a] === AGENT_IDLE ? 1 : 0) || a - b);
      for (let k = 0; k < list.length && extra > 0; k++, extra--) free.push({ i: list[k], from: j });
    }
    // fill deficits from the nearest released agents, then from the hidden pool (arrivals)
    const deficits: [number, number][] = [];
    for (let j = 0; j < Z; j++) if (want[j] > have[j]) deficits.push([j, want[j] - have[j]]);
    deficits.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const used = new Uint8Array(free.length);
    let hp = 0;
    for (const [j, need0] of deficits) {
      let need = need0;
      if (free.length) {
        const order = free.map((_f, k) => k).filter((k) => !used[k]).sort((a, b) => this.zoneDist[free[a].from * Z + j] - this.zoneDist[free[b].from * Z + j] || a - b);
        for (const k of order) {
          if (need <= 0) break;
          used[k] = 1; need--;
          const i = free[k].i;
          this.routeTo(i, j); this.zone[i] = j; this.exiting[i] = 0;
        }
      }
      while (need > 0 && hp < hidden.length) {
        const i = hidden[hp++];
        this.spawnAt(i); this.zone[i] = -1; this.routeTo(i, j); this.zone[i] = j; this.exiting[i] = 0;
        need--;
      }
    }
    // remaining released agents leave the venue through the nearest exit
    for (let k = 0; k < free.length; k++) {
      if (used[k]) continue;
      const i = free[k].i;
      const ex = this.nearestExit(i);
      this.routeTo(i, -1, ex);
      this.zone[i] = -2; this.exiting[i] = 1;
    }
    this.count();
  }

  private count() {
    let a = 0;
    for (let i = 0; i < this.K; i++) if (this.mode[i] !== AGENT_HIDDEN) a++;
    this.activeCount = a;
  }

  /** Advance agents. dtSim is in simulated seconds. */
  update(dtSim: number) {
    const grid = this.grid;
    grid.fill(0);
    const K = this.K;
    for (let i = 0; i < K; i++) {
      if (this.mode[i] === AGENT_HIDDEN) continue;
      const gx = Math.floor((this.px[i] - GRID_X0) / GRID_CELL), gz = Math.floor((this.pz[i] - GRID_Z0) / GRID_CELL);
      if (gx >= 0 && gz >= 0 && gx < GRID_W && gz < GRID_H) grid[gz * GRID_W + gx]++;
    }
    if (dtSim <= 0) return;
    const n = this.nodeIds.length;
    const cellArea = GRID_CELL * GRID_CELL;
    let walking = 0;
    for (let i = 0; i < K; i++) {
      const md = this.mode[i];
      if (md === AGENT_HIDDEN) continue;
      if (md === AGENT_IDLE) {
        this.idle[i] -= dtSim;
        if (this.idle[i] <= 0 && this.zone[i] >= 0) {
          const st = this.zoneStage[this.zone[i]];
          // stage crowds mostly hold position; others browse
          if (st && this.rng() < 0.7) { this.idle[i] = 30 + this.rng() * 90; continue; }
          this.pickSpot(this.zone[i], i);
          this.mode[i] = AGENT_WANDER;
        }
        continue;
      }
      walking++;
      // local density slowdown (spatial grid lookup)
      const gx = Math.floor((this.px[i] - GRID_X0) / GRID_CELL), gz = Math.floor((this.pz[i] - GRID_Z0) / GRID_CELL);
      let local = 0;
      if (gx >= 0 && gz >= 0 && gx < GRID_W && gz < GRID_H) local = (grid[gz * GRID_W + gx] * this.ratio) / cellArea;
      const slow = Math.max(0.3, 1 - local / 4.5);
      let budget = this.speed[i] * slow * dtSim;
      let guard = 0;
      while (budget > 0 && guard++ < 64) {
        let tx: number, tz: number, isFinal = false;
        if (md === AGENT_ROUTE && this.routeIdx[i] < this.routeLen[i]) {
          const ri = this.routeIdx[i];
          const node = this.route[i * MAXR + ri];
          tx = this.nx[node]; tz = this.nz[node];
          // lane offset perpendicular to the edge direction
          if (ri > 0) {
            const prev = this.route[i * MAXR + ri - 1];
            const dx = tx - this.nx[prev], dz = tz - this.nz[prev];
            const L = Math.hypot(dx, dz) || 1;
            const wdt = (this.edgeWidth.get(prev * n + node) ?? 6) * 0.42;
            tx += (-dz / L) * this.lane[i] * wdt; tz += (dx / L) * this.lane[i] * wdt;
          }
        } else {
          tx = this.fx[i]; tz = this.fz[i]; isFinal = true;
        }
        const dx = tx - this.px[i], dz = tz - this.pz[i];
        const d = Math.hypot(dx, dz);
        if (d > 1e-3) this.heading[i] = Math.atan2(dx, dz);
        if (d <= budget) {
          this.px[i] = tx; this.pz[i] = tz; budget -= d;
          if (isFinal) {
            if (this.exiting[i]) { this.mode[i] = AGENT_HIDDEN; this.zone[i] = -1; this.exiting[i] = 0; }
            else { this.mode[i] = AGENT_IDLE; this.idle[i] = 20 + this.rng() * 160; }
            break;
          }
          this.routeIdx[i]++;
        } else {
          this.px[i] += (dx / d) * budget; this.pz[i] += (dz / d) * budget; budget = 0;
        }
      }
    }
    this.separateAgents(1, 1.65);
    this.walkingCount = walking;
  }
}

function sampleSpots(poly: Px[], obstacles: Px[][], stage: Px | null, seed: number, count: number) {
  const rng = mulberry32(seed);
  const wpoly = poly.map((p) => w(p));
  const wobs = obstacles.map((o) => o.map((p) => w(p)));
  const bb = bbox(wpoly);
  const st = stage ? w(stage) : null;
  const maxd = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0);
  const approxArea = Math.max(25, (bb.x1 - bb.x0) * (bb.y1 - bb.y0) * 0.65);
  // Blue-noise minimum spacing scaled to zone size so spots spread evenly across the entire polygon
  let minSpacing = Math.max(1.4, Math.min(4.8, Math.sqrt(approxArea / count) * 0.72));
  const out: number[] = [];
  let tries = 0;
  const maxTries = count * 45;
  while (out.length < count * 2 && tries++ < maxTries) {
    // Relax spacing slightly in second half of attempts so small/narrow zones still fill
    if (tries === Math.floor(maxTries * 0.55)) minSpacing *= 0.65;
    if (tries === Math.floor(maxTries * 0.8)) minSpacing *= 0.5;
    const x = bb.x0 + rng() * (bb.x1 - bb.x0);
    const z = bb.y0 + rng() * (bb.y1 - bb.y0);
    if (!pointInPolygon(x, z, wpoly)) continue;
    if (wobs.some((o) => pointInPolygon(x, z, o))) continue;
    if (st) {
      const d = Math.hypot(x - st[0], z - st[1]);
      // Natural festival crowd gradient: denser near stage, smoothly dispersed across the full arena floor
      if (d < 9.5 || rng() > 0.32 + 0.68 * Math.exp(-d / (0.85 * maxd))) continue;
    }
    const minSq = minSpacing * minSpacing;
    let tooClose = false;
    for (let j = 0; j < out.length; j += 2) {
      const dx = out[j] - x, dz = out[j + 1] - z;
      if (dx * dx + dz * dz < minSq) { tooClose = true; break; }
    }
    if (tooClose) continue;
    out.push(x, z);
  }
  if (!out.length) {
    const c = wpoly.reduce((a, p) => [a[0] + p[0] / wpoly.length, a[1] + p[1] / wpoly.length], [0, 0]);
    out.push(c[0], c[1]);
  }
  return new Float32Array(out);
}
