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
export function createArm(shape) {
  const { r0, r1, len, flat, radius } = shape;
  const rows = [];                                     // centre (along the arm) and radius of each ring
  for (let i = 1; i <= CAP; i++) { const a = (i / CAP) * PI / 2; rows.push([-r0 * cos(a), r0 * sin(a)]); }
  for (let i = 1; i < MID; i++) rows.push([len * i / MID, radius(i / MID)]);
  for (let i = 0; i < CAP; i++) { const a = (i / CAP) * PI / 2; rows.push([len + r1 * sin(a), r1 * cos(a)]); }
  // round where the arm leaves the body (it closes onto a round stump there), flatter at the hand
  const flats = rows.map(([s]) => 1 - (1 - flat) * smooth(s / len));
  const geo = ringGeometry(rows.length);
  const pos = geo.attributes.position, q = new THREE.Quaternion(), axis = new THREE.Vector3(1, 0, 0);
  const c = new THREE.Vector3(), v = new THREE.Vector3(), side = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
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
  function bend(x, z) {
    const id = x.toFixed(3) + '|' + z.toFixed(3);
    if (id === key) return;
    key = id;
    const angle = Math.hypot(x, z);
    if (angle > 1e-4) axis.set(x / angle, 0, z / angle); else axis.set(1, 0, 0);
    centre(-r0, angle, c); pos.setXYZ(0, c.x, c.y, c.z);
    rows.forEach(([s, r], j) => {
      q.setFromAxisAngle(axis, centre(s, angle, c));
      for (let i = 0; i < SEG; i++) {
        const t = (i / SEG) * PI * 2;
        v.set(cos(t) * r, 0, sin(t) * r * flats[j]).applyQuaternion(q).add(c);
        pos.setXYZ(1 + j * SEG + i, v.x, v.y, v.z);
      }
    });
    centre(len + r1, angle, c); pos.setXYZ(pos.count - 1, c.x, c.y, c.z);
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
  const dome = round ? r : r * 0.6, sole = min(c.sole * thick, height * 0.4), ankle = max(sole * 1.2, min(c.ankle * thick, height * 0.9));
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
  for (let i = 1; i < 18; i++) { const a = (i / 18) * PI / 2; rows.push([height + dome * sin(a), r * cos(a), r * cos(a), 0]); }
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
  const weight = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = min(1, max(0, 1 - (rest.getY(i) + height - hold) / (height - hold)));
    weight[i] = 0.5 * k + 0.5 * smooth(k);
  }
  const toe = forward + fz - sole * 0.6, heel = forward - fz + sole * 0.6;   // where the rounded sole touches
  let key = '';
  function step(y, z, pitch) {
    const id = y.toFixed(4) + '|' + z.toFixed(4) + '|' + pitch.toFixed(3);
    if (id === key) return;
    key = id;
    const cp = cos(pitch), sp = sin(pitch);
    for (let i = 0; i < pos.count; i++) {
      const w = weight[i], ry = rest.getY(i) + height, rz = rest.getZ(i);
      pos.setY(i, ry - height + w * (ry * cp - rz * sp - ry + y));
      pos.setZ(i, rz + w * (ry * sp + rz * cp - rz + z));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere(); geo.computeBoundingBox();
  }
  // how far a tilted foot reaches below its own ankle line
  const reach = (pitch) => max(0, toe * sin(pitch), heel * sin(pitch));
  return { geo, step, reach, forward, footR: { x: fx, z: fz } };
}
export { smooth };
