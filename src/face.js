import * as THREE from 'three';
import { smooth } from './limbs.js';

/* Eyes, brows and the mouth come in two styles: raised (solid clay on top of the body) and flat
   (drawn on the surface). This file holds the flat pieces, which bend with the body,
   and both mouths; the raised eyes and brows are plain shapes made in character.js. */

const { min, max, abs, sin, cos, PI, sqrt } = Math;

/* The front of the body as a height map, filled in on demand. Flat pieces need a surface point
   for every vertex on every frame, and tracing the shape that often is too slow. */
const CELL = 0.02;
export class FaceMap {
  constructor(surf) { this.surf = surf; this.nodes = new Map(); }
  node(i, j) {
    const key = i * 4096 + j;
    let n = this.nodes.get(key);
    if (!n) {
      const h = this.surf.frontSafe(i * CELL, j * CELL);
      this.nodes.set(key, n = [h.p.x, h.p.y, h.p.z, h.n.x, h.n.y, h.n.z]);
    }
    return n;
  }
  // point on the body in front of (x, y), moved out by `off`: out = [px, py, pz, nx, ny, nz]
  at(x, y, off, out) {
    const gx = x / CELL, gy = y / CELL, i = Math.floor(gx), j = Math.floor(gy), u = gx - i, v = gy - j;
    const a = this.node(i, j), b = this.node(i + 1, j), c = this.node(i, j + 1), d = this.node(i + 1, j + 1);
    for (let k = 0; k < 6; k++) out[k] = (a[k] * (1 - u) + b[k] * u) * (1 - v) + (c[k] * (1 - u) + d[k] * u) * v;
    const l = Math.hypot(out[3], out[4], out[5]) || 1;
    for (let k = 3; k < 6; k++) { out[k] /= l; out[k - 3] += out[k] * off; }
    return out;
  }
}
const P = [0, 0, 0, 0, 0, 0];

function bufferGeometry(count, index) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setIndex(index);
  return geo;
}
function touch(geo) {
  geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true;
  geo.computeBoundingSphere(); geo.computeBoundingBox();
}
// quads between neighbouring rows of `across` vertices
function stripIndex(rows, across, index = []) {
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < across - 1; i++) {
    const a = j * across + i, b = a + 1, c = a + across, d = c + 1;
    index.push(a, c, b, b, c, d);
  }
  return index;
}

// turns every triangle to face the other way
function flip(index) {
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  return index;
}

