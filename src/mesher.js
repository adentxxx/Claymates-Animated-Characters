// Surface Nets polygonizer: SDF -> smooth BufferGeometry with gradient normals
// and baked ambient occlusion (vertex colors).
import * as THREE from 'three';

// The field is only needed near the surface. Both grids below are filled in blocks of 4×4×4
// points: the field is read once at the block's centre, and if the surface cannot come near the
// block (a distance field changes by at most the distance travelled; LIP leaves room for the
// shapes that are not exact distances) the whole block takes that one value. Only the blocks the
// surface passes through are filled point by point, which cuts the work several times.
const B = 4, LIP = 1.5;
function fillGrid(sdf, x0, y0, z0, step, nx, ny, nz, block) {
  const R = LIP * (B - 1) / 2 * step * Math.sqrt(3);
  for (let bk = 0; bk < nz; bk += B) for (let bj = 0; bj < ny; bj += B) for (let bi = 0; bi < nx; bi += B) {
    const ek = Math.min(bk + B, nz), ej = Math.min(bj + B, ny), ei = Math.min(bi + B, nx);
    const dc = sdf(x0 + (bi + ei - 1) / 2 * step, y0 + (bj + ej - 1) / 2 * step, z0 + (bk + ek - 1) / 2 * step);
    block(bi, bj, bk, ei, ej, ek, dc, R);
  }
}

export function computeBounds(sdf) {
  const step = 0.14, x0 = -3.4, y0 = -1.0, z0 = -2.6;
  const nx = Math.floor(6.8 / step + 1e-6) + 1, ny = Math.floor(5.6 / step + 1e-6) + 1, nz = Math.floor(5.2 / step + 1e-6) + 1;
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  const take = (x, y, z) => {
    if (x < mn[0]) mn[0] = x; if (y < mn[1]) mn[1] = y; if (z < mn[2]) mn[2] = z;
    if (x > mx[0]) mx[0] = x; if (y > mx[1]) mx[1] = y; if (z > mx[2]) mx[2] = z;
  };
  // the points closer than one step to the surface, or inside
  fillGrid(sdf, x0, y0, z0, step, nx, ny, nz, (bi, bj, bk, ei, ej, ek, dc, R) => {
    if (dc - R >= step) return;                                       // the whole block is out
    if (dc + R < step) {                                               // the whole block is in
      take(x0 + bi * step, y0 + bj * step, z0 + bk * step);
      take(x0 + (ei - 1) * step, y0 + (ej - 1) * step, z0 + (ek - 1) * step);
      return;
    }
    for (let k = bk; k < ek; k++) for (let j = bj; j < ej; j++) for (let i = bi; i < ei; i++) {
      const x = x0 + i * step, y = y0 + j * step, z = z0 + k * step;
      if (sdf(x, y, z) < step) take(x, y, z);
    }
  });
  const pad = step + 0.08;
  return { min: mn.map(v => v - pad), max: mx.map(v => v + pad) };
}

const C_POS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

// aoSdf: the field the ambient occlusion is sampled from (defaults to sdf). Bodies pass the field
// without the limb roots, so the crease where a limb grows out is not darker than the limb itself.
// baked ambient occlusion at a surface point with normal g, from the field f
function occlusion(f, x, y, z, gx, gy, gz) {
  let sum = 0, w = 1;
  for (let s = 1; s <= 4; s++) {
    const h = 0.035 * s * s * 0.6 + 0.02;
    sum += (h - f(x + gx * h, y + gy * h, z + gz * h)) * w;
    w *= 0.7;
  }
  return Math.min(1, Math.max(0.45, 1 - sum * 2.2));
}

