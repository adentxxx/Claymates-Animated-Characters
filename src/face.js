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
export const oval = (rx, ry) => blob(Array.from({ length: 56 }, (_, i) => [cos(i / 28 * PI) * rx, sin(i / 28 * PI) * ry]));
// rounded rectangle; with r = half the width it is a pill
export function pill(w, h, r, turn = 0) {
  const out = [], ct = cos(turn), st = sin(turn);
  const add = (x, y) => out.push([x * ct - y * st, x * st + y * ct]);
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], q) => {
    for (let i = 0; i <= 10; i++) { const a = (q + i / 10) * PI / 2; add(sx * (w / 2 - r) + cos(a) * r, sy * (h / 2 - r) + sin(a) * r); }
  });
  return blob(out);
}
export const heart = (shape) => {
  const p = shape.getPoints(20).map((v) => [v.x, v.y]);
  if (abs(p[0][0] - p[p.length - 1][0]) + abs(p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop();
  return blob(THREE.ShapeUtils.area(p.map(([x, y]) => new THREE.Vector2(x, y))) < 0 ? p.reverse() : p);
};
// half ring with round ends: a closed eye, smiling (dir 1) or asleep (dir -1)
export function arc(r, half, dir, y0) {
  const pts = [], rows = [];
  for (let i = 0; i <= 10; i++) rows.push([-half * cos(i / 10 * PI / 2) / r, half * sin(i / 10 * PI / 2)]);
  for (let i = 1; i < 36; i++) rows.push([i / 36 * PI, half]);
  for (let i = 10; i >= 0; i--) rows.push([PI + half * cos(i / 10 * PI / 2) / r, half * sin(i / 10 * PI / 2)]);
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
   m: { y, size, c (smile), mo (open), w (width), smirk, wavy } from the emotion and the animation.
   Both mouths start from the same closed line: the upper lip, round the corner, the lower lip and
   back. Shut, the two lips are one line. The corners are rounded, so nothing ever meets at an angle. */
const SEGS = 48, FAN = 12, LOOP = 2 * (SEGS + 1 + FAN);
const mouthX = (m, u) => u * 0.1 * m.size * m.w + m.smirk * 0.025 * m.size;
const mouthY = (m, u, bend) => m.y + 0.055 * m.size * m.c * (0.65 - bend * (1 - u * u))
  + m.smirk * 0.045 * m.size * u + m.wavy * 0.017 * m.size * sin(u * PI * 1.5);

// how far the mouth is open, and the upper lip's share of it: without a smile it is an "o"
function opening(m, cord) {
  const mo = max(0, m.mo - 0.3 * m.wavy);
  const k = cord ? max(0, mo - 0.2) / 0.8 : mo, o = max(0, 1 - 1.6 * abs(m.c));
  return {
    open: 0.15 * m.size * (cord ? sqrt(k) : k),
    bend: cord ? 1 - 0.75 * smooth(min(1, k / 0.12)) : 1,     // the cord's upper lip gets straighter
    up: (cord ? 0.32 : 0.18) * (1 - o) + 0.5 * o,
    power: (cord ? 3 : 4) * (1 - o) + 2 * o,                 // 4: flat with round corners, 2: an oval
  };
}
export function mouthInside(m, cord) {
  const { open, up, bend } = opening(m, cord);
  return { x: mouthX(m, 0), bottom: mouthY(m, 0, 1) - open * (1 - up), top: mouthY(m, 0, bend) + open * up };
}

// the line itself: x, y and the direction away from the mouth for every point, clockwise
const LX = new Float64Array(LOOP), LY = new Float64Array(LOOP), NX = new Float64Array(LOOP), NY = new Float64Array(LOOP);
function mouthLine(m, cord) {
  const { open, up, bend, power } = opening(m, cord), low = SEGS + 1 + FAN;
  for (let i = 0; i <= SEGS; i++) {
    const u = -cos(i / SEGS * PI), x = mouthX(m, u), j = low + SEGS - i;
    LX[i] = LX[j] = x;
    LY[i] = mouthY(m, u, bend) + open * up * sqrt(max(0, 1 - abs(u) ** power));
    LY[j] = mouthY(m, u, 1) - open * (1 - up) * sqrt(max(0, 1 - u * u));
  }
  // both lips end in the same corner
  for (const [a, b] of [[0, low + SEGS], [SEGS, low]]) LY[a] = LY[b] = (LY[a] + LY[b]) / 2;
  for (const from of [0, low]) for (let i = 0; i <= SEGS; i++) {
    const a = from + max(0, i - 1), b = from + min(SEGS, i + 1), dx = LX[b] - LX[a], dy = LY[b] - LY[a], l = Math.hypot(dx, dy) || 1;
    NX[from + i] = -dy / l; NY[from + i] = dx / l;
  }
  // round the corners: from the last direction of one lip to the first of the other
  for (const [a, b] of [[SEGS, low], [low + SEGS, 0]]) {
    const t0 = Math.atan2(NY[a], NX[a]);
    let turn = Math.atan2(NY[b], NX[b]) - t0;
    while (turn > PI / 2) turn -= 2 * PI;
    while (turn <= -1.5 * PI) turn += 2 * PI;
    for (let i = 1; i <= FAN; i++) {
      const t = t0 + turn * i / (FAN + 1), j = a + i;
      LX[j] = LX[a]; LY[j] = LY[a]; NX[j] = cos(t); NY[j] = sin(t);
    }
  }
  roundCorners(smooth(min(1, open / (0.045 * m.size))), cord ? 34 : 22);
  return open;
}
/* An open mouth turns its corners in a wide bend, so a cord can follow without folding. The line is
   laid out again with even steps and averaged with its neighbours; w fades this in with the opening. */
const SX = new Float64Array(LOOP), SY = new Float64Array(LOOP), QX = new Float64Array(LOOP), QY = new Float64Array(LOOP);
function roundCorners(w, passes) {
  if (w <= 0) return;
  const low = SEGS + 1 + FAN, steps = LOOP / 2;
  for (const from of [0, low]) {                         // each lip from the middle of one corner to the other
    let total = 0, done = 0, i = from;
    const piece = (k) => Math.hypot(LX[k + 1] - LX[k], LY[k + 1] - LY[k]);
    for (let k = from; k < from + SEGS; k++) total += piece(k);
    for (let j = 0; j < steps; j++) {
      const want = total * j / steps;
      while (i < from + SEGS - 1 && done + piece(i) < want) done += piece(i++);
      const f = min(1, (want - done) / (piece(i) || 1)), at = (from - FAN / 2 + j + LOOP) % LOOP;
      SX[at] = LX[i] + (LX[i + 1] - LX[i]) * f; SY[at] = LY[i] + (LY[i + 1] - LY[i]) * f;
    }
  }
  for (let pass = 0; pass < passes; pass++) {
    QX.set(SX); QY.set(SY);
    for (let j = 0; j < LOOP; j++) {
      const a = (j + LOOP - 1) % LOOP, b = (j + 1) % LOOP;
      SX[j] = (QX[a] + 2 * QX[j] + QX[b]) / 4; SY[j] = (QY[a] + 2 * QY[j] + QY[b]) / 4;
    }
  }
  for (let j = 0; j < LOOP; j++) {
    const a = (j + LOOP - 1) % LOOP, b = (j + 1) % LOOP, dx = SX[b] - SX[a], dy = SY[b] - SY[a], l = Math.hypot(dx, dy) || 1;
    LX[j] += (SX[j] - LX[j]) * w; LY[j] += (SY[j] - LY[j]) * w;
    const nx = NX[j] * (1 - w) - dy / l * w, ny = NY[j] * (1 - w) + dx / l * w, n = Math.hypot(nx, ny) || 1;
    NX[j] = nx / n; NY[j] = ny / n;
  }
}

/* Flat: the line made thicker, with everything inside filled. */
const ACROSS = 8, HALF = FAN / 2, COLUMNS = SEGS + 1 + FAN;
export function flatMouthGeometry() {
  return bufferGeometry(COLUMNS * ACROSS, flip(stripIndex(COLUMNS, ACROSS)));
}
export function layFlatMouth(geo, map, m, off) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, r = 0.0155 * m.size;
  mouthLine(m, false);
  for (let i = 0; i < COLUMNS; i++) {
    // pairs of points, left to right: one from the upper half of the line, one from the lower
    const a = (i - HALF + LOOP) % LOOP, b = (2 * SEGS + 1 + FAN + HALF - i + LOOP) % LOOP;
    const ax = LX[a] + NX[a] * r, ay = LY[a] + NY[a] * r, bx = LX[b] + NX[b] * r, by = LY[b] + NY[b] * r;
    for (let j = 0; j < ACROSS; j++) {
      const k = j / (ACROSS - 1), n = (i * ACROSS + j) * 3;
      map.at(ax + (bx - ax) * k, ay + (by - ay) * k, off, P);
      for (let q = 0; q < 3; q++) { pos[n + q] = P[q]; nor[n + q] = P[q + 3]; }
    }
  }
  touch(geo);
}

/* Raised: a round clay cord along the line. Where the two lips come close, each side stops
   half-way to the other and they flow together, down to a single cord when the mouth is shut. */
const OUT = 8, IN = 8, AROUND = OUT + IN + 1;
export function cordMouthGeometry() {
  const index = flip(stripIndex(LOOP + 1, AROUND));
  for (let i = 0; i < index.length; i++) index[i] %= LOOP * AROUND;      // the last ring is the first
  return bufferGeometry(LOOP * AROUND, index);
}
// half the free width inside the mouth at point i: the circle that touches the line there and fits in
function room(i, open) {
  if (open < 1e-5) return 0;
  let best = 1;
  for (let j = 0; j < LOOP; j++) {
    const dx = LX[j] - LX[i], dy = LY[j] - LY[i], d2 = dx * dx + dy * dy, into = -(dx * NX[i] + dy * NY[i]);
    if (d2 > 1e-10 && into > 1e-9) best = min(best, d2 / (2 * into));
  }
  return best;
}
export function layCordMouth(geo, map, m, off) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, r = 0.0165 * m.size, UNDER = 0.65;
  const open = mouthLine(m, true);
  for (let i = 0; i < LOOP; i++) {
    map.at(LX[i], LY[i], off + r * 0.45, P);
    // "away from the mouth" laid onto the surface
    const lift = -(P[3] * NX[i] + P[4] * NY[i]) / max(P[5], 0.2), len = Math.hypot(1, lift);
    const D = [NX[i] / len, NY[i] / len, lift / len];
    const mid = room(i, open) * len / r;                                 // in cord radiuses
    const blend = 0.8 * min(1, mid / 0.5) * smooth(min(1, max(0, (1.6 - mid) / 0.6)));
    const height = (s) => {
      const a = sqrt(max(0, 1 - s * s)), o = 2 * mid - s, b = o < 1 ? sqrt(max(0, 1 - o * o)) : 3 * (1 - o);
      const h = blend > 0 ? max(0, blend - abs(a - b)) / blend : 0;
      return max(a, b) + h * h * blend / 4;
    };
    const last = Math.asin(min(1, mid)) + UNDER * min(1, max(0, (mid - 1) / 0.3));
    for (let j = 0; j < AROUND; j++) {
      const inside = j > OUT, a = inside ? (j - OUT) / IN * last : (1 - j / OUT) * (PI / 2 + UNDER);
      let s = sin(a), h = cos(a), ns = s, nh = h;                          // outwards and up, in radiuses
      if (inside && a < PI / 2) {
        h = height(s);
        const e = 0.01, slope = (height(min(s + e, 1)) - height(s - e)) / (min(s + e, 1) - s + e), l = Math.hypot(1, slope);
        ns = -slope / l; nh = 1 / l;
      }
      if (inside) { s *= mid < 1 ? -1.04 : -1; ns = -ns; }              // a hair past the middle: no gap
      const n = (i * AROUND + j) * 3;
      for (let q = 0; q < 3; q++) {
        pos[n + q] = P[q] + (D[q] * s + P[q + 3] * h) * r;
        nor[n + q] = D[q] * ns + P[q + 3] * nh;
      }
    }
  }
  touch(geo);
}

/* ---------- raised eyes ---------- */
// half ring with round ends, in the xy plane
export function cordArc(radius, r) {
  const RING = 20, CAPS = 8, rows = [];
  for (let i = 0; i < CAPS; i++) { const a = i / CAPS * PI / 2; rows.push([0, -cos(a), sin(a)]); }
  for (let i = 0; i <= 36; i++) rows.push([i / 36 * PI, 0, 1]);
  for (let i = CAPS - 1; i >= 0; i--) { const a = i / CAPS * PI / 2; rows.push([PI, cos(a), sin(a)]); }
  const geo = bufferGeometry(rows.length * (RING + 1), stripIndex(rows.length, RING + 1));
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  rows.forEach(([a, out, wide], i) => {
    for (let j = 0; j <= RING; j++) {
      const w = j / RING * 2 * PI, side = cos(w) * wide, z = sin(w) * wide, n = i * (RING + 1) + j;
      const x = cos(a) * side - sin(a) * out, y = sin(a) * side + cos(a) * out;
      nor.setXYZ(n, x, y, z);
      pos.setXYZ(n, cos(a) * radius + x * r, sin(a) * radius + y * r, z * r);
    }
  });
  return geo;
}

/* Two crossed cords that melt into each other: half is the length of an arm, r its radius.
   The distance to the pair is blended, so there is no crease where they meet. */
const crossed = (x, y, z, half, r) => {
  const a = Math.hypot(max(0, abs(x) - half), y, z), b = Math.hypot(x, max(0, abs(y) - half), z);
  const k = r * 1.5, h = max(0, k - abs(a - b)) / k;
  return min(a, b) - h * h * k / 4 - r;
};
function solve(f, hi) {                                                  // f grows from inside to outside
  let lo = 0;
  if (f(0) >= 0) return 0;
  for (let i = 0; i < 24; i++) { const c = (lo + hi) / 2; if (f(c) < 0) lo = c; else hi = c; }
  return lo;
}
// the crossed eyes are solved point by point (tens of ms): made once per size, then copied
const MEMO = new Map();
function memo(key, make) {
  let v = MEMO.get(key);
  if (!v) { v = make(); MEMO.set(key, v); if (MEMO.size > 24) MEMO.delete(MEMO.keys().next().value); }
  return v;
}
export function cordCross(half, r) {
  return memo(`cc${half}|${r}`, () => makeCordCross(half, r)).clone();
}
function makeCordCross(half, r) {
  const ALONG = 44, TIP = 8, RING = 32, rows = [];
  for (let i = 0; i <= ALONG; i++) rows.push(half * i / ALONG);
  for (let i = 1; i <= TIP; i++) rows.push(half + r * sin(i / TIP * PI / 2));
  const pts = [], nrm = [], index = [], e = r * 0.02;
  for (let arm = 0; arm < 4; arm++) {
    const c = cos(PI / 4 + arm * PI / 2), s = sin(PI / 4 + arm * PI / 2);
    const strip = stripIndex(rows.length, RING + 1), base = pts.length / 3;
    for (const i of strip) index.push(i + base);
    for (const t of rows) for (let j = 0; j <= RING; j++) {
      const w = j / RING * 2 * PI, cw = cos(w), sw = sin(w);
      const d = solve((v) => crossed(t, v * cw, v * sw, half, r), r * 3);
      let y = d * cw, z = d * sw;
      // each arm covers its own quarter; on the border it meets its neighbour
      if (abs(y) > t) { y = Math.sign(y) * t; z = abs(sw) < 1e-6 ? 0 : Math.sign(sw) * solve((v) => crossed(t, y, v, half, r), r * 3); }
      const f = (a, b, g) => crossed(t + a, y + b, z + g, half, r);
      const nx = f(e, 0, 0) - f(-e, 0, 0), ny = f(0, e, 0) - f(0, -e, 0), nz = f(0, 0, e) - f(0, 0, -e), l = Math.hypot(nx, ny, nz) || 1;
      pts.push(t * c - y * s, t * s + y * c, z);
      nrm.push((nx * c - ny * s) / l, (nx * s + ny * c) / l, nz / l);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(flip(index));
  return geo;
}
// the same cross drawn flat
export function cross(half, r) {
  return memo(`c${half}|${r}`, () => makeCross(half, r));   // read only: a Decal never changes its outline
}
function makeCross(half, r) {
  const out = [];
  for (let arm = 0; arm < 4; arm++) for (let i = -14; i < 14; i++) {
    const a = Math.sign(i) * Math.pow(abs(i) / 14, 1.7) * PI / 4, c = cos(a), s = sin(a), t = a + PI / 4 + arm * PI / 2;
    const d = solve((v) => crossed(v * c, v * s, 0, half, r), (half + r) * 1.2);
    out.push([d * cos(t), d * sin(t)]);
  }
  return blob(out);
}
