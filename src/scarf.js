// Knitted scarf: two soft ribbed wraps lying on the body, a knot at the front and two flat
// tails with a fringe that hang from it. Everything is measured off the body surface, so the
// scarf fits any shape and proportions.
import * as THREE from 'three';

const { cos, sin, PI, max, min, hypot } = Math;
const V3 = THREE.Vector3;
const clamp = (v, a, b) => min(b, max(a, v));

// Skin over rows of points (each row is a closed section). `loop`: the last row joins the first.
function skin(rows, loop) {
  const n = rows[0].length, m = rows.length, pos = [], idx = [];
  for (const r of rows) for (const p of r) pos.push(p.x, p.y, p.z);
  for (let i = 0; i < (loop ? m : m - 1); i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = ((i + 1) % m) * n + j, d = ((i + 1) % m) * n + (j + 1) % n;
    idx.push(a, b, c, b, d, c);
  }
  if (!loop) for (const [row, flip] of [[0, false], [m - 1, true]]) { // flat ends
    const c = rows[row].reduce((s, p) => s.add(p), new V3()).divideScalar(n), at = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    for (let j = 0; j < n; j++) { const a = row * n + j, b = row * n + (j + 1) % n; idx.push(...(flip ? [at, a, b] : [at, b, a])); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Section of a knitted strip: u across the width (-1…1), v out of the body (0…1), with ribs on the face
function section(count, ribs, ribDepth) {
  return Array.from({ length: count }, (_, j) => {
    const s = (j / count) * PI * 2, u = sin(s), c = cos(s);
    const round = Math.sign(c) * Math.abs(c) ** 0.6;
    const face = max(0, c) ** 0.5;
    return [u, 0.5 + 0.5 * round + face * ribDepth * (cos(u * PI * ribs) - 1)];
  });
}

/** @returns {THREE.BufferGeometry[]} S: body Surface, y: height of the neck, k: accessory size, off: fur length to clear */
export function scarfGeometries(S, y, k, off = 0) {
  const geos = [];

  /* ---- distance from the axis to the body, by angle and height ---- */
  const NA = 48, NY = 7, SPAN = 0.21 * k, R = [];
  for (let q = 0; q < NY; q++) {
    const yy = y + SPAN * ((q / (NY - 1)) * 2 - 1);
    let row = [];
    for (let i = 0; i < NA; i++) {
      const a = (i / NA) * PI * 2, d = new V3(sin(a), 0, cos(a));
      const h = S.hit(new V3(d.x * 3, yy, d.z * 3), d.clone().negate(), 3.5);
      row.push(h ? hypot(h.p.x, h.p.z) : null);
    }
    const known = row.filter((r) => r !== null);
    if (!known.length) { R.push(null); continue; }
    row = row.map((r) => (r === null ? min(...known) : r));
    // cloth does not follow every bump: soften the outline, but never sink into the body
    for (let pass = 0; pass < 3; pass++) row = row.map((r, i) => max(r, (row[(i + NA - 1) % NA] + 2 * r + row[(i + 1) % NA]) / 4));
    R.push(row);
  }
  const mid = R.findIndex(Boolean);
  if (mid < 0) return geos;
  for (let q = 0; q < NY; q++) if (!R[q]) R[q] = R[q - 1] || R[mid];
  const radius = (a, yy) => {
    const fa = (((a / (PI * 2)) % 1) + 1) % 1 * NA, i = Math.floor(fa) % NA, ta = fa - Math.floor(fa);
    const fq = clamp(((yy - y) / SPAN + 1) / 2, 0, 1) * (NY - 1), q = min(NY - 2, Math.floor(fq)), tq = fq - q;
    const at = (r) => r[i] * (1 - ta) + r[(i + 1) % NA] * ta;
    return at(R[q]) * (1 - tq) + at(R[q + 1]) * tq;
  };

  /* ---- two wraps that cross at the knot ---- */
  const KNOT = 0.3; // angle of the knot, a little to the side
  const wrap = (y0, slant, lift, thick) => {
    const sec = section(48, 3, 0.055), rows = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * PI * 2, yc = y + y0 * k + slant * k * sin(a - KNOT);
      const puff = 1 + 0.1 * sin(a * 5 + slant * 40); // soft, uneven folds
      rows.push(sec.map(([u, v]) => {
        const yy = yc + u * 0.078 * k, r = radius(a, yy) + off - 0.012 + (lift + v * thick * puff) * k;
        return new V3(sin(a) * r, yy, cos(a) * r);
      }));
    }
    return skin(rows, true);
  };
  geos.push(wrap(-0.05, -0.022, 0, 0.095), wrap(0.045, 0.03, 0.012, 0.11));

  /* ---- tails: hang down the front, never following the body inwards under the belly ---- */
  const kr = radius(KNOT, y) + off, kx = sin(KNOT) * kr, kz = cos(KNOT) * kr;
  const tail = (dx, len, lift, lean) => {
    const sec = section(48, 3, 0.1), N = 28, rows = [], T = new V3(), W = new V3(), out = new V3();
    const pts = [];
    let z = kz + 0.03 * k, nx = sin(KNOT) * 0.8;
    for (let i = 0; i <= N; i++) {
      const t = i / N, x = kx + (dx + lean * t) * k, yy = y - (0.02 + len * t) * k;
      const h = S.front(x, yy);
      const hang = z - (len * k / N) * 0.12;
      z = i ? max(h ? h.p.z + off + 0.004 : -9, hang) : z;
      if (h && h.n.z > 0.2) nx += (clamp(h.n.x / h.n.z, -0.9, 0.9) - nx) * 0.3;
      pts.push({ p: new V3(x, yy, z), nx });
    }
    // ease the path so that a step on the body does not kink the cloth
    for (let pass = 0; pass < 4; pass++) for (let i = 1; i < N; i++) pts[i].p.z = max(pts[i].p.z, (pts[i - 1].p.z + pts[i + 1].p.z) / 2);
    let end;
    for (let i = 0; i <= N; i++) {
      const { p, nx: n } = pts[i], t = i / N;
      T.copy(pts[min(N, i + 1)].p).sub(pts[max(0, i - 1)].p).normalize();
      W.set(1, 0, -n); W.addScaledVector(T, -W.dot(T)).normalize();
      out.crossVectors(T, W).normalize(); if (out.z < 0) out.negate();
      const w = (0.05 + 0.03 * min(1, t * 2.2)) * k, wave = 0.006 * k * sin(t * 7 + dx * 30);
      rows.push(sec.map(([u, v]) => p.clone().addScaledVector(W, u * w).addScaledVector(out, (lift + v * 0.042) * k + wave * u)));
      end = { p, T: T.clone(), W: W.clone(), out: out.clone(), w };
    }
    geos.push(skin(rows, false));
    // fringe
    const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, -1, 0), end.T);
    for (let i = 0; i < 6; i++) {
      const u = (i / 5) * 2 - 1, l = (0.062 + 0.01 * sin(i * 2.4)) * k, r = 0.0125 * k;
      const g = new THREE.CapsuleGeometry(r, l, 5, 10);
      g.applyQuaternion(q);
      const c = end.p.clone().addScaledVector(end.W, u * (end.w - r)).addScaledVector(end.out, (lift + 0.02) * k).addScaledVector(end.T, l * 0.5);
      geos.push(g.translate(c.x, c.y, c.z));
    }
  };
  tail(-0.045, 0.36, 0.0, -0.05);
  tail(0.045, 0.45, 0.03, 0.06);

  /* ---- knot: a short ribbed band pulled over the wraps ---- */
  const knot = new THREE.SphereGeometry(1, 48, 32), kp = knot.attributes.position;
  for (let i = 0; i < kp.count; i++) {
    const x = kp.getX(i), yy = kp.getY(i), z = kp.getZ(i);
    const f = 1 + 0.035 * (cos(x * PI * 3.5) - 1) * max(0, z) ** 0.5;
    kp.setXYZ(i, Math.sign(x) * Math.abs(x) ** 0.8 * 0.082 * k, Math.sign(yy) * Math.abs(yy) ** 0.8 * 0.115 * k * f, z * 0.085 * k * f);
  }
  knot.computeVertexNormals();
  knot.rotateZ(-0.16); knot.rotateY(KNOT);
  knot.translate(sin(KNOT) * (kr + 0.065 * k), y - 0.005 * k, cos(KNOT) * (kr + 0.065 * k));
  geos.push(knot);
  return geos;
}
