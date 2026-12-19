// Roadmap, opened from the «i» badge. The whole screen blurs and fades to white, and the roadmap
// slides in on the left, with no panel or cards behind it (like a chat list sidebar). Every step can carry a ClayMates character, built with the same
// generator as the site and drawn live: one small WebGL canvas covers the list, and each
// character is rendered into the box of its step (scissor + viewport), so there is a single
// GL context however many steps there are.
//
// Building a character (meshing its body, compiling its shaders) takes tens of milliseconds, so
// it never happens while the drawer slides in: prewarm() builds the top steps in idle time before
// the first open, the rest are built after the drawer is out, the ones closest to view first.
//
// To add a character to a step, set `character` to one of:
//   • a preset name from presets.js, e.g. 'Cubey';
//   • a share link from the site (Share → Copy link), or just the part after '#';
//   • a settings object, e.g. { shape: 'heart', color: '#ff3fbf', anim: 'dance' }.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Character } from './character.js';
import { DEFAULTS, PRESETS } from './presets.js';
import { normalizeMaterial } from './materials.js';
import { createShadow } from './shadow.js';
import { S, step, clamp, settled, register } from './motion.js';
import { track } from './analytics.js';
import { nbsp } from './typo.js';
import './roadmap.css';

const REPO = 'https://github.com/adentxxx/Claymates-Animated-Characters';
const IDEA = `${REPO}/issues/new?labels=idea&title=${encodeURIComponent('Idea: ')}`;

