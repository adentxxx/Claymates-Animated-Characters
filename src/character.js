import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeSDF, Surface, tightBox } from './sdf.js';
import { buildBodyGeometry, computeBounds, buildSocket, addSockets } from './mesher.js';
import { createBodyMaterial, createFurShells, createFaceMaterials, normalizeMaterial } from './materials.js';
import { armShape, createArm, legShape, createLeg, smooth } from './limbs.js';
import { FaceMap, Decal, oval, pill, heart as flatHeart, arc, flatMouthGeometry, layFlatMouth, cordMouthGeometry, layCordMouth, mouthInside, cordArc, cordCross, cross } from './face.js';
import { EMOTIONS, ANIMS, POSE_KEYS, newPose, computePose } from './animations.js';

const V3 = THREE.Vector3;
const Z = new V3(0, 0, 1), Y = new V3(0, 1, 0);
const clamp = (v, a = -1, b = 1) => Math.max(a, Math.min(b, v));
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (x) => x * x * (3 - 2 * x);
const FACE_KEYS = ['open', 'scale', 'brow', 'browLift', 'c', 'mo', 'w', 'smirk', 'wavy', 'tongue', 'blush'];

const furLength = (thin) => (thin ? 0.03 : 0.045);   // shorter than on the body: limbs are small

/* ---------- limb roots: the body flows into its arms and legs ---------- */
// A limb attached to the body (distance from body 0) grows out of a short stump that is part of
// the body mesh: a capsule of the limb's radius from inside the body out to the limb's pivot,
// blended in with a wide smooth union (see buildSocket in mesher.js). The limb's top is a ball of the same
// radius around the pivot, so it closes onto the stump's round end whichever way it turns.
const STUMP_R = 0.993;    // stump radius, as a share of the limb's: the limb always covers it
const ATTACHED = 0.005;   // distance from the body below which a limb grows out of it
// How far out along dir (from p) the limb can start without touching the blend: the first point
// whose distance from the bare body clears the stump's radius plus most of the blend width k.
function clearOut(sdf, p, dir, r, k, lo, hi) {
  const need = r * STUMP_R + k * 0.9;
  for (let s = lo; s < hi; s += r * 0.1) {
    if (sdf(p.x + dir.x * s, p.y + dir.y * s, p.z + dir.z * s) >= need) return s;
  }
  return hi;
}
// Where attached limbs pivot, in body space, from the bare body's surface. Each anchor runs from
// inside the body (from) out to the pivot (pos); out is the stump's length past the surface.
function limbAnchors(st, surf, box) {
  const res = { arms: [], legs: [] };
  const H = box.max.y - box.min.y;
  if (st.arms !== 'none' && (st.armGap || 0) < ATTACHED) {
    const r = armShape(st.arms, st.limbThick, st.armLength).r0;
    const y = box.min.y + H * st.armY;
    for (const side of [1, -1]) {
      const hit = surf.side(y, side);
      const p = hit ? new V3(hit.p.x - side * r * 0.15, y, hit.p.z * 0.5) : new V3(side * 0.4, y, 0);
      // the arm pivots just outside the surface: a stump sticking out sideways would read as a
      // second joint above the hanging arm. The blend fills the crease around the arm's root.
      const dir = new V3(side, 0, 0);
      const k = r * 0.9, out = r * 0.35;
      res.arms.push({ side, r, k, out, pos: p.clone().addScaledVector(dir, out), from: p.clone().addScaledVector(dir, -r * 1.2) });
    }
  }
  if (st.legs !== 'none' && (st.legGap || 0) < ATTACHED) {
    const cfg = legShape(st.legs), t = st.limbThick, r = cfg.r * t;
    const stand = cfg.len * st.legLength;
    const hw = surf.halfWidth(box.min.y + Math.min(0.2, H * 0.12));
    const hipX = Math.max(cfg.foot[0] * t * 1.08, Math.min(hw * 0.5, 0.36));
    for (const side of [1, -1]) {
      const hb = surf.bottom(side * hipX);
      const yb = hb ? hb.p.y : box.min.y;
      // as long as the blend needs to settle, but the foot keeps its sole and some of its rise
      const room = stand + (yb - box.min.y) - Math.max(cfg.sole * t * 2.2, r * 1.1);
      const k = r * 1.2, top = new V3(side * hipX, yb, 0), down = new V3(0, -1, 0);
      const clear = clearOut(surf.sdf, top, down, r, k, r * 0.5, r * 2.6);
      const out = Math.max(0, Math.min(clear, room));
      res.legs.push({ side, r, k, out, pos: new V3(side * hipX, yb - out, 0), from: new V3(side * hipX, yb + r * 1.5, 0) });
    }
  }
  return res;
}
const _m4 = new THREE.Matrix4(), _p = new V3();

function mesh(geo, mat) {
  return new THREE.Mesh(geo, mat);
}
function placeOnSurface(obj, hit, off = 0) {
  obj.position.copy(hit.p).addScaledVector(hit.n, off);
  obj.quaternion.setFromUnitVectors(Z, hit.n);
}
// the point of a glasses rim where the bridge starts, at the rim's current size
const rimEdge = (r) => new V3(r.half * r.g.scale.x, 0, 0).applyQuaternion(r.g.quaternion).add(r.g.position);
function heartShape(s) {
  const sh = new THREE.Shape();
  sh.moveTo(0, -1 * s);
  sh.bezierCurveTo(-0.2 * s, -0.75 * s, -1 * s, -0.35 * s, -1 * s, 0.25 * s);
  sh.bezierCurveTo(-1 * s, 0.8 * s, -0.4 * s, 1.05 * s, 0, 0.6 * s);
  sh.bezierCurveTo(0.4 * s, 1.05 * s, 1 * s, 0.8 * s, 1 * s, 0.25 * s);
  sh.bezierCurveTo(1 * s, -0.35 * s, 0.2 * s, -0.75 * s, 0, -1 * s);
  return sh;
}
function heartGeo(s) {
  const g = new THREE.ExtrudeGeometry(heartShape(s), { depth: s * 0.25, bevelEnabled: true, bevelThickness: s * 0.2, bevelSize: s * 0.15, bevelSegments: 4, curveSegments: 16 });
  g.center();
  return g;
}
function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
}

/* ---------- particle sprites ---------- */
let FX_TEX = null;
function fxTextures() {
  if (FX_TEX) return FX_TEX;
  const make = (draw) => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'); draw(g);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  FX_TEX = {
    heart: make((g) => {
      g.fillStyle = '#ff4d7d'; g.beginPath(); g.moveTo(64, 112);
      g.bezierCurveTo(10, 75, 6, 40, 30, 24); g.bezierCurveTo(48, 12, 62, 26, 64, 38);
      g.bezierCurveTo(66, 26, 80, 12, 98, 24); g.bezierCurveTo(122, 40, 118, 75, 64, 112); g.fill();
      g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.ellipse(40, 44, 10, 6, -0.6, 0, Math.PI * 2); g.fill();
    }),
    z: make((g) => { g.fillStyle = '#6b74ff'; g.font = '900 100px Unbounded, Arial Black, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Z', 64, 70); }),
    star: make((g) => {
      g.fillStyle = '#ffc531'; g.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? 22 : 56, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
      g.closePath(); g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = '#ffc531'; g.stroke(); g.fill();
    }),
    note: make((g) => { g.fillStyle = '#2b2b3a'; g.font = '900 104px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('♪', 64, 66); }),
  };
  return FX_TEX;
}

const BODY_CACHE = new Map();   // shape params + mesh cell → BufferGeometry (shared by all characters)