// bounds: the loose box from computeBounds, when the caller already has it
export function buildBodyGeometry(sdf, cell = 0.035, ao = true, aoSdf = sdf, bounds = null) {
  const b = bounds || computeBounds(sdf);
  const [x0, y0, z0] = b.min;
  const nx = Math.ceil((b.max[0] - x0) / cell) + 1;
  const ny = Math.ceil((b.max[1] - y0) / cell) + 1;
  const nz = Math.ceil((b.max[2] - z0) / cell) + 1;
  const F = new Float32Array(nx * ny * nz);
  // far from the surface only the sign matters: the cells the surface crosses (and the corners
  // their vertices are made from) are all in blocks that are filled point by point
  fillGrid(sdf, x0, y0, z0, cell, nx, ny, nz, (bi, bj, bk, ei, ej, ek, dc, R) => {
    const far = Math.abs(dc) > R + 2 * cell;
    for (let k = bk; k < ek; k++) {
      const z = z0 + k * cell;
      for (let j = bj; j < ej; j++) {
        const y = y0 + j * cell;
        let o = bi + nx * (j + ny * k);
        if (far) for (let i = bi; i < ei; i++) F[o++] = dc;
        else for (let i = bi; i < ei; i++) F[o++] = sdf(x0 + i * cell, y, z);
      }
    }
  });
  const nxy = nx * ny;
  const cOff = [0, 1, nx, nx + 1, nxy, nxy + 1, nxy + nx, nxy + nx + 1];
  const cnx = nx - 1, cny = ny - 1, cnz = nz - 1;
  const cellV = new Int32Array(cnx * cny * cnz).fill(-1);
  const verts = [];
  const v = new Float32Array(8);

  for (let k = 0; k < cnz; k++)
    for (let j = 0; j < cny; j++)
      for (let i = 0; i < cnx; i++) {
        const base = i + nx * (j + ny * k);
        let mask = 0;
        for (let c = 0; c < 8; c++) { v[c] = F[base + cOff[c]]; if (v[c] < 0) mask |= 1 << c; }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let e = 0; e < 12; e++) {
          const a = EDGES[e][0], bb = EDGES[e][1];
          if (((mask >> a) & 1) === ((mask >> bb) & 1)) continue;
          const t = v[a] / (v[a] - v[bb]);
          const pa = C_POS[a], pb = C_POS[bb];
          sx += pa[0] + (pb[0] - pa[0]) * t;
          sy += pa[1] + (pb[1] - pa[1]) * t;
          sz += pa[2] + (pb[2] - pa[2]) * t;
          n++;
        }
        cellV[i + cnx * (j + cny * k)] = verts.length / 3;
        verts.push(x0 + (i + sx / n) * cell, y0 + (j + sy / n) * cell, z0 + (k + sz / n) * cell);
      }

  const ci = (i, j, k) => cellV[i + cnx * (j + cny * k)];
  const idx = [];
  const quad = (a, b2, c, d) => {
    if (a < 0 || b2 < 0 || c < 0 || d < 0) return;
    idx.push(a, b2, c, a, c, d);
  };
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const f0 = F[i + nx * (j + ny * k)];
        const in0 = f0 < 0;
        if (i < cnx && j > 0 && k > 0 && j < cny && k < cnz) {
          if (in0 !== (F[i + 1 + nx * (j + ny * k)] < 0)) quad(ci(i, j - 1, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i, j - 1, k));
        }
        if (j < cny && i > 0 && k > 0 && i < cnx && k < cnz) {
          if (in0 !== (F[i + nx * (j + 1 + ny * k)] < 0)) quad(ci(i - 1, j, k - 1), ci(i - 1, j, k), ci(i, j, k), ci(i, j, k - 1));
        }
        if (k < cnz && i > 0 && j > 0 && i < cnx && j < cny) {
          if (in0 !== (F[i + nx * (j + ny * (k + 1))] < 0)) quad(ci(i - 1, j - 1, k), ci(i, j - 1, k), ci(i, j, k), ci(i - 1, j, k));
        }
      }

  // project vertices onto the surface + gradient normals + AO
  const nv = verts.length / 3;
  const pos = new Float32Array(verts);
  const nor = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const e = 0.002;
  for (let q = 0; q < nv; q++) {
    let x = pos[q * 3], y = pos[q * 3 + 1], z = pos[q * 3 + 2];
    let gx = sdf(x + e, y, z) - sdf(x - e, y, z);
    let gy = sdf(x, y + e, z) - sdf(x, y - e, z);
    let gz = sdf(x, y, z + e) - sdf(x, y, z - e);
    let gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl; gy /= gl; gz /= gl;
    const d = sdf(x, y, z);
    if (Math.abs(d) < cell) { x -= gx * d; y -= gy * d; z -= gz * d; }
    pos[q * 3] = x; pos[q * 3 + 1] = y; pos[q * 3 + 2] = z;
    nor[q * 3] = gx; nor[q * 3 + 1] = gy; nor[q * 3 + 2] = gz;
    const occ = ao ? occlusion(aoSdf, x, y, z, gx, gy, gz) : 1;
    col[q * 3] = col[q * 3 + 1] = col[q * 3 + 2] = occ;
  }

  // fix triangle winding to agree with gradient normals
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b2 = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b2] - pos[a], uy = pos[b2 + 1] - pos[a + 1], uz = pos[b2 + 2] - pos[a + 2];
    const wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
    const ax = nor[a] + nor[b2] + nor[c], ay = nor[a + 1] + nor[b2 + 1] + nor[c + 1], az = nor[a + 2] + nor[b2 + 2] + nor[c + 2];
    if (fx * ax + fy * ay + fz * az < 0) { const tmp = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = tmp; }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/* ---------------- limb sockets ----------------
   Where an attached limb grows out of the body, the body flows into it through a soft fillet and a
   short stump (the bare body smooth-unioned with a capsule). The body grid is too coarse for that:
   a thin stump came out as a few flat facets, and where the limb's round top met them the joint
   showed a jagged ring. So the body is meshed bare, and each socket is a fine patch of its own:
   rays from a point on the limb's axis, inside the body, find the blended surface ring by ring,
   out to where the fillet has fully settled onto the body (same point, same normal), and a last
   ring dips under the body surface.
   The patch is added to the body geometry, so it has the body's material, fur and squash.
     sdf: the bare body; root: { a, b, r, k } (stump from a inside the body to b at the pivot) */