/* ---------- flat shapes: { pts: [x, y, …], index } ---------- */
// outline (counter-clockwise, seen whole from its centre) filled with rings, so it can bend
function blob(outline) {
  const RINGS = 4, n = outline.length, pts = [0, 0], index = [];
  for (let r = 1; r <= RINGS; r++) for (const [x, y] of outline) pts.push(x * r / RINGS, y * r / RINGS);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    index.push(0, 1 + i, 1 + k);
    for (let r = 0; r < RINGS - 1; r++) {
      const a = 1 + r * n + i, b = 1 + r * n + k;
      index.push(a, a + n, b, b, a + n, b + n);
    }
  }
  return { pts, index };
}
export const oval = (rx, ry) => blob(Array.from({ length: 36 }, (_, i) => [cos(i / 18 * PI) * rx, sin(i / 18 * PI) * ry]));
// rounded rectangle; with r = half the width it is a pill
export function pill(w, h, r, turn = 0) {
  const out = [], ct = cos(turn), st = sin(turn);
  const add = (x, y) => out.push([x * ct - y * st, x * st + y * ct]);
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], q) => {
    for (let i = 0; i <= 6; i++) { const a = (q + i / 6) * PI / 2; add(sx * (w / 2 - r) + cos(a) * r, sy * (h / 2 - r) + sin(a) * r); }
  });
  return blob(out);
}
export const heart = (shape) => {
  const p = shape.getPoints(12).map((v) => [v.x, v.y]);
  if (abs(p[0][0] - p[p.length - 1][0]) + abs(p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop();
  return blob(THREE.ShapeUtils.area(p.map(([x, y]) => new THREE.Vector2(x, y))) < 0 ? p.reverse() : p);
};
// half ring with round ends: a closed eye, smiling (dir 1) or asleep (dir -1)
export function arc(r, half, dir, y0) {
  const pts = [], rows = [];
  for (let i = 0; i <= 4; i++) rows.push([-half * cos(i / 4 * PI / 2) / r, half * sin(i / 4 * PI / 2)]);
  for (let i = 1; i < 20; i++) rows.push([i / 20 * PI, half]);
  for (let i = 4; i >= 0; i--) rows.push([PI + half * cos(i / 4 * PI / 2) / r, half * sin(i / 4 * PI / 2)]);
  for (const [a, w] of rows) for (const k of [-1, 0, 1]) pts.push(cos(a) * (r + k * w), dir * sin(a) * (r + k * w) + y0);
  const index = stripIndex(rows.length, 3);
  if (dir < 0) return { pts, index };
  return { pts, index: flip(index) };
}

/* A flat shape on the body. Higher layers are drawn over lower ones (pupil over the white). */
export class Decal extends THREE.Mesh {
  constructor({ pts, index }, mat, layer = 0, x = 0, y = 0) {
    super(bufferGeometry(pts.length / 2, index), mat);
    this.pts = pts; this.layer = layer; this.shiftX = x; this.shiftY = y;
    this.renderOrder = 2 + layer;
    this.key = '';
  }
  // centre (x, y) on the face, scale, turn, distance from the surface
  lay(map, x, y, sx, sy, turn, off, dx = 0, dy = 0) {
    const key = [x, y, sx, sy, turn, off, dx, dy].map((v) => v.toFixed(4)).join('|');
    if (key === this.key) return;
    this.key = key;
    const { pts } = this, pos = this.geometry.attributes.position.array, nor = this.geometry.attributes.normal.array;
    // the shape lies in the plane that touches the body at its centre, so it keeps its
    // proportions on the sides of the face; then every point is dropped onto the surface
    map.at(x, y, 0, P);
    const nx = P[3], ny = P[4], nz = max(P[5], 0.2), f = 1 / (1 + nz);
    const xx = 1 - nx * nx * f, xy = -nx * ny * f, yy = 1 - ny * ny * f;
    const ct = cos(turn), st = sin(turn), o = off + this.layer * 0.0015;
    for (let i = 0; i < pts.length / 2; i++) {
      const a = (pts[i * 2] + this.shiftX + dx) * sx, b = (pts[i * 2 + 1] + this.shiftY + dy) * sy;
      const u = a * ct - b * st, v = a * st + b * ct;
      map.at(x + u * xx + v * xy, y + u * xy + v * yy, o, P);
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = P[k]; nor[i * 3 + k] = P[k + 3]; }
    }
    touch(this.geometry);
  }
}

/* ---------- mouth ----------
   m: { y, size, c (smile), mo (open), w (width), smirk, wavy } from the emotion and the animation */
const SEGS = 28;
const mouthX = (m, u) => u * 0.1 * m.size * m.w + m.smirk * 0.025 * m.size;
const mouthY = (m, u, bend) => m.y + 0.055 * m.size * m.c * (0.65 - bend * (1 - u * u))
  + m.smirk * 0.045 * m.size * u + m.wavy * 0.02 * m.size * sin(u * PI * 2);

// without a smile both lips bulge, so a surprised mouth is an "o": the upper lip's share of the opening
const roundness = (m) => 0.5 * max(0, 1 - 1.6 * abs(m.c));

/* Flat: an even line with round ends that opens downwards into a filled mouth. */
const ACROSS = 6, CAP = 5;
export function flatMouthGeometry() {
  return bufferGeometry((SEGS + 1 + CAP * 2) * ACROSS, flip(stripIndex(SEGS + 1 + CAP * 2, ACROSS)));
}
export function layFlatMouth(geo, map, m, off) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, r = 0.0145 * m.size, round = roundness(m);
  // an open "o" is a plain oval: the line's round ends would stick out of its sides
  const oval = min(1, m.mo * 2.5) * round * 2, end = r * (1 - oval);
  let n = 0;
  const row = (u, out, half) => {
    const e = 0.01, x = mouthX(m, u), y = mouthY(m, u, 1);
    let tx = mouthX(m, u + e) - mouthX(m, u - e), ty = mouthY(m, u + e, 1) - mouthY(m, u - e, 1);
    const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const open = m.mo * 0.15 * m.size * Math.pow(max(0, 1 - u * u), 0.45);
    for (let i = 0; i < ACROSS; i++) {
      const k = i / (ACROSS - 1), s = half * (1 - 2 * k);
      map.at(x + tx * out - ty * s, y + ty * out + tx * s + open * (round - k), off, P);
      for (let q = 0; q < 3; q++) { pos[n * 3 + q] = P[q]; nor[n * 3 + q] = P[q + 3]; }
      n++;
    }
  };
  for (let i = 0; i < CAP; i++) { const a = i / CAP * PI / 2; row(-1, -end * cos(a), end * sin(a)); }
  for (let i = 0; i <= SEGS; i++) row(-cos(i / SEGS * PI), 0, end + r * oval * sin(i / SEGS * PI));
  for (let i = CAP - 1; i >= 0; i--) { const a = i / CAP * PI / 2; row(1, end * cos(a), end * sin(a)); }
  touch(geo);
}