export class Character {
  constructor() {
    this.root = new THREE.Group();
    this.pelvis = new THREE.Group(); this.root.add(this.pelvis);
    this.squash = new THREE.Group(); this.pelvis.add(this.squash);
    this.local = new THREE.Group(); this.squash.add(this.local);
    this.legGroup = new THREE.Group(); this.root.add(this.legGroup);
    this.bodyMesh = new THREE.Mesh(new THREE.BufferGeometry());
    this.local.add(this.bodyMesh);
    this.furGroup = new THREE.Group(); this.local.add(this.furGroup);
    this.halo = null;
    this.parts = new THREE.Group(); this.local.add(this.parts);
    this.fx = new THREE.Group();
    this.fm = createFaceMaterials();
    this.time = 0;
    this.anim = null;
    this.cur = newPose();
    this.blendFrom = newPose();
    this.blendT = 1;
    this.face = {};
    for (const k of FACE_KEYS) this.face[k] = EMOTIONS.happy[k];
    this.eyeModes = ['base', 'base'];
    this.pendingModes = null;
    this.blinkT = -1; this.blinkClock = 0; this.nextBlink = 2;
    this.particles = new Map(); this.fxType = null;
    this.loopClip = null; // set while a seamless loop is being exported
    this.period = 6;
    this.jiggle = [];
    this.prevY = 0; this.prevPz = 0;
    this.ptr = { x: 0, y: 0 };
    this.baseY = 0;
    this.legH = 0;
    this.armFur = []; this.legFur = [];
    this.arms = []; this.legs = []; this.eyes = []; this.brows = []; this.blushes = [];
    this.mouthKey = '';
    this.browVis = 0;
    this.faceOff = 0;
  }

  /* ================= building ================= */
  buildBody(st, quality = 'high') {
    const sdf = makeSDF(st);
    // quality: 'high' | 'low' (fast preview while dragging) | a mesh cell size in world units
    const cell = typeof quality === 'number' ? quality : quality === 'low' ? 0.07 : 0.032;
    // meshing takes 100–300 ms: remember recent bodies, so going back to one is instant
    // the limb roots are part of the body mesh, so the limb settings that move them are in the key
    const arms = st.arms !== 'none' && (st.armGap || 0) < ATTACHED, legs = st.legs !== 'none' && (st.legGap || 0) < ATTACHED;
    const limbKey = [arms && st.arms, arms && st.armY, legs && st.legs, legs && st.legLength, (arms || legs) && st.limbThick].join('|');
    const key = [st.shape, st.width, st.height, st.depth, st.taper, limbKey, cell].join('|');
    let geo = BODY_CACHE.get(key);
    if (geo) { BODY_CACHE.delete(key); BODY_CACHE.set(key, geo); }      // most recently used last
    else {
      // bounds and limb anchors come from the bare body, the mesh from the body with limb roots
      const box = tightBox(sdf, computeBounds(sdf), quality === 'low' ? 16 : 24);   // a coarser probe while dragging
      const anchors = limbAnchors(st, new Surface(sdf, box), box);
      const roots = [...anchors.arms, ...anchors.legs].map((a) => ({ a: a.from, b: a.pos, r: a.r * STUMP_R, k: a.k }));
      // the bare body from the grid, the stumps and their fillets as fine patches (see buildSocket)
      geo = buildBodyGeometry(sdf, cell, quality !== 'low');
      const fine = quality === 'high' || cell < 0.05;        // drag previews and small roadmap characters: coarser
      geo = addSockets(geo, roots.map((root) => buildSocket(sdf, root, fine)));
      geo.userData.box = box;
      geo.userData.anchors = anchors;
      geo.userData.cached = quality !== 'low';                       // drag previews are not kept
      if (geo.userData.cached) {
        BODY_CACHE.set(key, geo);
        while (BODY_CACHE.size > 12) {
          const [k0, old] = BODY_CACHE.entries().next().value;
          BODY_CACHE.delete(k0);
          if (old !== geo && old !== this.bodyMesh.geometry) old.dispose();
        }
      }
    }
    const prev = this.bodyMesh.geometry;
    if (prev !== geo && !prev.userData.cached) prev.dispose();
    this.bodyMesh.geometry = geo;
    for (const m of this.furGroup.children) m.geometry = geo;
    this.sdf = sdf;
    this.box = geo.userData.box.clone();          // the bare body: limb roots do not count
    this.anchors = geo.userData.anchors;
    this.surf = new Surface(sdf, this.box);
    this.faceMap = new FaceMap(this.surf);
    this.local.position.y = -this.box.min.y;
    this.syncBounds();
  }

  syncBounds() {
    const bb = this.box;
    for (const mat of [this.bodyMat, this.armMat, this.legMat, this.partMat]) {
      const u = mat && (mat.userData.uniforms || mat.uniforms);
      if (u && u.uYmin) { u.uYmin.value = bb.min.y; u.uYmax.value = bb.max.y; }
    }
  }

  applyMaterial(st) {
    const kind = normalizeMaterial(st.material);
    this.kind = kind;
    for (const m of [this.bodyMat, this.armMat, this.legMat, this.partMat, ...this.armFur, ...this.legFur]) m && m.dispose();
    for (const s of this.furGroup.children) s.material.dispose();
    this.bodyMat = createBodyMaterial(kind, st.color, true, st.color2);
    this.partMat = createBodyMaterial(kind, st.color, false, st.color2);
    // arms and legs: the body's material unless they have their own
    const limbColor = st.limbSame ? st.color : st.limbColor;
    const own = (k) => (k && k !== 'same' ? normalizeMaterial(k) : kind);
    const armKind = own(st.armMat), legKind = own(st.legMat);
    const fur = (k) => (k === 'plush' ? createFurShells(limbColor, { count: 12, length: 0.045, density: 110, limb: true }) : []);
    this.armMat = createBodyMaterial(armKind, limbColor, false, st.color2);
    this.legMat = createBodyMaterial(legKind, limbColor, false, st.color2);
    this.armFur = fur(armKind); this.legFur = fur(legKind);
    this.bodyMesh.material = this.bodyMat;
    this.faceOff = kind === 'plush' ? 0.05 : 0;
    this.flatOff = kind === 'plush' ? 0.066 : 0.004;      // flat pieces lie on the tips of the fur
    const geo = this.bodyMesh.geometry;

    this.furGroup.clear();
    if (kind === 'plush') for (const m of createFurShells(st.color)) this.furGroup.add(new THREE.Mesh(geo, m));

    // face ink: tinted strokes for the glow look, near-black otherwise
    const ink = kind === 'glow' ? new THREE.Color(st.color).lerp(new THREE.Color(st.color2), 0.3).multiplyScalar(0.55) : new THREE.Color(0x15151c);
    this.fm.black.color.copy(ink); this.fm.flatInk.color.copy(ink); this.fm.cord.color.copy(ink);
    this.fm.mouth.color.copy(kind === 'glow' ? ink : new THREE.Color(0x3b1422));
    for (const m of [this.fm.black, this.fm.flatInk, this.fm.cord]) { m.transparent = kind === 'glow'; m.opacity = kind === 'glow' ? 0.85 : 1; }

    if (this.box) this.syncBounds();
    const fix = (o) => {
      if (o.userData.mat === 'arm') o.material = this.armMat;
      if (o.userData.mat === 'leg') o.material = this.legMat;
      if (o.userData.mat === 'part') o.material = this.partMat;
    };
    this.parts.traverse(fix);
    this.legGroup.traverse(fix);
    this.syncTransmission();
  }

