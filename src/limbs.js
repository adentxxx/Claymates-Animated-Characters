import * as THREE from 'three';

// Arms and legs, each one smooth closed surface: no separate balls for shoulders, elbows or feet.
// An arm is a soft drop, narrow where it leaves the body and full at the hand; it bends as a
// single curve. A leg is a short boot: a round shaft that flows into a flat-soled foot.
const SEG = 44;
const { sin, cos, sqrt, PI, min, max } = Math;
const smooth = (x) => { const k = min(1, max(0, x)); return k * k * (3 - 2 * k); };

// Closed surface from a pole, rings of SEG vertices and another pole. Rings share their first
// and last vertex, so the shading has no seam.
function ringGeometry(rings) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((rings * SEG + 2) * 3), 3));
  const idx = [], at = (j, i) => 1 + j * SEG + (i % SEG), last = 1 + rings * SEG;
  for (let i = 0; i < SEG; i++) {
    idx.push(0, at(0, i + 1), at(0, i));
    for (let j = 0; j < rings - 1; j++) idx.push(at(j, i), at(j, i + 1), at(j + 1, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i));
    idx.push(last, at(rings - 1, i), at(rings - 1, i + 1));
  }
  geo.setIndex(idx);
  return geo;
}

const ARMS = {
  stubby: { root: 0.092, hand: 0.142, len: 0.35, from: 0, flat: 0.86 },
  noodle: { root: 0.046, hand: 0.082, len: 0.54, from: 0.5, flat: 0.95 },   // swells into a hand only near the end
};
const CAP = 7, MID = 18;

export function armShape(kind, thick, length) {
  const c = ARMS[kind] || ARMS.stubby;
  const r0 = c.root * thick, r1 = c.hand * thick, len = c.len * length;
  const radius = (u) => r0 + (r1 - r0) * smooth((u - c.from) / (1 - c.from));
  return { r0, r1, len, flat: c.flat, radius };
}

// The arm hangs down from its origin and curls by `angle` in total around a horizontal axis
// attached: the top is a short sleeve over the body's stump instead of a round end (see createLeg)
export function createArm(shape, attached = false) {
  const { r0, r1, len, flat, radius } = shape;
  const rows = [];                                     // centre (along the arm) and radius of each ring
  const top = attached ? -r0 * 0.5 : -r0;           // where the pole is, along the arm
  if (attached) {
    rows.push([-r0 * 0.5, r0 * 0.02], [-r0 * 0.5, r0 * 0.5], [-r0 * 0.5, r0], [-r0 * 0.49, r0]);
    for (let i = 1; i <= 5; i++) rows.push([-r0 * 0.5 * (1 - i / 5), r0]);
  } else for (let i = 1; i <= CAP; i++) { const a = (i / CAP) * PI / 2; rows.push([-r0 * cos(a), r0 * sin(a)]); }
  for (let i = 1; i < MID; i++) rows.push([len * i / MID, radius(i / MID)]);
  for (let i = 0; i < CAP; i++) { const a = (i / CAP) * PI / 2; rows.push([len + r1 * sin(a), r1 * cos(a)]); }
  // round where the arm leaves the body (it closes onto a round stump there), flatter at the hand
  const flats = rows.map(([s]) => 1 - (1 - flat) * smooth(s / len));
  const geo = ringGeometry(rows.length);
  const pos = geo.attributes.position, q = new THREE.Quaternion(), axis = new THREE.Vector3(1, 0, 0);
  const c = new THREE.Vector3(), v = new THREE.Vector3(), side = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
  const D = new THREE.Vector3(0, -1, 0), c2 = new THREE.Vector3(), tan = new THREE.Vector3();
  // the root: over its first stretch the arm turns from the stump's direction into its own, so the
  // shoulder is a soft bend and not a corner where the arm swings away from the stump
  const ROOT = len * 0.42;
  const lead = (s) => (s < 0 ? s : s < ROOT ? s * (1 - s / ROOT) ** 2 : 0);
  let key = '';

  // point on the centre line; beyond either end the line goes on straight
  function centre(s, angle, out) {
    const k = angle / len, a = k * min(len, max(0, s));
    side.crossVectors(axis, down);
    if (Math.abs(angle) < 1e-4) out.copy(down).multiplyScalar(min(len, max(0, s)));
    else out.copy(down).multiplyScalar(sin(a) / k).addScaledVector(side, (1 - cos(a)) / k);
    const over = s < 0 ? s : s > len ? s - len : 0;
    if (over) out.addScaledVector(down, over * cos(a)).addScaledVector(side, over * sin(a));
    return a;
  }
  // the whole centre line: the arc, plus the turn out of the stump near the root
  function point(s, angle, out) {
    centre(s, angle, out);
    const g = lead(s);
    if (g) out.addScaledVector(c2.copy(D).sub(down), g);
    return out;
  }
  // root: the stump's direction in the arm's own space (null: a floating arm, nothing to follow)
  function bend(x, z, root = null) {
    if (root) D.copy(root).normalize(); else D.copy(down);
    const id = x.toFixed(3) + '|' + z.toFixed(3) + '|' + D.x.toFixed(3) + '|' + D.y.toFixed(3) + '|' + D.z.toFixed(3);
    if (id === key) return;
    key = id;
    const angle = Math.hypot(x, z);
    if (angle > 1e-4) axis.set(x / angle, 0, z / angle); else axis.set(1, 0, 0);
    point(top, angle, c); pos.setXYZ(0, c.x, c.y, c.z);
    rows.forEach(([s, r], j) => {
      // each ring square to the line: turned from hanging straight down to the line's direction
      point(s, angle, c);
      point(s + 0.002, angle, tan).sub(point(s - 0.002, angle, v)).normalize();
      q.setFromUnitVectors(down, tan);
      for (let i = 0; i < SEG; i++) {
        const t = (i / SEG) * PI * 2;
        v.set(cos(t) * r, 0, sin(t) * r * flats[j]).applyQuaternion(q).add(c);
        pos.setXYZ(1 + j * SEG + i, v.x, v.y, v.z);
      }
    });
    point(len + r1, angle, c); pos.setXYZ(pos.count - 1, c.x, c.y, c.z);
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere(); geo.computeBoundingBox();
  }
  bend(0, 0);
  geo.setAttribute('rest', pos.clone());            // where the fur grows from
  return { geo, bend };
}