export function buildSocket(sdf, root, fine = true) {
  const { a, b, r, k } = root;
  const cap = (x, y, z) => {
    const pax = x - a.x, pay = y - a.y, paz = z - a.z, bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
    const h = Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
    return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
  };
  const F = (x, y, z) => {
    const d = sdf(x, y, z), c = cap(x, y, z);
    if (c - d >= k) return d;
    const h = Math.max(k - Math.abs(d - c), 0) / k;
    return Math.min(d, c) - h * h * k * 0.25;
  };
  // axis, and the centre of the rays: on the axis, a little inside the bare surface
  const ux0 = b.x - a.x, uy0 = b.y - a.y, uz0 = b.z - a.z, L = Math.hypot(ux0, uy0, uz0) || 1;
  const ux = ux0 / L, uy = uy0 / L, uz = uz0 / L;
  let lo = 0, hi = L;
  if (sdf(b.x, b.y, b.z) > 0) for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (sdf(a.x + ux * m, a.y + uy * m, a.z + uz * m) < 0) lo = m; else hi = m; }
  const sc = Math.max(0, lo - r * 0.3);
  const cx = a.x + ux * sc, cy = a.y + uy * sc, cz = a.z + uz * sc;
  // two directions across the axis
  let e1x = -uz, e1y = 0, e1z = ux;
  if (Math.hypot(e1x, e1z) < 0.3) { e1x = 0; e1y = uz; e1z = -uy; }
  let n1 = Math.hypot(e1x, e1y, e1z); e1x /= n1; e1y /= n1; e1z /= n1;
  const e2x = uy * e1z - uz * e1y, e2y = uz * e1x - ux * e1z, e2z = ux * e1y - uy * e1x;

  const AROUND = fine ? 48 : 20, RINGS = fine ? 28 : 10, DENSE = fine ? 48 : 20;
  const SETTLED = 2e-5, LIFT = 0.0004, DIVE = 0.012, TMAX = L + 4 * (r + k);
  const P = [0, 0, 0];
  // first exit from the blended shape along the ray at polar angle th, around angle ph
  // guess: where the previous ray along the profile came out (the march starts a little before it)
  function hit(th, ph, guess = 0) {
    const st = Math.sin(th), ct = Math.cos(th), cp = Math.cos(ph), sp = Math.sin(ph);
    const dx = ux * ct + (e1x * cp + e2x * sp) * st, dy = uy * ct + (e1y * cp + e2y * sp) * st, dz = uz * ct + (e1z * cp + e2z * sp) * st;
    const at = (t) => F(cx + dx * t, cy + dy * t, cz + dz * t);
    let t = guess * 0.85, f = at(t);
    if (f >= 0) { t = 0; f = at(0); }
    let prev = t, fp = f;
    while (f < 0 && t < TMAX) { prev = t; fp = f; t += Math.max(-f * 0.9, 0.0015); f = at(t); }
    if (f < 0) return -1;
    // the crossing, bracketed: false position, which a smooth field settles in a few steps
    let l = prev, h = t, fl = fp, fh = f;
    for (let i = 0; i < 6; i++) {
      const m = l + (h - l) * fl / (fl - fh), fm = at(m);
      if (fm < 0) { l = m; fl = fm; } else { h = m; fh = fm; }
      if (h - l < 2e-5) break;
    }
    t = l + (h - l) * fl / (fl - fh);
    P[0] = cx + dx * t; P[1] = cy + dy * t; P[2] = cz + dz * t;
    return t;
  }
  const lift = () => sdf(P[0], P[1], P[2]) - F(P[0], P[1], P[2]);     // how much the blend adds here

  const pos = [], nor = [], col = [];
  const e = 0.0015;
  function vertex(x, y, z, dip = 0, g = null) {
    let gx, gy, gz;
    if (g) [gx, gy, gz] = g;
    else {
      gx = F(x + e, y, z) - F(x - e, y, z); gy = F(x, y + e, z) - F(x, y - e, z); gz = F(x, y, z + e) - F(x, y, z - e);
      const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
    }
    // a hair off the surface, so the body under the patch never shows through where the two meet
    const out = dip ? -dip : LIFT;
    const px = x + gx * out, py = y + gy * out, pz = z + gz * out;
    // the body's own occlusion where the socket lies on it, none out on the stump
    let occ = occlusion(sdf, x, y, z, gx, gy, gz);
    occ += (1 - occ) * Math.min(1, Math.max(0, (sdf(x, y, z) - SETTLED) / 0.02));
    pos.push(px, py, pz); nor.push(gx, gy, gz); col.push(occ, occ, occ);
    return [gx, gy, gz];
  }
  // the pole: straight out along the axis
  if (hit(0, 0) < 0) return null;
  vertex(P[0], P[1], P[2]);
  const columns = [];
  for (let j = 0; j < AROUND; j++) {
    const ph = j / AROUND * Math.PI * 2;
    // walk down the profile until the blend has settled onto the body
    let tPrev = hit(0, ph);
    const prof = [[0, P[0], P[1], P[2]]];
    let prevTh = 0;
    for (let i = 1; i <= DENSE; i++) {
      const th = i / DENSE * Math.PI * 0.62, t = hit(th, ph, tPrev);
      if (t < 0 || (lift() < SETTLED && i > 2)) {
        let l = prevTh, h = th;
        for (let q = 0; q < 7; q++) { const m = (l + h) / 2; if (hit(m, ph, tPrev) >= 0 && lift() >= SETTLED) l = m; else h = m; }
        hit(l, ph, tPrev); prof.push([l, P[0], P[1], P[2]]);
        break;
      }
      prof.push([th, P[0], P[1], P[2]]);
      prevTh = th; tPrev = t;
    }
    // rings evenly spaced along the profile's length
    const len = [0];
    for (let i = 1; i < prof.length; i++) len.push(len[i - 1] + Math.hypot(prof[i][1] - prof[i - 1][1], prof[i][2] - prof[i - 1][2], prof[i][3] - prof[i - 1][3]));
    const total = len[len.length - 1], col_ = [];
    let seg = 1;
    for (let i = 1; i <= RINGS; i++) {
      const want = total * i / RINGS;
      while (seg < prof.length - 1 && len[seg] < want) seg++;
      const f = (want - len[seg - 1]) / Math.max(1e-9, len[seg] - len[seg - 1]);
      // between two profile points, a few degrees apart: the chord is as good as the surface
      const A = prof[seg - 1], Bp = prof[seg], w = Math.min(1, Math.max(0, f));
      col_.push([A[1] + (Bp[1] - A[1]) * w, A[2] + (Bp[2] - A[2]) * w, A[3] + (Bp[3] - A[3]) * w]);
    }
    columns.push(col_);
  }
  for (let i = 0; i < RINGS; i++) for (let j = 0; j < AROUND; j++) {
    const [x, y, z] = columns[j][i];
    vertex(x, y, z);
  }
  // the last ring again, under the body surface, with the rim's normals: no fold in the shading
  for (let j = 0; j < AROUND; j++) {
    const v = 1 + (RINGS - 1) * AROUND + j;
    const g = [nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]];
    const [x, y, z] = columns[j][RINGS - 1];
    vertex(x, y, z, DIVE, g);
  }
  const idx = [], at = (i, j) => 1 + i * AROUND + (j % AROUND);
  for (let j = 0; j < AROUND; j++) idx.push(0, at(0, j), at(0, j + 1));
  for (let i = 0; i < RINGS; i++) for (let j = 0; j < AROUND; j++) idx.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  // winding that agrees with the normals
  {
    const A = idx[3] * 3, B = idx[4] * 3, C = idx[5] * 3;
    const ux1 = pos[B] - pos[A], uy1 = pos[B + 1] - pos[A + 1], uz1 = pos[B + 2] - pos[A + 2];
    const wx = pos[C] - pos[A], wy = pos[C + 1] - pos[A + 1], wz = pos[C + 2] - pos[A + 2];
    const fx = uy1 * wz - uz1 * wy, fy = uz1 * wx - ux1 * wz, fz = ux1 * wy - uy1 * wx;
    if (fx * nor[A] + fy * nor[A + 1] + fz * nor[A + 2] < 0) for (let t = 0; t < idx.length; t += 3) { const tmp = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = tmp; }
  }
  return { pos, nor, col, idx };
}

// the body geometry with the socket patches added to it
export function addSockets(geo, sockets) {
  sockets = sockets.filter(Boolean);
  if (!sockets.length) return geo;
  const P = [...geo.attributes.position.array], N = [...geo.attributes.normal.array], C = [...geo.attributes.color.array], I = [...geo.index.array];
  for (const s of sockets) {
    const base = P.length / 3;
    P.push(...s.pos); N.push(...s.nor); C.push(...s.col);
    for (const i of s.idx) I.push(i + base);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.setIndex(P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  geo.dispose();
  return g;
}
