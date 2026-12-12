import type { Px, Zone } from './types';

/** Non-walkable footprints (map px polygons) derived from each zone's 3D model. */
export function rect(c: Px, wpx: number, hpx: number, yawRad = 0): Px[] {
  const [cx, cy] = c;
  const pts: Px[] = [[-wpx / 2, -hpx / 2], [wpx / 2, -hpx / 2], [wpx / 2, hpx / 2], [-wpx / 2, hpx / 2]];
  const cs = Math.cos(yawRad), sn = Math.sin(yawRad);
  return pts.map(([x, y]) => [cx + x * cs - y * sn, cy + x * sn + y * cs] as Px);
}

export function circle(c: Px, r: number, n = 10): Px[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r] as Px;
  });
}

/** Direction from a to b in map px, as yaw for rect(): x axis along the stage width. */
export function facingYaw(from: Px, to: Px) {
  return Math.atan2(to[1] - from[1], to[0] - from[0]) - Math.PI / 2;
}

export function footprints(z: Zone): Px[][] {
  const m = z.model as Record<string, any>;
  switch (m.type) {
    case 'arenaStage':
    case 'centerStage': {
      const yaw = facingYaw(m.stage, m.faceTo);
      return [rect(m.stage, m.width * 0.6, 48, yaw)];
    }
    case 'beerHall':
      return [rect(m.center, m.size[0], m.size[1])];
    case 'store':
    case 'medical':
    case 'toilet':
      return [rect(m.center, m.size[0], m.size[1])];
    case 'kiosk':
      return [rect(m.center, m.size[0] * 0.8, m.size[1] * 0.6)];
    case 'dome':
      return [circle(m.center, m.radius * 0.9)];
    case 'planets':
      return (m.planets as { p: Px; r: number }[]).map((p) => circle(p.p, p.r * 0.6, 8));
    case 'ferrisWheel':
      return [rect(m.center, 70, 18)];
    case 'bus':
      return [rect(m.center, 40, 12)];
    case 'smallStage':
      return [rect(m.center, 30, 14)];
    case 'comedyTent':
      return [rect([m.center[0], m.center[1] - m.radius * 0.6], m.radius * 0.8, m.radius * 0.5)];
    default:
      return [];
  }
}

/** Point the crowd should face / gather toward (stages). */
export function stagePoint(z: Zone): Px | null {
  const m = z.model as Record<string, any>;
  if (m.stage) return m.stage as Px;
  if (m.type === 'comedyTent') return [m.center[0], m.center[1] - m.radius * 0.5];
  if (m.type === 'smallStage') return m.center as Px;
  return null;
}