/* Raised: a round clay cord. Closed it is one line; open it is an outline, the upper and the
   lower lip being two cords that meet in the corners. */
const AROUND = 12, RINGS = SEGS + 1 + CAP * 2;
export function cordMouthGeometry() {
  const index = [];
  for (let t = 0; t < 2; t++) {
    const base = index.length; stripIndex(RINGS, AROUND + 1, index);
    if (t) for (let i = base; i < index.length; i++) index[i] += RINGS * (AROUND + 1);
  }
  return bufferGeometry(2 * RINGS * (AROUND + 1), index);
}
const A = new THREE.Vector3(), T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3();
export function layCordMouth(geo, map, m, off) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, r = 0.0165 * m.size;
  const k = max(0, m.mo - 0.15) / 0.85, open = 0.15 * m.size * Math.pow(k, 0.7), flat = smooth(k / 0.4);
  const round = open * roundness(m);
  let n = 0;
  const line = [];
  for (let lip = 0; lip < 2; lip++) {
    for (let i = 0; i <= SEGS; i++) {
      const u = -cos(i / SEGS * PI), env = sqrt(max(0, 1 - u * u));
      const y = lip ? mouthY(m, u, 1) - (open - round) * Math.pow(env, 0.9) : mouthY(m, u, 1 - 0.85 * flat) + round * env;
      line[i] = map.at(mouthX(m, u), y, off + r * 0.45, line[i] || []);
    }
    const ring = (i, out, rad, tip) => {
      const p = line[i], a = line[max(0, i - 1)], b = line[min(SEGS, i + 1)];
      A.set(p[0], p[1], p[2]); N.set(p[3], p[4], p[5]);
      T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      B.crossVectors(T, N).normalize(); N.crossVectors(B, T);
      for (let q = 0; q <= AROUND; q++) {
        const w = q / AROUND * PI * 2, cb = cos(w), cn = sin(w);
        for (let d = 0; d < 3; d++) {
          const side = B.getComponent(d) * cb + N.getComponent(d) * cn, t = T.getComponent(d);
          pos[n * 3 + d] = A.getComponent(d) + t * out + side * rad;
          nor[n * 3 + d] = side * sqrt(1 - tip * tip) + t * tip;
        }
        n++;
      }
    };
    for (let i = 0; i < CAP; i++) { const a = i / CAP * PI / 2; ring(0, -r * cos(a), r * sin(a), -cos(a)); }
    for (let i = 0; i <= SEGS; i++) ring(i, 0, r, 0);
    for (let i = CAP - 1; i >= 0; i--) { const a = i / CAP * PI / 2; ring(SEGS, r * cos(a), r * sin(a), cos(a)); }
  }
  touch(geo);
}