  // A transmissive (glass) body refracts every opaque object around it, which shows a mirrored
  // second copy of the face, limbs and accessories on the glass. three.js leaves transparent
  // objects out of that refraction pass, so for glass the extra parts are flagged transparent.
  syncTransmission() {
    // glass and glow are both transmissive
    const refractive = this.kind === 'glass' || this.kind === 'glow';
    const visit = (o) => {
      if (!o.isMesh || !o.material) return;
      const m = o.material;
      if (m.transmission > 0) return; // transmissive parts are already left out of the pass
      const want = refractive || m.opacity < 1;
      if (m.transparent !== want) { m.transparent = want; m.needsUpdate = true; }
    };
    this.parts.traverse(visit);
    this.legGroup.traverse(visit);
  }

  // an arm or a leg ('arm' | 'leg') with its fur, if it has any
  addLimb(group, geo, which, thin) {
    const m = mesh(geo, which === 'arm' ? this.armMat : this.legMat);
    m.userData.mat = which;
    group.add(m);
    const shells = which === 'arm' ? this.armFur : this.legFur;
    for (const s of shells) {
      s.userData.uniforms.uLen.value = furLength(thin);
      group.add(mesh(geo, s));
    }
  }
  partMesh(geo) { const m = mesh(geo, this.partMat); m.userData.mat = 'part'; return m; }

  buildParts(st) {
    const disposeTree = (g) => g.traverse((o) => { if (o.geometry && o !== this.mouthMesh) o.geometry.dispose(); });
    disposeTree(this.parts); disposeTree(this.legGroup);
    if (this.mouthMesh) this.mouthMesh.geometry.dispose();
    this.parts.clear(); this.legGroup.clear();
    this.jiggle = [];
    this.glasses = null;
    const box = this.box, H = box.max.y - box.min.y;
    const L = this.L = {};
    L.es = st.eyeSize;
    L.eyeY = box.min.y + H * st.faceY;
    L.eyeDX = st.eyeSpacing * 0.5;
    L.mouthY = L.eyeY - (0.1 + 0.22 * st.mouthGap) * Math.max(0.85, st.eyeSize * 0.9);
    this.buildEyes(st);
    this.buildBrows(st);
    this.buildBlush(st);
    this.buildMouth(st);
    this.buildArms(st);
    this.buildLegs(st);
    this.buildAccessories(st);
    this.mouthKey = '';
    this.syncTransmission();
  }

  // the same eyes drawn on the surface: every mode is a list of flat shapes
  buildFlatEyes(st) {
    const fm = this.fm, s = st.eyeSize, ink = fm.flatInk;
    for (const side of [1, -1]) {
      const shine = (x, y, r, layer) => (st.shine ? [new Decal(oval(r * s, r * s), fm.flatShine, layer, x * s, y * s)] : []);
      let base = [], pupil = [];
      switch (st.eyes) {
        case 'dots': base = [new Decal(oval(0.066 * s, 0.079 * s), ink), ...shine(0.022, 0.035, 0.015, 1)]; break;
        case 'googly':
          base = [new Decal(oval(0.13 * s, 0.1365 * s), fm.flatWhite)];
          pupil = [new Decal(oval(0.066 * s, 0.066 * s), ink, 1), ...shine(0.024, 0.026, 0.015, 2)];
          break;
        case 'ovals': base = [new Decal(oval(0.051 * s, 0.088 * s), fm.flatWhite)]; break;
        case 'lines': base = [new Decal(pill(0.044 * s, 0.129 * s, 0.022 * s), ink)]; break;
        case 'pixel': base = [new Decal(pill(0.085 * s, 0.15 * s, 0.02 * s), ink), ...shine(0.016, 0.045, 0.013, 1)]; break;
      }
      const modes = {
        base: [...base, ...pupil],
        happy: [new Decal(arc(0.055 * s, 0.017 * s, 1, -0.025 * s), ink)],
        sleep: [new Decal(arc(0.055 * s, 0.017 * s, -1, 0.015 * s), ink)],
        heart: [new Decal(flatHeart(heartShape(0.085 * s)), fm.flatPink)],
        x: [new Decal(cross(0.05 * s, 0.016 * s), ink)],
      };
      for (const k in modes) for (const d of modes[k]) this.parts.add(d);
      this.eyes.push({ flat: true, side, pupil, hasPupil: pupil.length > 0, modes, none: st.eyes === 'none' });
    }
  }

  buildEyes(st) {
    const fm = this.fm, s = st.eyeSize;
    this.eyes = [];
    if (st.eyeStyle === 'flat') { this.buildFlatEyes(st); return; }
    for (const side of [1, -1]) {
      const g = new THREE.Group(); this.parts.add(g);
      const base = new THREE.Group();
      let pupil = null;
      const shine = (parent, x, y, z, r) => {
        if (!st.shine) return;
        const h = mesh(new THREE.SphereGeometry(r, 12, 8), fm.shine, false);
        h.position.set(x, y, z); parent.add(h);
      };
      switch (st.eyes) {
        case 'dots': {
          const m = mesh(new THREE.SphereGeometry(0.066 * s, 28, 18), fm.black, false);
          m.scale.set(1, 1.2, 0.55); base.add(m);
          shine(base, 0.022 * s, 0.035 * s, 0.03 * s, 0.017 * s);
          break;
        }
        case 'googly': {
          const w = mesh(new THREE.SphereGeometry(0.13 * s, 36, 24), fm.white);
          w.scale.set(1, 1.05, 0.6); base.add(w);
          pupil = new THREE.Group();
          const p = mesh(new THREE.SphereGeometry(0.066 * s, 28, 18), fm.black, false);
          p.scale.set(1, 1, 0.5); pupil.add(p);
          shine(pupil, 0.024 * s, 0.026 * s, 0.03 * s, 0.017 * s);
          pupil.position.z = 0.058 * s;
          base.add(pupil);
          break;
        }
        case 'ovals': {
          const m = mesh(new THREE.SphereGeometry(0.068 * s, 28, 18), fm.white, false);
          m.scale.set(0.75, 1.3, 0.45); base.add(m);
          break;
        }
        case 'lines': {
          const m = mesh(new THREE.CapsuleGeometry(0.022 * s, 0.085 * s, 12, 28), fm.black, false);
          m.scale.z = 0.6; base.add(m);
          break;
        }
        case 'pixel': {
          const m = mesh(new RoundedBoxGeometry(0.085 * s, 0.15 * s, 0.04 * s, 3, 0.02 * s), fm.black, false);
          base.add(m);
          shine(base, 0.016 * s, 0.045 * s, 0.022 * s, 0.014 * s);
          break;
        }
      }
      // every raised eye is the same glossy ink, so a wink or closed eye matches the open one
      const happy = mesh(cordArc(0.055 * s, 0.017 * s), fm.black, false);
      happy.position.y = -0.025 * s;
      const sleep = mesh(cordArc(0.055 * s, 0.017 * s), fm.black, false);
      sleep.rotation.z = Math.PI; sleep.position.y = 0.015 * s;
      const heart = mesh(heartGeo(0.075 * s), fm.pink, false);
      heart.position.z = 0.01;
      const x = mesh(cordCross(0.05 * s, 0.016 * s), fm.black, false);
      x.scale.z = 0.7;
      g.add(base, happy, sleep, heart, x);
      this.eyes.push({ g, side, base, pupil, modes: { base, happy, sleep, heart, x }, none: st.eyes === 'none' });
    }
  }

  buildBrows(st) {
    this.brows = [];
    for (const side of [1, -1]) {
      if (st.browStyle === 'flat') {
        const decal = new Decal(pill(0.116 * st.eyeSize, 0.036 * st.eyeSize, 0.018 * st.eyeSize), this.fm.flatInk);
        this.parts.add(decal); this.brows.push({ decal, side });
        continue;
      }
      const g = new THREE.Group();
      const inner = new THREE.Group();
      const m = mesh(new THREE.CapsuleGeometry(0.018 * st.eyeSize, 0.08 * st.eyeSize, 12, 28), this.fm.cord, false);
      m.rotation.z = Math.PI / 2; m.scale.z = 0.6;
      inner.add(m); g.add(inner); this.parts.add(g);
      this.brows.push({ g, inner, side });
    }
  }