const STATUS = {
  done: 'Done',
  idea: 'Your ideas',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (d) => { const [y, m, day] = d.split('-').map(Number); return `${MONTHS[m - 1]} ${day}, ${y}`; };

// What has been made and improved on the site. The «Your ideas» block always comes first;
// the done steps are shown by date, the newest on top. DONE itself is kept from the oldest to
// the newest, so add a new step at the END of DONE and it shows up right under «Your ideas».
const IDEAS = {
  status: 'idea', title: 'Your idea goes here',
  text: 'Open an issue or send a pull request on GitHub. The best ideas land on this roadmap, with your character next to them.',
  character: { shape: 'ghost', color: '#f4efe6', eyes: 'googly', eyeSize: 1.15, head: 'party', accColor: '#ff3fbf', emotion: 'surprised', anim: 'look' },
  link: { href: IDEA, label: 'Suggest an idea' },
};
const DONE = [
  {
    date: '2026-11-22', title: 'Character maker',
    text: '10 body shapes, 4 materials, 11 emotions, 15 animations, accessories and 9 ready-made characters.',
    character: 'Cubey',
  },
  {
    date: '2026-11-23', title: 'New settings panel',
    text: 'Icon grids for every option, bigger colour swatches, jelly tabs and a settings sheet on phones.',
    character: 'Designer',
  },
  {
    date: '2026-11-23', title: 'Pop-in intro',
    text: 'The character pops in at the centre of the screen, then the panel and buttons come in around it.',
    character: { ...PRESETS.find((p) => p.name === 'Sprout').st, anim: 'wave' },
  },
  {
    date: '2026-11-23', title: 'Embed on your site',
    text: 'Copy an iframe code and your character plays its animation on any website, on a transparent background.',
    character: 'Toaster',
  },
  {
    date: '2026-11-24', title: 'Hi-res exports and glow',
    text: 'Square PNG 2048 × 2048, looping WebM and MP4 at 1440 × 1440, and a soft halo for the glow material.',
    character: 'Skglypa',
  },
  {
    date: '2026-11-24', title: 'English and claymates.fun',
    text: 'The whole site speaks English now and lives on its own domain.',
    character: 'Promoter',
  },
  {
    date: '2026-11-24', title: 'A 404 page to play with',
    text: 'Lost? Random characters rain down and pile up around a big 404.',
    character: 'Backender',
  },
  {
    date: '2026-11-24', title: 'Smooth video export',
    text: 'Videos are recorded frame by frame, so every clip loops perfectly, even on slower devices.',
    character: 'Rapper',
  },
  {
    date: '2026-12-18', title: 'Export code',
    text: 'Take your character to your own project as an HTML iframe, a React component or JSON settings.',
    character: { shape: 'heart', color: '#3d7bff', eyes: 'googly', head: 'cap', accColor: '#ffc531', eyewear: 'sun', anim: 'dance' },
  },
  {
    date: '2026-12-18', title: 'Roadmap',
    text: 'This page: everything made on ClayMates so far, and a place to bring your own ideas.',
    character: 'Melon',
  },
  {
    date: '2026-12-18', title: 'Soft shadow',
    text: 'A soft shadow under the character follows every step and jump. Switch it off in a click; it stays in exports.',
    character: { shape: 'ball', color: '#ff6a3d', eyes: 'googly', emotion: 'joy', anim: 'bounce' },
  },
  {
    date: '2026-12-18', title: 'Smooth arms and legs',
    text: 'One-piece limbs that fit the body, with their own distance and material, real fur on plush, and feet that stand on the floor.',
    character: { shape: 'bean', color: '#9be22d', material: 'plush', armMat: 'matte', legMat: 'matte', limbSame: false, limbColor: '#f4efe6', eyes: 'dots', head: 'cat', accColor: '#9be22d', anim: 'walk' },
  },
  {
    date: '2026-12-18', title: 'Raised or flat face',
    text: 'Eyes, brows and mouth stand out of the body in 3D or are drawn flat on it, and every emotion moves smoothly.',
    character: { shape: 'cloud', color: '#2e8fff', eyes: 'ovals', eyeStyle: 'flat', browStyle: 'flat', brows: 'on', emotion: 'smug', anim: 'talk' },
  },
  {
    date: '2026-12-19', title: 'Glossy eyes in every emotion',
    text: 'Winking, closed and dizzy eyes now have the same glossy ink as open ones.',
    character: { shape: 'drop', color: '#ffc531', eyes: 'googly', eyeSize: 1.1, emotion: 'silly', anim: 'nod' },
  },
  {
    date: '2026-12-19', title: 'Cleaner star',
    text: 'No more creases in the notches between the rays, so highlights glide smoothly over the star.',
    character: { shape: 'star', color: '#ff3fbf', material: 'glass', eyes: 'googly', head: 'crown', accColor: '#ffc531', emotion: 'love', anim: 'dance' },
  },
  {
    date: '2026-12-19', title: 'Seamless arms and legs',
    text: 'Arms and legs grow right out of the body, with no seam where they meet.',
    character: { shape: 'pin', color: '#22c7a9', material: 'glass', arms: 'noodle', legs: 'stubby', eyes: 'dots', emotion: 'happy', anim: 'wave' },
  },
].map((it) => ({ ...it, status: 'done' }));

export const ROADMAP = [IDEAS, ...[...DONE].reverse()];

/* ---------- characters ---------- */
function resolveCharacter(c) {
  if (!c) return null;
  let st = null;
  if (typeof c === 'object') st = c;
  else if (typeof c === 'string') {
    const preset = PRESETS.find((p) => p.name.toLowerCase() === c.toLowerCase());
    if (preset) st = preset.st;
    else {
      try { st = JSON.parse(decodeURIComponent(escape(atob(c.slice(c.indexOf('#') + 1))))); }
      catch { console.warn('[roadmap] cannot read character', c); return null; }
    }
  }
  // wobble is the old hand-sculpted bumpy look: the site has dropped it, so the roadmap does too
  const out = { ...DEFAULTS, ...st, wobble: 0, follow: true, blink: true };
  out.material = normalizeMaterial(out.material);
  return out;
}

const ICONS = {
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z"/><path d="M9 4v14M15 6v14"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 5.4 3.2 1.8-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21Z"/></svg>',
  gh: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.54-3.88-1.54-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.4-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>',
  check: '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 9.3 7.8 11.8 12.8 6.6"/></svg>',
  bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>',
};
export const ROADMAP_ICON = ICONS.map;

const OPEN = [240, 23];     // drawer: a quick slide with a soft overshoot
const CLOSE = [320, 34];    // closing: faster, no bounce
const ITEM = [300, 20];     // each step pops in with a little bounce
const easeOutBack = (k) => { const c = 1.7; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
const CELL = 0.06;          // body mesh cell: coarser than the editor (0.032), these are ~90 px tall
const SETTLE = 0.42;        // s after opening: no building while the drawer slides in
const idle = window.requestIdleCallback
  ? (fn) => requestIdleCallback(fn, { timeout: 1500 })
  : (fn) => setTimeout(fn, 120);

export function createRoadmap() {
  const items = ROADMAP.map((it, i) => ({ ...it, i, st: resolveCharacter(it.character) }));
  const root = document.createElement('div');
  root.className = 'rm';
  root.hidden = true;
  root.innerHTML = `
    <div class="rm-scrim"></div>
    <aside class="rm-drawer" role="dialog" aria-modal="true" aria-label="Roadmap">
      <header class="rm-head">
        <h2 id="rm-title"><span class="rm-heart">${ICONS.heart}</span>Made with heart</h2>
        <button class="rm-close" type="button" aria-label="Close roadmap">${ICONS.close}</button>
      </header>
      <div class="rm-body">
        <div class="rm-scroll">
          <section class="rm-love rm-anim">
            <p>${nbsp('ClayMates is a passion project, built with love in spare time. It is open source, so anyone can make it better: suggest an idea or send your own improvement on GitHub.')}</p>
            <div class="rm-cta">
              <a class="rm-btn rm-btn-dark" href="${IDEA}" target="_blank" rel="noopener" data-track="idea">${ICONS.bulb}<span>Suggest an idea</span></a>
              <a class="rm-btn rm-btn-gh" href="${REPO}" target="_blank" rel="noopener" data-track="repo">${ICONS.gh}<span>Project on GitHub</span></a>
            </div>
          </section>
          <ol class="rm-list">
            ${items.map((it) => `
              <li class="rm-item rm-anim is-${it.status}" data-i="${it.i}">
                <span class="rm-dot" aria-hidden="true">${it.status === 'done' ? ICONS.check : ''}</span>
                <div class="rm-card">
                  ${it.st ? '<div class="rm-char" aria-hidden="true"><i></i></div>' : ''}
                  <div class="rm-text">
                    <span class="rm-meta"><span class="rm-status">${STATUS[it.status] || it.status}</span>${it.date ? `<time datetime="${it.date}">${fmtDate(it.date)}</time>` : ''}</span>
                    <h3>${nbsp(it.title)}</h3>
                    <p>${nbsp(it.text)}</p>
                    ${it.link ? `<a class="rm-link" href="${it.link.href}" target="_blank" rel="noopener" data-track="idea">${it.link.label}${ICONS.arrow}</a>` : ''}
                  </div>
                </div>
              </li>`).join('')}
          </ol>
          <p class="rm-foot rm-anim">${nbsp('Made a character you love? Copy its link and put it next to a roadmap step in a pull request.')}</p>
        </div>
        <canvas class="rm-canvas" aria-hidden="true"></canvas>
      </div>
    </aside>`;
  document.body.appendChild(root);

  const q = (s) => root.querySelector(s);
  const drawer = q('.rm-drawer'), scrim = q('.rm-scrim'), scroller = q('.rm-scroll'), body = q('.rm-body');
  const canvas = q('.rm-canvas');
  const anims = [...root.querySelectorAll('.rm-anim')];
  const lis = [...root.querySelectorAll('.rm-item')];
  items.forEach((it, k) => { it.el = lis[k]; it.box = lis[k].querySelector('.rm-char'); });

  root.querySelectorAll('a[data-track]').forEach((a) => a.addEventListener('click', () => {
    track('roadmap_click', { target: a.dataset.track });
    if (a.dataset.track === 'repo') track('github_click');   // same event the «i» tooltip link used to send
  }));

  /* ---------- motion ---------- */
  const D = S(0, OPEN);                       // drawer progress 0..1
  const parts = anims.map(() => S(0, ITEM));  // intro card, steps, footer
  let isOpen = false, clock = 0, awake = false, lastFocus = null;

  function open() {
    if (isOpen) return;
    isOpen = true; awake = true; clock = 0;
    lastFocus = document.activeElement;
    root.hidden = false;
    D.k = OPEN[0]; D.c = OPEN[1]; D.t = 1;
    parts.forEach((p) => { p.x = 0; p.v = 0; p.t = 0; });
    scroller.scrollTop = 0;
    document.body.classList.add('roadmap-open');
    track('roadmap_open');
    prewarm(Infinity);
    requestAnimationFrame(() => q('.rm-close').focus({ preventScroll: true, focusVisible: false }));
  }
  function close() {
    if (!isOpen) return;
    isOpen = false; awake = true;
    D.k = CLOSE[0]; D.c = CLOSE[1]; D.t = 0;
    document.body.classList.remove('roadmap-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  q('.rm-close').addEventListener('click', close);
  scrim.addEventListener('pointerdown', close);
  addEventListener('keydown', (e) => { if (isOpen && e.key === 'Escape') { e.preventDefault(); close(); } });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { // keep focus inside the drawer
      const f = [...drawer.querySelectorAll('button, a')];
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });
  /* ---------- characters: one GL canvas, one viewport per step ---------- */
  let gl = null;
  const pointer = { x: 0, y: 0, active: false };
  addEventListener('pointermove', (e) => { pointer.cx = e.clientX; pointer.cy = e.clientY; pointer.active = e.pointerType !== 'touch'; });
  lis.forEach((li, k) => {
    li.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') items[k].hover = true; });
    li.addEventListener('pointerleave', () => { items[k].hover = false; });
  });

  function ensureGL() {
    if (gl || !items.some((it) => it.st)) return;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd6d0e6, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2.5, 5, 3.5); scene.add(key);
    const rim = new THREE.DirectionalLight(0xdfe6ff, 1.4); rim.position.set(-3, 3, -3); scene.add(rim);
    const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 100);
    gl = { renderer, scene, camera, w: 0, h: 0 };
    new ResizeObserver(() => {
      gl.w = body.clientWidth; gl.h = body.clientHeight;
      if (gl.w && gl.h) renderer.setSize(gl.w, gl.h, false);
    }).observe(body);
  }

  /* ---------- building: one character at a time, never during the slide-in ---------- */
  const queue = items.filter((it) => it.st);
  let limit = 0, pending = false;
  // the next one to build: before the first open, simply from the top; once open, the one closest to view
  function pick() {
    if (!isOpen) return queue[0].i < limit ? 0 : -1;
    const view = scroller.getBoundingClientRect();
    let best = 0, bestD = Infinity;
    queue.forEach((it, k) => {
      const r = it.box.getBoundingClientRect();
      const d = r.bottom < view.top ? view.top - r.bottom : r.top > view.bottom ? r.top - view.bottom : 0;
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  }
  function pump() {
    if (pending || !queue.length) return;
    pending = true;
    const run = () => {
      pending = false;
      if (!queue.length) return;
      if (isOpen && clock < SETTLE) { pending = true; setTimeout(run, (SETTLE - clock) * 1000 + 16); return; }
      const k = pick();
      if (k < 0) return;                       // prewarmed as far as asked
      build(queue.splice(k, 1)[0]);
      pump();
    };
    // open: one per frame; closed: only when the page is idle, so the main character keeps its pace
    if (isOpen) requestAnimationFrame(run); else idle(run);
  }
  /** build characters ahead of time: the first `n` steps (all of them with Infinity) */
  function prewarm(n = 5) {
    if (!items.some((it) => it.st)) return;
    limit = Math.max(limit, n);
    if (gl) { pump(); return; }
    idle(() => { ensureGL(); pump(); });
  }

  const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
  function build(it) {
    const ch = new Character();
    ch.buildBody(it.st, CELL);
    ch.applyMaterial(it.st);
    ch.buildParts(it.st);
    ch.time = it.i * 1.7;                // not all in step
    for (let k = 0; k < 20; k++) ch.update(1 / 20, { ...it.st, anim: 'idle' }, pointer);
    ch.root.updateMatrixWorld(true);
    box.setFromObject(ch.root); box.getSize(size); box.getCenter(center);
    const shadow = createShadow();      // the same soft contact shadow as on the site
    const group = new THREE.Group();
    group.add(shadow.mesh, ch.root, ch.fx);
    group.visible = false;
    gl.scene.add(group);
    it.ch = ch; it.group = group; it.shadow = shadow;
    it.frame = { c: center.clone(), r: Math.max(size.y * 0.62, size.x * 0.66, 0.9) };
    it.stHover = { ...it.st, anim: 'cheer' };
    it.ptr = { x: 0, y: 0, active: false };
    // compile its shaders now (in parallel where the GPU driver can), not on its first frame on screen
    // then draw it once into a 1 px viewport: buffers get uploaded and the driver finishes its lazy
    // work there, so its first real frame costs no more than any other
    const show = () => {
      const { renderer, scene, camera } = gl;
      aim(camera, it, 92 / 104);
      group.visible = true;
      renderer.setScissorTest(true);
      renderer.setViewport(0, 0, 1, 1); renderer.setScissor(0, 0, 1, 1);
      renderer.render(scene, camera);
      renderer.setScissorTest(false);
      group.visible = false;
      it.live = true; it.box.classList.add('ready');
    };
    shadow.update(ch, { on: true, color: it.st.color, glow: it.st.material === 'glow' });   // visible, so it is compiled too
    group.visible = true;
    const compiled = gl.renderer.compileAsync(group, gl.camera, gl.scene);
    group.visible = false;
    compiled.then(show, show);
  }

  const dir = new THREE.Vector3(0.12, 0.22, 1).normalize();
  function aim(camera, it, aspect) {
    const dist = it.frame.r / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.aspect = aspect;
    camera.position.copy(it.frame.c).addScaledVector(dir, dist);
    camera.lookAt(it.frame.c);
    camera.updateProjectionMatrix();
  }
  function drawCharacters(dt) {
    if (!gl || !gl.w) return;
    const { renderer, scene, camera } = gl;
    renderer.setScissorTest(false);
    renderer.clear();
    const cr = canvas.getBoundingClientRect();
    for (const it of items) {
      if (!it.live) continue;
      const r = it.box.getBoundingClientRect();
      const x = r.left - cr.left, y = r.top - cr.top;
      if (y + r.height < 0 || y > cr.height || r.width < 2) continue;   // scrolled out of view
      // eyes follow the cursor, relative to this character
      it.ptr.active = pointer.active && isOpen;
      if (it.ptr.active) {
        it.ptr.x = clamp((pointer.cx - (r.left + r.width / 2)) / 260, -1, 1);
        it.ptr.y = clamp(-(pointer.cy - (r.top + r.height * 0.4)) / 260, -1, 1);
      }
      it.ch.update(dt, it.hover ? it.stHover : it.st, it.ptr);
      it.shadow.update(it.ch, { on: true, color: it.st.color, glow: it.st.material === 'glow' });
      // pop in with its step
      const k = clamp(parts[anims.indexOf(it.el)].x, 0, 1.2);
      const s = Math.max(0.001, easeOutBack(clamp(k, 0, 1)));
      it.group.scale.setScalar(s);
      it.group.position.y = it.frame.c.y * (1 - s);
      aim(camera, it, r.width / r.height);
      const gy = cr.height - (y + r.height);
      renderer.setViewport(x, gy, r.width, r.height);
      renderer.setScissor(x, gy, r.width, r.height);
      renderer.setScissorTest(true);
      it.group.visible = true;
      renderer.render(scene, camera);
      it.group.visible = false;
    }
  }

  let lastT = performance.now();
  register({
    sleeping: () => !awake,
    frame(dt) {
      clock += dt;
      step(D, dt);
      if (isOpen) {
        // steps come in one after another once the drawer is mostly out
        parts.forEach((p, k) => { if (clock > 0.12 + k * 0.06) p.t = 1; });
      } else parts.forEach((p) => { p.t = 0; });
      for (const p of parts) step(p, dt);
    },
    render() {
      const now = performance.now(), dt = Math.min((now - lastT) / 1000, 1 / 20); lastT = now;
      const p = D.x;
      drawer.style.setProperty('--p', p.toFixed(4));
      scrim.style.opacity = clamp(p, 0, 1).toFixed(3);
      anims.forEach((el, k) => {
        const a = clamp(parts[k].x, 0, 1.2);
        el.style.opacity = clamp(a, 0, 1).toFixed(3);
        el.style.transform = `translate3d(${((1 - a) * -28).toFixed(2)}px, ${((1 - a) * 10).toFixed(2)}px, 0)`;
        el.style.setProperty('--seg', clamp(a, 0, 1).toFixed(3));   // its piece of the timeline grows down
      });
      if (p > 0.01) drawCharacters(dt);
      if (!isOpen && settled(D, 0.01)) { awake = false; root.hidden = true; }
    },
  });

  return { open, close, prewarm, toggle: () => (isOpen ? close() : open()) };
}
