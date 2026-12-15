// "i" badge in the bottom-left corner. Hover (or tap / focus) shows a dark tooltip with the
// same look and spring motion as the stage tab bar's morph tooltip: it pops up from its
// tail with a little overshoot. Inside: the roadmap (which has the GitHub link) and the developer.
import { S, step, clamp, settled, register } from './motion.js';
import { track } from './analytics.js';
import { ROADMAP_ICON } from './roadmap.js';

const SHOW = [420, 24]; // same spring as the stage bar tooltip
const DEV = 'https://hereisalex.art/';

// scalloped "cookie" outline: a circle with soft wavy lobes
function scallop(cx, cy, r, amp, lobes, steps = 120) {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
    const rr = r + amp * Math.cos(lobes * a);
    d += `${i ? 'L' : 'M'}${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`;
  }
  return d + 'Z';
}


export function createAbout(root, { onCookies, onRoadmap } = {}) {
  root.innerHTML = `
    <button class="about-btn" type="button" aria-label="About" aria-expanded="false" aria-controls="about-tip">
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path class="about-badge" d="${scallop(14, 14, 11, 2.2, 7)}"/>
        <circle cx="14" cy="9.4" r="1.6" fill="#fff"/>
        <path d="M14 13v6.4" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
      </svg>
    </button>
    <i class="about-tail"></i>
    <div class="about-tip" id="about-tip">
      ${onRoadmap ? `<button class="about-gh about-rm" type="button">${ROADMAP_ICON}<span>Roadmap</span><em>new</em></button>` : ''}
      <p class="about-by">Prod. by <a href="${DEV}" target="_blank" rel="noopener">hereisalex</a></p>
      ${onCookies ? '<button class="about-cookies" type="button">Cookie settings</button>' : ''}
    </div>`;
  if (onCookies) root.querySelector('.about-cookies').addEventListener('click', () => { hide(0); onCookies(); });
  if (onRoadmap) root.querySelector('.about-rm').addEventListener('click', () => { hide(0); onRoadmap(); });
  root.querySelector('.about-by a').addEventListener('click', () => track('developer_click'));
  const btn = root.querySelector('.about-btn'), tip = root.querySelector('.about-tip'), tail = root.querySelector('.about-tail');
  const A = S(0, SHOW);
  let hideT = null, awake = true, pinned = false;

  let opened = false;
  function show() {
    clearTimeout(hideT); hideT = null; A.t = 1; awake = true; btn.setAttribute('aria-expanded', 'true');
    if (!opened) { opened = true; track('about_open'); }
  }
  function hide(delay = 0.14) {
    clearTimeout(hideT);
    hideT = setTimeout(() => { hideT = null; pinned = false; A.t = 0; awake = true; btn.setAttribute('aria-expanded', 'false'); }, delay * 1000);
  }

  root.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(); });
  root.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && !pinned) hide(); });
  root.addEventListener('focusin', show);
  root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) hide(); });
  // touch: a tap toggles it
  btn.addEventListener('click', () => { if (A.t === 1 && pinned) hide(0); else { pinned = true; show(); } });
  addEventListener('pointerdown', (e) => { if (A.t === 1 && !root.contains(e.target)) hide(0); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hide(0); btn.focus(); } });

  register({
    sleeping: () => !awake,
    frame(dt) { step(A, dt); },
    render() {
      const a = clamp(A.x, 0, 1.15), op = clamp(A.x, 0, 1);
      tip.style.opacity = op.toFixed(3);
      tip.style.visibility = op < 0.01 ? 'hidden' : 'visible';
      tip.style.pointerEvents = A.t === 1 ? 'auto' : 'none';
      tip.style.transform = `translateY(${((1 - a) * 6).toFixed(2)}px) scale(${(0.72 + 0.28 * a).toFixed(4)})`;
      tail.style.opacity = op.toFixed(3);
      tail.style.transform = `translateY(${((1 - a) * 8).toFixed(2)}px) rotate(45deg) scale(${a.toFixed(3)})`;
      btn.querySelector('svg').style.transform = `scale(${(1 + 0.08 * op).toFixed(4)}) rotate(${(op * 20).toFixed(2)}deg)`;
      if (settled(A, 0.002)) awake = false;
    },
  });
}