  buildMouth(st) {
    this.mouthFlat = st.mouthStyle !== 'volume';
    this.mouthMesh = this.mouthFlat ? mesh(flatMouthGeometry(), this.fm.mouth) : mesh(cordMouthGeometry(), this.fm.cord);
    this.mouthMesh.renderOrder = 2;
    this.mouthMesh.visible = st.mouth;
    this.parts.add(this.mouthMesh);
    this.tongue = this.mouthFlat ? new Decal(oval(0.05, 0.05), this.fm.flatTongue, 1) : mesh(new THREE.SphereGeometry(0.05, 32, 20), this.fm.tongue, false);
    this.tongue.visible = false;
    this.parts.add(this.tongue);
    this.tear = mesh(new THREE.SphereGeometry(0.028, 16, 12), this.fm.tear, false);
    this.tear.visible = false;
    this.parts.add(this.tear);
  }

  // pink cheeks under the eyes; their strength follows the emotion (and the shy animation)
  buildBlush(st) {
    this.blushes = [];
    const L = this.L;
    // flat decal that follows the face surface (no volume); soft edge comes from the alpha map
    const rx = 0.12 * L.es, ry = 0.08 * L.es, N = 10, off = 0.004 + this.faceOff;
    for (const side of [1, -1]) {
      const cx = side * (L.eyeDX + 0.1 * L.es), cy = L.eyeY - 0.11 * L.es;
      const pos = [], uv = [], idx = [];
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const u = i / N, v = j / N, x = cx + (u * 2 - 1) * rx, y = cy + (v * 2 - 1) * ry;
        const hit = this.surf.frontSafe(x, y);
        pos.push(hit.p.x + hit.n.x * off, hit.p.y + hit.n.y * off, hit.p.z + hit.n.z * off);
        uv.push(u, v);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const m = mesh(geo, this.fm.blush, false);
      m.renderOrder = 1;
      m.visible = st.blush;
      this.parts.add(m);
      this.blushes.push(m);
    }
  }

  buildArms(st) {
    this.arms = [];
    if (st.arms === 'none') return;
    const shape = armShape(st.arms, st.limbThick, st.armLength);
    const { r0, r1, len, radius } = shape;
    const box = this.box;
    const y = box.min.y + (box.max.y - box.min.y) * st.armY;
    // away from the body: first out of the surface, then `gap` further, so the arm floats
    const gap = st.armGap || 0, out = smooth(gap / 0.1);
    for (const side of [1, -1]) {
      const shoulder = new THREE.Group();
      // attached: the arm pivots at the end of the stump the body grows for it, and the stump
      // makes the top of the arm
      const root = this.anchors.arms.find((a) => a.side === side);
      let armShape = shape;
      if (root) {
        shoulder.position.copy(root.pos);
        const l = Math.max(len - root.out, len * 0.45);
        armShape = { ...shape, len: l };
      } else {
        const hit = this.surf.side(y, side);
        const x = (hit ? hit.p.x : side * 0.4) + side * (r0 * (1.3 * out - 0.3) + gap);
        shoulder.position.set(x, y, hit ? hit.p.z * 0.5 : 0);
      }
      const x = shoulder.position.x;
      const { geo, bend } = createArm(armShape);
      this.addLimb(shoulder, geo, 'arm', st.arms === 'noodle');
      // at rest the arm lies along the side: the smallest angle where the hand only touches the body
      let rest = 0.3;
      const clear = (a) => [0.5, 0.75, 1].every((u) => {
        const s = armShape.len * u, r = armShape.radius(u);
        return this.sdf(x + side * Math.sin(a) * s, shoulder.position.y - Math.cos(a) * s, shoulder.position.z) > r * (0.7 + 0.3 * out) + gap * 0.6;
      });
      while (rest < 1.5 && !clear(rest)) rest += 0.04;
      this.parts.add(shoulder);
      this.arms.push({ shoulder, bend, side, rest });
    }
    // the same angle on both sides, so the arms always look even
    const rest = Math.max(...this.arms.map((a) => a.rest));
    for (const a of this.arms) a.rest = rest;
  }

  buildLegs(st) {
    this.legs = []; this.legH = 0;
    // half sizes of the underside: a leaning body must not dip an edge into the floor
    {
      const b = this.box, y = b.min.y + (b.max.y - b.min.y) * 0.06;
      const k = Math.min(1, this.surf.halfWidth(y) / ((b.max.x - b.min.x) / 2));
      this.under = { x: this.surf.halfWidth(y), z: (b.max.z - b.min.z) / 2 * k };
    }
    if (st.legs === 'none') return;
    const cfg = legShape(st.legs), t = st.limbThick, r = cfg.r * t;
    // leg length under the body (a furry belly hangs lower and would hide short legs)
    const stand = cfg.len * st.legLength + (this.kind === 'plush' ? 0.05 : 0);
    const gap = st.legGap || 0, out = smooth(gap / 0.1);
    const thin = st.legs === 'thin';
    const furry = this.legFur.length ? furLength(thin) * 0.7 : 0;   // the fur under the sole stands on the floor
    this.legH = stand + gap + furry;
    const box = this.box;
    const hw = this.surf.halfWidth(box.min.y + Math.min(0.2, (box.max.y - box.min.y) * 0.12));
    const hipX = Math.max(cfg.foot[0] * t * 1.08, Math.min(hw * 0.5, 0.36));
    for (const side of [1, -1]) {
      const root = this.anchors.legs.find((a) => a.side === side);
      const hip = new THREE.Group();
      let h;
      if (root) {
        // attached: the hip is the end of the stump under the body and rides on it every frame
        h = Math.max(0.06, stand + root.pos.y - box.min.y);
        hip.position.set(root.pos.x, h + furry, root.pos.z);
      } else {
        const hb = this.surf.bottom(side * hipX);
        const yb = hb ? hb.p.y : box.min.y;
        // the whole rounded top stays below the body
        h = Math.max(0.06, stand + (yb - box.min.y) + 0.05 * (1 - out) - r * 0.6 * out);
        hip.position.set(side * hipX, h + furry, 0);
      }
      const { geo, step, reach, forward, footR } = createLeg(st.legs, t, h, Boolean(root));
      this.addLimb(hip, geo, 'leg', thin);
      this.legGroup.add(hip);
      // up, z: where the foot is (height over the floor, forward), updated every frame and used by the shadow
      this.legs.push({ hip, side, h, step, reach, forward, footR, up: 0, z: forward, root, rest: hip.position.clone() });
    }
  }