const LEGS = {
  stubby: { r: 0.118, foot: [0.142, 0.172], sole: 0.065, ankle: 0.2, len: 0.24 },
  thin: { r: 0.052, foot: [0.1, 0.142], sole: 0.055, ankle: 0.13, len: 0.36 },
};
export const legShape = (kind) => LEGS[kind] || LEGS.stubby;

// Origin at the hip, sole at y = -height. `forward` is how far the toes stick out.
// step(y, z, pitch) moves the foot: the foot itself stays rigid and the shaft stretches between
// it and the hip, so the sole can lie flat on the floor while the body moves above it.
// round: the top is a full ball around the hip, which closes onto the body's stump at any angle
export function createLeg(kind, thick, height, round = false) {
  const c = legShape(kind);
  const r = c.r * thick, fx = c.foot[0] * thick, fz = c.foot[1] * thick, forward = fz * 0.22;
  const dome = round ? r * 0.5 : r * 0.6, sole = min(c.sole * thick, height * 0.4), ankle = max(sole * 1.2, min(c.ankle * thick, height * 0.9));
  const rows = [];                                     // height over the sole, radius x, radius z, shift forward
  rows.push([0, (fx - sole) * 0.55, (fz - sole) * 0.55, forward]);
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * PI / 2; rows.push([sole * (1 - cos(a)), fx - sole * (1 - sin(a)), fz - sole * (1 - sin(a)), forward]); }
  for (let i = 1; i <= 12; i++) {
    const k = i / 12, m = smooth(k);
    rows.push([sole + (ankle - sole) * k, fx + (r - fx) * m, fz + (r - fz) * m, forward * (1 - m)]);
  }
  for (let i = 1; i <= 4; i++) rows.push([ankle + (height - ankle) * i / 4, r, r, 0]);
  // two close rings where the shaft turns into the dome: the smoothed normals bend only right
  // there, not over the whole last stretch of the shaft (a lighter band under the joint)
  rows.splice(rows.length - 1, 0, [height - min(r * 0.25, (height - ankle) * 0.2), r, r, 0], [height - min(r * 0.05, (height - ankle) * 0.04), r, r, 0]);
  if (round) {
    // attached: a short sleeve, coaxial with the body's stump and a hair wider, so the joint is
    // one smooth tube; its closed end is hidden inside the stump
    for (let i = 1; i <= 5; i++) rows.push([height + r * 0.5 * i / 5, r, r, 0]);
    // the edge: one more ring right at it, so the normals tilt only on a hairline, not a band
    rows.splice(rows.length - 1, 0, [height + r * 0.49, r, r, 0]);
    rows.push([height + r * 0.5, r * 0.5, r * 0.5, 0], [height + r * 0.5, r * 0.02, r * 0.02, 0]);
  } else for (let i = 1; i < 18; i++) { const a = (i / 18) * PI / 2; rows.push([height + dome * sin(a), r * cos(a), r * cos(a), 0]); }
  const geo = ringGeometry(rows.length), pos = geo.attributes.position;
  pos.setXYZ(0, 0, -height, forward);
  rows.forEach(([y, rx, rz, z], j) => {
    for (let i = 0; i < SEG; i++) { const t = -(i / SEG) * PI * 2; pos.setXYZ(1 + j * SEG + i, cos(t) * rx, y - height, sin(t) * rz + z); }
  });
  pos.setXYZ(pos.count - 1, 0, dome, 0);
  geo.computeVertexNormals();
  const rest = pos.clone();
  geo.setAttribute('rest', rest);
  const hold = min(ankle * 0.6, height * 0.6);         // the rigid part, up from the sole
  // The foot is rigid below `hold`. Above it the shaft follows a smooth curve from the hip to the
  // ankle: it leaves the hip along the stump (straight down for a floating leg) and reaches the
  // ankle along the foot, so neither end has a kink however the foot steps and the body leans.
  const toe = forward + fz - sole * 0.6, heel = forward - fz + sole * 0.6;   // where the rounded sole touches
  const down = new THREE.Vector3(0, -1, 0), T0 = new THREE.Vector3(), T1 = new THREE.Vector3(), A = new THREE.Vector3();
  const C = new THREE.Vector3(), T = new THREE.Vector3(), v = new THREE.Vector3(), q = new THREE.Quaternion();
  let key = '';
  // root: the stump's direction (pointing away from the body), in the leg's space; null: straight down
  function step(y, z, pitch, root = null) {
    if (root) T0.copy(root).normalize(); else T0.copy(down);
    const id = y.toFixed(4) + '|' + z.toFixed(4) + '|' + pitch.toFixed(3) + '|' + T0.x.toFixed(3) + '|' + T0.z.toFixed(3);
    if (id === key) return;
    key = id;
    const cp = cos(pitch), sp = sin(pitch);
    // the rigid foot: turned by pitch around the sole, moved by (y, z); h is the height over the sole
    const rigidY = (h, rz) => h * cp - rz * sp + y - height, rigidZ = (h, rz) => h * sp + rz * cp + z;
    A.set(0, rigidY(hold, 0), rigidZ(hold, 0));
    T1.set(0, -cp, -sp);
    const L = A.length();
    const curve = (u) => {                                // Hermite: hip (0) to ankle (1)
      const u2 = u * u, u3 = u2 * u;
      C.copy(T0).multiplyScalar((u3 - 2 * u2 + u) * L).addScaledVector(A, -2 * u3 + 3 * u2).addScaledVector(T1, (u3 - u2) * L);
      T.copy(T0).multiplyScalar((3 * u2 - 4 * u + 1) * L).addScaledVector(A, -6 * u2 + 6 * u).addScaledVector(T1, (3 * u2 - 2 * u) * L).normalize();
    };
    const set = (n, h, rx, rz, j) => {
      if (h <= hold) { pos.setXYZ(n, rx, rigidY(h, rz), rigidZ(h, rz)); return; }
      if (h >= height) { C.set(0, 0, 0); T.copy(T0); }      // the dome sits square on the stump
      else curve((height - h) / (height - hold));
      q.setFromUnitVectors(down, T);
      v.set(rx, max(0, h - height), rz).applyQuaternion(q).add(C);
      pos.setXYZ(n, v.x, v.y, v.z);
    };
    set(0, 0, 0, forward);
    for (let j = 0; j < rows.length; j++) {
      const h = rows[j][0];
      for (let i = 0; i < SEG; i++) { const n = 1 + j * SEG + i; set(n, h, rest.getX(n), rest.getZ(n)); }
    }
    set(pos.count - 1, height + dome, 0, 0);
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere(); geo.computeBoundingBox();
  }
  // how far a tilted foot reaches below its own ankle line
  const reach = (pitch) => max(0, toe * sin(pitch), heel * sin(pitch));
  return { geo, step, reach, forward, footR: { x: fx, z: fz } };
}
export { smooth };
