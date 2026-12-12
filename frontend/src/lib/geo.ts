import * as THREE from 'three';
import layoutJson from '../data/nibiru-layout.json';
import type { Px } from './types';

export const LAYOUT = layoutJson as unknown as {
  meta: { metresPerPixel: number; origin: Px; disclaimer: string; metresPerPixelProvenance: string; referenceFrame: { width: number; height: number } };
  ground: { bounds: number[]; sea: Px[]; beach: Px[]; venueSand: Px[]; grassPatches: Px[][]; fieldWest: Px[] };
  roads: { name: string; width: number; points: Px[]; kind: string }[];
  railway: { name: string; points: Px[]; crossing: Px; station: Px };
  treeBelts: { points: Px[]; spacing: number; jitter: number }[];
  treeScatter: { polygon: Px[]; count: number }[];
  palms: Px[];
  camping: { tentRows: { from: Px; to: Px; count: number }[]; bigTents: Px[]; smallGrid: { from: Px; to: Px; nx: number; ny: number } };
  parkingRows: { from: Px; to: Px; count: number }[];
  shipwreck: { name: string; p: Px; yaw: number; provenance: string };
  brand: { text: string; p: Px };
};

export const MPP = LAYOUT.meta.metresPerPixel;
const [OX, OY] = LAYOUT.meta.origin;

/** Map pixel (official map reference frame) -> world metres [x (east), z (south)]. */
export function w(p: Px): [number, number] {
  return [(p[0] - OX) * MPP, (p[1] - OY) * MPP];
}
export function wx(px: number) {
  return (px - OX) * MPP;
}
export function wz(py: number) {
  return (py - OY) * MPP;
}
/** World metres -> map pixel. */
export function toPx(x: number, z: number): Px {
  return [x / MPP + OX, z / MPP + OY];
}
export const m = (px: number) => px * MPP;

export function polygonArea(pts: [number, number][]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function centroid(pts: [number, number][]): [number, number] {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

export function pointInPolygon(x: number, y: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function bbox(pts: [number, number][]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

/** Polygon in map px -> THREE.Shape in the XZ plane (shape y = world z, mesh rotated -90° about X => uses -z). */
export function shapeFromPx(poly: Px[]): THREE.Shape {
  const s = new THREE.Shape();
  poly.forEach((p, i) => {
    const [x, z] = w(p);
    if (i === 0) s.moveTo(x, -z);
    else s.lineTo(x, -z);
  });
  s.closePath();
  return s;
}

/** Flat ground geometry for a px polygon (already rotated into XZ). */
export function flatGeometry(poly: Px[]): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shapeFromPx(poly));
  g.rotateX(-Math.PI / 2);
  return g;
}

export function extrudedGeometry(poly: Px[], depth: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shapeFromPx(poly), { depth, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Ribbon strip geometry along a polyline of world points. */
export function ribbonGeometry(points: [number, number][], width: number, y = 0): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let acc = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const nx = -dz * width * 0.5, nz = dx * width * 0.5;
    if (i > 0) acc += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]);
    pos.push(p[0] + nx, y, p[1] + nz, p[0] - nx, y, p[1] - nz);
    uv.push(acc, 0, acc, 1);
    if (i < points.length - 1) {
      const k = i * 2;
      // Counter-clockwise seen from above (+Y) so the strip faces up; front-side materials cull the reverse.
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function zoneCentroidW(poly: Px[]): [number, number] {
  return w(centroid(poly as [number, number][]) as Px);
}

export function zoneAreaM2(poly: Px[]) {
  return polygonArea(poly.map((p) => w(p)));
}