  buildAccessories(st) {
    // accessories use the same material type as the body, each in its own colour
    for (const m of this.accMats || []) m.dispose();
    this.accMats = [];
    const cache = {};
    const accM = (color) => {
      if (cache[color]) return cache[color];
      const m = createBodyMaterial(this.kind || 'matte', color, false, st.color2);
      const u = m.userData.uniforms;
      if (u && u.uYmin) { u.uYmin.value = -0.3; u.uYmax.value = 0.4; }
      this.accMats.push(m);
      return (cache[color] = m);
    };
    const GOLD = accM('#ffc53d'), LEAF = accM('#5ccc4a'), LENS = accM('#24242c');
    const A = accM(st.accColor);
    // double-sided transmissive (glass/glow) parts get drawn into the refraction buffer and
    // show up mirrored on the body, so they stay single-sided
    const twoSided = (m) => { if (!(m.transmission > 0)) m.side = THREE.DoubleSide; return m; };
    twoSided(A);
    const G = accM(st.glassColor);
    const S = this.surf, box = this.box, k = st.accSize, L = this.L, fm = this.fm;
    const top = S.top(0) || { p: new V3(0, box.max.y, 0), n: Y.clone() };
    const hw = S.halfWidth(top.p.y - 0.22);
    const R = Math.max(0.3, Math.min(0.68, hw * 1.05)) * k;
    const onTop = (obj, hit, upBlend = 1.2) => {
      const n = hit.n.clone().addScaledVector(Y, upBlend).normalize();
      obj.position.copy(hit.p);
      obj.quaternion.setFromUnitVectors(Y, n);
      this.parts.add(obj);
    };
    const wobbly = (obj, gain = 1) => { this.jiggle.push({ obj, a: 0, v: 0, gain }); return obj; };

    /* ---- head ---- */
    switch (st.head) {
      case 'beret': {
        const g = new THREE.Group();
        const c = mesh(new THREE.SphereGeometry(R * 1.12, 48, 24), A); c.scale.set(1, 0.36, 1); c.position.y = R * 0.06;
        const nub = mesh(new THREE.SphereGeometry(R * 0.13, 16, 12), A); nub.position.y = R * 0.06 + R * 1.12 * 0.34;
        g.add(c, nub);
        onTop(g, top); g.rotateZ(-0.22); g.rotateX(-0.08);
        break;
      }
      case 'cap': {
        const g = new THREE.Group();
        const dome = mesh(new THREE.SphereGeometry(R * 1.02, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), A); dome.scale.y = 0.8; dome.position.y = -R * 0.28;
        const brim = mesh(new THREE.CylinderGeometry(R * 0.95, R * 0.95, 0.035, 40), A); brim.scale.set(0.85, 1, 0.8); brim.position.set(0, -R * 0.26, R * 0.72);
        const btn = mesh(new THREE.SphereGeometry(R * 0.1, 16, 12), A); btn.position.y = -R * 0.28 + R * 1.02 * 0.8;
        g.add(dome, brim, btn);
        onTop(g, top); g.rotateY(-0.25);
        break;
      }
      case 'crown': {
        const g = new THREE.Group();
        const gold = twoSided(GOLD);
        const band = mesh(new THREE.CylinderGeometry(R * 0.72, R * 0.78, R * 0.42, 48, 1, true), gold); band.position.y = R * 0.08;
        g.add(band);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          const sp = mesh(new THREE.ConeGeometry(R * 0.16, R * 0.38, 16), GOLD);
          sp.position.set(Math.sin(a) * R * 0.72, R * 0.08 + R * 0.21 + R * 0.17, Math.cos(a) * R * 0.72);
          const b = mesh(new THREE.SphereGeometry(R * 0.06, 12, 8), GOLD); b.position.copy(sp.position); b.position.y += R * 0.2;
          g.add(sp, b);
        }
        const jewel = mesh(new THREE.SphereGeometry(R * 0.08, 16, 12), accM('#ff3d6e')); jewel.position.set(0, R * 0.08, R * 0.77); jewel.scale.z = 0.6;
        g.add(jewel);
        onTop(g, top); g.rotateZ(0.12);
        break;
      }
      case 'party': {
        const g = new THREE.Group();
        const cone = mesh(new THREE.ConeGeometry(R * 0.55, R * 1.4, 40), A); cone.position.y = R * 0.6;
        const pom = mesh(new THREE.SphereGeometry(R * 0.17, 20, 14), accM('#ffffff')); pom.position.y = R * 1.32;
        g.add(cone, pom);
        onTop(g, top); g.rotateZ(0.18);
        break;
      }
      case 'sprout': {
        const g = new THREE.Group(); const w = new THREE.Group(); g.add(w);
        const curve = new THREE.CatmullRomCurve3([new V3(0, -0.05, 0), new V3(0.02, 0.12, 0), new V3(-0.015, 0.24, 0)].map(v => v.multiplyScalar(k)));
        w.add(mesh(new THREE.TubeGeometry(curve, 16, 0.022 * k, 10), LEAF));
        for (const sd of [1, -1]) {
          const lf = mesh(new THREE.SphereGeometry(0.1 * k, 20, 12), LEAF);
          lf.scale.set(1, 0.22, 0.5); lf.position.set(sd * 0.09 * k, 0.26 * k, 0); lf.rotation.z = sd * 0.45;
          w.add(lf);
        }
        onTop(g, top); wobbly(w, 1.3);
        break;
      }
      case 'antenna': {
        const g = new THREE.Group(); const w = new THREE.Group(); g.add(w);
        const st2 = mesh(new THREE.CylinderGeometry(0.016 * k, 0.016 * k, 0.34 * k, 10), accM('#2a2a33')); st2.position.y = 0.14 * k;
        const ball = mesh(new THREE.SphereGeometry(0.07 * k, 20, 14), A); ball.position.y = 0.33 * k;
        w.add(st2, ball);
        onTop(g, top); wobbly(w, 1.6);
        break;
      }
      case 'bunny': {
        for (const side of [1, -1]) {
          const h = S.top(side * Math.min(0.18, hw * 0.5)) || top;
          const g = new THREE.Group(); const w = new THREE.Group(); g.add(w);
          const ear = this.partMesh(new THREE.CapsuleGeometry(0.085 * k, 0.42 * k, 8, 16)); ear.position.y = 0.24 * k; ear.scale.z = 0.7;
          w.add(ear);
          onTop(g, h, 0.8); g.rotateZ(-side * 0.14);
          wobbly(w, 1);
        }
        break;
      }
      case 'cat': {
        for (const side of [1, -1]) {
          const h = S.top(side * Math.min(0.3, hw * 0.55)) || top;
          const g = new THREE.Group();
          const ear = this.partMesh(new THREE.ConeGeometry(0.15 * k, 0.28 * k, 28)); ear.position.y = 0.1 * k; ear.scale.z = 0.7;
          g.add(ear);
          onTop(g, h, 0.4); g.rotateZ(-side * 0.15);
        }
        break;
      }
      case 'bow': {
        const h = S.top(hw * 0.45) || top;
        const g = new THREE.Group();
        for (const sd of [1, -1]) {
          const lobe = mesh(new THREE.SphereGeometry(0.1 * k, 24, 16), A);
          lobe.scale.set(1.2, 0.75, 0.5); lobe.position.x = sd * 0.11 * k; lobe.rotation.z = sd * 0.35;
          g.add(lobe);
        }
        const knot = mesh(new THREE.SphereGeometry(0.048 * k, 16, 12), A); g.add(knot);
        onTop(g, h, 0.3); g.rotateZ(-0.35); g.translateY(0.03);
        break;
      }
      case 'halo': {
        const g = new THREE.Group();
        const ring = mesh(new THREE.TorusGeometry(R * 0.7, 0.03, 14, 56), GOLD); ring.rotation.x = Math.PI / 2;
        g.add(ring);
        g.position.copy(top.p); g.position.y += 0.25;
        this.parts.add(g);
        this.halo = g; this.haloY = g.position.y;
        break;
      }
    }
    if (st.head !== 'halo') this.halo = null;

    /* ---- eyewear: two rims and a bridge, no temples (they stuck out and broke up in fur) ---- */
    if (st.eyewear !== 'none') {
      // googly eyes are big: the rims hug the outline of the white, sit right at its base and grow
      // with it (updateGlasses). Around the smaller eyes the glasses hover a little in front.
      const hug = st.eyes === 'googly', es = L.es;
      const rr = hug ? 0.13 * es + 0.012 : 0.1 * es + 0.03;
      const off = (hug ? 0.03 : 0.075 + 0.02 * es) + this.faceOff;
      const rims = [];
      for (const side of [1, -1]) {
        const hit = S.frontSafe(side * L.eyeDX, L.eyeY);
        const g = new THREE.Group();
        let half = rr; // from the rim centre to its edge, where the bridge starts
        if (st.eyewear === 'round') {
          g.add(mesh(new THREE.TorusGeometry(rr, 0.017, 12, 56), G));
        } else if (st.eyewear === 'sun') {
          half = hug ? rr : rr * 1.08;
          g.add(mesh(new THREE.TorusGeometry(half, 0.024, 12, 56), G));
          let lens;
          if (hug) { // a domed lens, or the eyeball would poke through a flat one
            lens = mesh(new THREE.SphereGeometry(half, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), LENS);
            lens.scale.y = 0.78;
          } else lens = mesh(new THREE.CylinderGeometry(half, half, 0.02, 44), LENS);
          lens.rotation.x = Math.PI / 2;
          g.add(lens);
        } else if (st.eyewear === 'geek') {
          const w = hug ? 0.26 * es + 0.09 : rr * 2.5, h = hug ? 0.273 * es + 0.08 : rr * 2.0;
          const shp = roundedRect(w, h, rr * 0.5);
          shp.holes.push(roundedRect(w - 0.07, h - 0.07, rr * 0.38));
          const geo = new THREE.ExtrudeGeometry(shp, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 3, curveSegments: 10 });
          geo.center();
          g.add(mesh(geo, G));
          half = w / 2;
        }
        if (hug && st.eyewear !== 'geek') for (const m of g.children) m.scale[m.rotation.x ? 'z' : 'y'] *= 1.05; // the white is slightly taller than wide
        placeOnSurface(g, hit, off);
        if (!hug) { // keep glasses level
          const fwd = hit.n.clone(); fwd.y *= 0.4; fwd.normalize();
          g.quaternion.setFromUnitVectors(Z, fwd);
        }
        this.parts.add(g);
        rims.push({ g, half: -side * half });
      }
      const [pA, pB] = rims.map(rimEdge);
      const gap = pA.x - pB.x;
      let bridge = null;
      if (gap > 0.01) {
        const c = pA.clone().add(pB).multiplyScalar(0.5);
        const mid = new V3(0, 0.02, 0.03);
        // the middle of the bridge stays clear of a bulging body
        mid.z = Math.max(mid.z, 2 * (S.frontSafe(c.x, c.y).p.z + 0.025 + this.faceOff - c.z));
        bridge = mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(pA.sub(c), mid, pB.sub(c)), 12, 0.016, 8), G);
        bridge.position.copy(c);
        this.parts.add(bridge);
      }
      if (hug) this.glasses = { rims, bridge, gap };
    }

    /* ---- neck ---- */
    const ny = L.mouthY - 0.14 * k;
    if (st.neck === 'tie') {
      const knot = new THREE.Shape();
      knot.moveTo(-0.055, 0); knot.lineTo(0.055, 0); knot.lineTo(0.04, -0.075); knot.lineTo(-0.04, -0.075); knot.closePath();
      const blade = new THREE.Shape();
      blade.moveTo(-0.035, -0.088); blade.lineTo(0.035, -0.088); blade.lineTo(0.075, -0.33); blade.lineTo(0, -0.41); blade.lineTo(-0.075, -0.33); blade.closePath();
      const opts = { depth: 0.02, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 6 };
      const g = new THREE.Group(); const inner = new THREE.Group(); g.add(inner);
      inner.add(mesh(new THREE.ExtrudeGeometry(knot, opts), A), mesh(new THREE.ExtrudeGeometry(blade, opts), A));
      inner.scale.setScalar(k); inner.position.y = 0.2 * k; inner.position.z = -0.016;
      const hit = S.frontSafe(0, ny - 0.2 * k);
      placeOnSurface(g, hit, 0.035);
      this.parts.add(g);
    } else if (st.neck === 'bowtie') {
      // classic bow tie: two wings that flare out from a small knot
      const g = new THREE.Group();
      const opts = { depth: 0.016 * k, bevelEnabled: true, bevelThickness: 0.016 * k, bevelSize: 0.012 * k, bevelSegments: 5, curveSegments: 12 };
      for (const sd of [1, -1]) {
        const w = new THREE.Shape(), p = (x, y) => [sd * x * k, y * k];
        w.moveTo(...p(0, 0.02));
        w.bezierCurveTo(...p(0.05, 0.03), ...p(0.09, 0.075), ...p(0.142, 0.084));
        w.quadraticCurveTo(...p(0.168, 0.086), ...p(0.165, 0.06));
        w.quadraticCurveTo(...p(0.152, 0), ...p(0.165, -0.06));
        w.quadraticCurveTo(...p(0.168, -0.086), ...p(0.142, -0.084));
        w.bezierCurveTo(...p(0.09, -0.075), ...p(0.05, -0.03), ...p(0, -0.02));
        w.closePath();
        const wing = mesh(new THREE.ExtrudeGeometry(w, opts), A);
        wing.rotation.y = sd * 0.12; // the wings follow the body round
        g.add(wing);
      }
      const knot = mesh(new RoundedBoxGeometry(0.058 * k, 0.07 * k, 0.06 * k, 4, 0.02 * k), A);
      knot.position.z = 0.014 * k;
      g.add(knot);
      placeOnSurface(g, S.frontSafe(0, ny), 0.035 + this.faceOff);
      this.parts.add(g);
    } else if (st.neck === 'scarf') {
      const y = ny - 0.02;
      const pts = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const dir = new V3(Math.sin(a), 0, Math.cos(a));
        const h = S.hit(new V3(dir.x * 3, y, dir.z * 3), dir.clone().negate(), 3.5);
        if (h) pts.push(h.p.addScaledVector(dir, 0.045 * k));
      }
      if (pts.length > 6) {
        const curve = new THREE.CatmullRomCurve3(pts, true);
        this.parts.add(mesh(new THREE.TubeGeometry(curve, 96, 0.075 * k, 14, true), A));
        const tail = mesh(new THREE.CapsuleGeometry(0.06 * k, 0.26 * k, 8, 14), A);
        const p0 = pts[2];
        tail.position.set(p0.x, y - 0.17 * k, p0.z + 0.03); tail.rotation.z = 0.15; tail.scale.z = 0.6;
        this.parts.add(tail);
      }
    }
  }

  /* ================= runtime ================= */
  // Sine that repeats a whole number of times per animation loop (frequency rounded to fit),
  // so secondary wobbles never break the seam of an exported loop.
  lsin(t, freq, phase = 0) {
    const P = this.period;
    const n = Math.max(1, Math.round((freq * P) / (Math.PI * 2)));
    return Math.sin((n * Math.PI * 2 * t) / P + phase);
  }

  // Prepare a seamless loop: drop every transition and random state so the character
  // is a pure function of animation time. clipDur is the clip length in animation seconds.
  beginLoop(st, clipDur) {
    this.setAnim(st.anim);
    this.blendT = 1;
    const E = EMOTIONS[st.emotion] || EMOTIONS.neutral;
    for (const k of FACE_KEYS) this.face[k] = E[k] ?? 0;
    const P = newPose(); computePose(st.anim, 0, P);
    this.eyeModes = (P.forceEyes ? [P.forceEyes, P.forceEyes] : E.eyes).slice();
    this.pendingModes = null; this.blinkT = -1;
    this.ptr.x = this.ptr.y = 0;
    this.loopClip = { dur: clipDur };
    this.clearParticles();
  }
  endLoop() { this.loopClip = null; this.blinkClock = 0; }

  setAnim(name) {
    if (this.anim === name) return;
    if (this.anim !== null) {
      for (const k of POSE_KEYS) this.blendFrom[k] = this.cur[k];
      this.blendT = 0;
    }
    this.anim = name;
  }

  update(realDt, st, pointer) {
    const dt = Math.min(realDt, 1 / 20);
    this.setAnim(st.anim);
    this.time += dt * st.speed;
    const t = this.time;
    this.period = (ANIMS[st.anim] || ANIMS.idle).period;
    const P = newPose();
    computePose(st.anim, t, P);

    // cursor follow (smoothed)
    const kp = 1 - Math.exp(-dt * 6);
    const tx = st.follow && pointer.active ? pointer.x : 0, ty = st.follow && pointer.active ? pointer.y : 0;
    this.ptr.x += (tx - this.ptr.x) * kp; this.ptr.y += (ty - this.ptr.y) * kp;
    if (st.follow) {
      P.lookX = clamp(P.lookX * 0.35 + this.ptr.x * 1.3);
      P.lookY = clamp(P.lookY * 0.35 + this.ptr.y * 1.1);
      P.rootRotY += this.ptr.x * 0.3;
      P.px -= this.ptr.y * 0.06;
    }

    // blend between animations
    this.blendT = Math.min(1, this.blendT + dt / 0.4);
    const w = ease(this.blendT);
    const c = this.cur;
    for (const k of POSE_KEYS) {
      const a = this.blendFrom[k], b = P[k];
      c[k] = k === 'rootRotY' ? a + wrapPi(b - a) * w : a + (b - a) * w;
    }

    // face targets
    const E = EMOTIONS[st.emotion] || EMOTIONS.neutral;
    const kf = 1 - Math.exp(-dt * 10);
    for (const k of FACE_KEYS) this.face[k] += ((E[k] ?? 0) - this.face[k]) * kf;

    // eye modes & blinking
    const want = P.forceEyes ? [P.forceEyes, P.forceEyes] : E.eyes;
    if ((want[0] !== this.eyeModes[0] || want[1] !== this.eyeModes[1]) && !this.pendingModes) this.pendingModes = want.slice();
    this.blinkClock += realDt;
    let blinkK = 1;
    if (this.loopClip) {
      // loop export: blinks at fixed points of the clip instead of random moments
      if (st.blink) {
        const D = this.loopClip.dur, half = 0.085 * st.speed;
        const at = D > 5 ? [0.3, 0.78] : [0.4];
        const u = ((t % D) + D) % D;
        for (const f of at) {
          const d = Math.abs(u - f * D);
          if (d < half) blinkK = Math.min(blinkK, d / half);
        }
      }
    } else if (this.blinkT < 0 && (this.pendingModes || (st.blink && this.blinkClock > this.nextBlink))) this.blinkT = 0;
    if (!this.loopClip && this.blinkT >= 0) {
      this.blinkT += realDt;
      const ph = this.blinkT / 0.17;
      if (ph >= 0.5 && this.pendingModes) { this.eyeModes = this.pendingModes; this.pendingModes = null; }
      blinkK = Math.abs(1 - 2 * Math.min(1, ph));
      if (ph >= 1) { this.blinkT = -1; this.blinkClock = 0; this.nextBlink = 1.8 + Math.random() * 3.5; }
    }

    /* apply skeleton */
    this.root.position.y = this.baseY + c.rootY;
    this.root.rotation.y = c.rootRotY;
    const dip = Math.abs(Math.sin(c.pz)) * this.under.x + Math.abs(Math.sin(c.px)) * this.under.z;
    this.pelvis.position.set(c.swayX, this.legH + Math.max(0, dip - this.legH - c.rootY), 0);
    this.pelvis.rotation.set(c.px, c.py, c.pz);
    const s = Math.max(0.5, c.squash);
    this.squash.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    for (const arm of this.arms) {
      const a = arm.side === 1;
      const z = a ? c.aZ : c.bZ, x = a ? c.aX : c.bX, e = a ? c.aE : c.bE;
      // raising goes from the rest angle up to the same height for every body shape
      const lift = z > 0 ? z * (2.4 - arm.rest) / 2.1 : z;
      arm.shoulder.rotation.set(x, 0, arm.side * (arm.rest + lift));
      const raise = clamp(z / 1.6, 0, 1);
      arm.bend(-e * 1.2 * (1 - raise), arm.side * e * 0.7 * raise);
    }
    // attached hips ride on the body (sway, lean, squash): find where their stumps end now
    let bodyM = null;
    if (this.legs.some((l) => l.root)) {
      this.pelvis.updateMatrix(); this.squash.updateMatrix(); this.local.updateMatrix();
      bodyM = _m4.multiplyMatrices(this.pelvis.matrix, this.squash.matrix).multiply(this.local.matrix);
    }
    for (const leg of this.legs) {
      const A = leg.side === 1, a = A ? c.lA : c.lB, free = 1 - c.ground;
      let dy = 0, dz = 0;
      if (leg.root) {
        _p.copy(leg.root.pos).applyMatrix4(bodyM);
        leg.hip.position.copy(_p);
        dy = _p.y - leg.rest.y; dz = _p.z - leg.rest.z;
      }
      const pitch = (A ? c.pitchA : c.pitchB) + a * free;
      // c.ground keeps the feet down while the body bobs; in a jump they go up with it
      const y = (A ? c.liftA : c.liftB) * Math.min(0.11, leg.h * 0.4) - c.rootY * c.ground + leg.h * (1 - Math.cos(a)) * free;
      const down = leg.reach(pitch);                     // the lowest point of the tilted foot never goes under the floor
      const fy = Math.max(y, down - c.rootY), fz = -leg.h * Math.sin(a);
      leg.step(fy - dy, fz - dz, pitch);      // the foot stays put while the hip moves
      leg.up = Math.max(0, c.rootY + fy - down);
      leg.z = leg.forward + fz;
    }

    /* face */
    this.updateEyes(st, c, blinkK * c.eyeOpen, t);
    this.updateGlasses();
    this.updateBrows(st, dt);
    this.updateMouth(st, c);
    const blush = st.blush ? clamp(this.face.blush + c.blush, 0, 1) : 0;
    this.fm.blush.opacity = 0.75 * blush;
    for (const b of this.blushes) b.visible = blush > 0.02;
    this.updateTear(E, t);

    /* secondary motion */
    const wy = this.root.position.y;
    // a zero frame time (two frames on the same timestamp, background pages) must not
    // divide by zero — that turned the spring into NaN and made ears/sprouts vanish
    const sdt = Math.max(dt, 1e-3);
    const vy = (wy - this.prevY) / sdt, vz = (c.pz - this.prevPz) / sdt;
    this.prevY = wy; this.prevPz = c.pz;
    for (const j of this.jiggle) {
      const target = clamp((-vy * 0.25 - vz * 0.25) * j.gain, -0.7, 0.7);
      j.v += ((target - j.a) * 160 - j.v * 10) * dt;
      j.a += j.v * dt;
      if (!Number.isFinite(j.a) || !Number.isFinite(j.v)) { j.a = 0; j.v = 0; }
      j.obj.rotation.x = j.a * 0.8;
      j.obj.rotation.z = -j.a * 0.4 + this.lsin(t, 2.1) * 0.03;
    }
    if (this.halo) this.halo.position.y = this.haloY + this.lsin(t, 2.2) * 0.03;

    this.updateParticles(t, P.fx || E.fx);
  }

  updateEyes(st, c, open, t) {
    const L = this.L, s = L.es;
    for (const e of this.eyes) {
      const mode = this.eyeModes[e.side === 1 ? 0 : 1];
      if (e.flat) {
        const sc = this.face.scale, sh = e.hasPupil ? 0.012 : 0.028;
        const x = e.side * L.eyeDX + c.lookX * sh, y = L.eyeY + c.lookY * sh * 0.8;
        let sx = 1, sy = Math.max(0.15, open);
        if (mode === 'base') { sx = sc; sy = sc * Math.max(0.06, this.face.open * open); }
        else if (mode === 'heart') sx = sy = 1 + 0.1 * this.lsin(t, 9);
        for (const k in e.modes) for (const d of e.modes[k]) {
          d.visible = !e.none && k === mode;
          if (!d.visible) continue;
          const p = e.pupil.includes(d);
          d.lay(this.faceMap, x, y, sx, sy, 0, this.flatOff, p ? c.lookX * 0.045 * s : 0, p ? c.lookY * 0.04 * s : 0);
        }
        continue;
      }
      const shift = e.pupil ? 0.012 : 0.028;
      const hit = this.surf.frontSafe(e.side * L.eyeDX + c.lookX * shift, L.eyeY + c.lookY * shift * 0.8);
      placeOnSurface(e.g, hit, 0.004 + this.faceOff);
      for (const k in e.modes) e.modes[k].visible = !e.none && k === mode;
      const sc = this.face.scale;
      if (mode === 'base') e.g.scale.set(sc, sc * Math.max(0.06, this.face.open * open), sc);
      else if (mode === 'heart') e.g.scale.setScalar(1 + 0.1 * this.lsin(t, 9));
      else e.g.scale.set(1, Math.max(0.15, open), 1);
      if (e.pupil) e.pupil.position.set(c.lookX * 0.045 * s, c.lookY * 0.04 * s, 0.058 * s);
    }
  }

  // rims that hug googly eyes grow and shrink with them (surprise makes the eyes bigger)
  updateGlasses() {
    const gl = this.glasses, sc = this.face.scale;
    if (!gl || Math.abs(gl.rims[0].g.scale.x - sc) < 1e-4) return;
    for (const r of gl.rims) r.g.scale.setScalar(sc);
    if (!gl.bridge) return;
    const [a, b] = gl.rims.map(rimEdge);
    gl.bridge.visible = a.x - b.x > 0.005;
    gl.bridge.position.copy(a).add(b).multiplyScalar(0.5);
    gl.bridge.scale.x = Math.max(0.01, (a.x - b.x) / gl.gap);
  }

  updateBrows(st, dt) {
    const f = this.face, L = this.L;
    const want = st.brows === 'on' ? 1 : st.brows === 'off' ? 0 : (Math.abs(f.brow) > 0.2 || f.browLift > 0.045 ? 1 : 0);
    this.browVis += (want - this.browVis) * (1 - Math.exp(-dt * 10));
    for (const b of this.brows) {
      if (b.decal) {
        b.decal.visible = this.browVis > 0.02;
        const k = Math.max(0.001, this.browVis);
        if (b.decal.visible) b.decal.lay(this.faceMap, b.side * (L.eyeDX + 0.01), L.eyeY + 0.125 * L.es * f.scale + f.browLift, k, k, b.side * f.brow, this.flatOff + 0.001);
        continue;
      }
      const hit = this.surf.frontSafe(b.side * (L.eyeDX + 0.01), L.eyeY + 0.125 * L.es * f.scale + f.browLift);
      placeOnSurface(b.g, hit, 0.006 + this.faceOff);
      b.inner.rotation.z = b.side * f.brow;
      b.g.scale.setScalar(Math.max(0.001, this.browVis));
      b.g.visible = this.browVis > 0.02;
    }
  }

  updateMouth(st, c) {
    const f = this.face, L = this.L, ms = st.mouthSize;
    this.mouthMesh.visible = st.mouth;
    if (!st.mouth) { this.tongue.visible = false; return; }
    const mo = clamp(f.mo + c.mouth, 0, 1.1);
    const key = [f.c, mo, f.w, f.smirk, f.wavy].map((v) => v.toFixed(3)).join('|');
    if (key === this.mouthKey) return;
    this.mouthKey = key;
    const m = { y: L.mouthY, size: ms, c: f.c, mo, w: f.w, smirk: f.smirk, wavy: f.wavy };
    if (this.mouthFlat) layFlatMouth(this.mouthMesh.geometry, this.faceMap, m, this.flatOff + 0.001);
    else layCordMouth(this.mouthMesh.geometry, this.faceMap, m, this.faceOff);

    const { x, bottom, top } = mouthInside(m, !this.mouthFlat), gap = top - bottom;
    this.tongue.visible = f.tongue > 0.5 && gap > 0.03 * ms;
    if (this.tongue.visible) {
      // it rests on the lower lip and stays inside the mouth
      const rx = Math.min(0.044 * ms, gap * 0.6), ry = Math.min(0.026 * ms, gap * 0.3);
      if (this.mouthFlat) this.tongue.lay(this.faceMap, x, bottom + ry, rx / 0.05, ry / 0.05, 0, this.flatOff + 0.001);
      else {
        placeOnSurface(this.tongue, this.surf.frontSafe(x, bottom + ry), 0.004 + this.faceOff);
        this.tongue.scale.set(rx / 0.05, ry / 0.05, 0.25 * ms);
      }
    }
  }

  updateTear(E, t) {
    if (!E.tear) { this.tear.visible = false; return; }
    const L = this.L;
    const n = Math.max(1, Math.round(this.period / 2.2)); // tear cycles per loop
    const ph = (((t / this.period) * n) % 1 + 1) % 1;
    const hit = this.surf.frontSafe(L.eyeDX + 0.04 * L.es, L.eyeY - 0.08 * L.es - ph * 0.32);
    placeOnSurface(this.tear, hit, 0.02 + this.faceOff);
    const a = ph < 0.15 ? ph / 0.15 : ph > 0.8 ? (1 - ph) / 0.2 : 1;
    this.tear.scale.set(a, a * 1.35, a * 0.7);
    this.tear.visible = true;
  }

  // Particles are a pure function of animation time: spawn times sit on a grid that divides
  // the loop period and each particle's randomness depends on its slot in the loop, so the
  // whole effect repeats exactly every loop.
  updateParticles(t, type) {
    if (type !== this.fxType) { this.clearParticles(); this.fxType = type; }
    if (!type) return;
    const P = this.period, N = Math.max(1, Math.round(P / 0.5)), step = P / N, life = 2.2;
    const box = this.box;
    const x0 = this.root.position.x, y0 = this.baseY + this.legH + (box.max.y - box.min.y) + 0.05, z0 = this.root.position.z;
    const rnd = (j, k) => { const v = Math.sin((((j % N) + N) % N) * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
    const alive = new Set();
    for (let j = Math.floor((t - life) / step) + 1; j <= Math.floor(t / step); j++) {
      const age = t - j * step;
      if (age < 0 || age >= life) continue;
      alive.add(j);
      let sp = this.particles.get(j);
      if (!sp) {
        sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTextures()[type], transparent: true, depthWrite: false }));
        this.fx.add(sp); this.particles.set(j, sp);
      }
      const k = age / life, ph = rnd(j, 1) * 6, vx = 0.15 + rnd(j, 2) * 0.2, sc = 0.16 + rnd(j, 3) * 0.08;
      sp.position.set(x0 + (rnd(j, 4) - 0.3) * 0.5 + vx * age + 0.05 * Math.sin(age * 3 + ph), y0 + 0.42 * age, z0);
      sp.material.opacity = k < 0.15 ? k / 0.15 : Math.max(0, 1 - (k - 0.15) / 0.85);
      sp.material.rotation = Math.sin(age * 2 + ph) * 0.3;
      sp.scale.setScalar(sc * (0.6 + Math.min(1, k * 3) * 0.6));
    }
    for (const [j, sp] of this.particles) {
      if (!alive.has(j)) { this.fx.remove(sp); sp.material.dispose(); this.particles.delete(j); }
    }
  }

  clearParticles() {
    for (const sp of this.particles.values()) { this.fx.remove(sp); sp.material.dispose(); }
    this.particles.clear();
  }
}
