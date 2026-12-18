// "Export code" — modal with ready-to-paste code that puts the current character on another site.
// The character runs in embed mode (?embed: character only, transparent background, plays its
// animation); the whole character lives in the URL hash, so the code needs nothing else.
// Formats: HTML <iframe>, a React component, and the raw character settings as JSON.
const SIZES = [
  { id: 's', label: 'Small', px: 240 },
  { id: 'm', label: 'Medium', px: 360 },
  { id: 'l', label: 'Large', px: 520 },
  { id: 'f', label: 'Fluid', px: 0, hint: '100% wide' },
];
const FORMATS = [
  { id: 'html', label: 'HTML' },
  { id: 'react', label: 'React' },
  { id: 'json', label: 'JSON' },
];
// where the embed code points: the live site, unless this copy is itself published elsewhere
export const LIVE_URL = 'https://claymates.fun/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STYLE = 'border:0;background:transparent;overflow:hidden';
const FLUID = 'width:100%;max-width:520px;aspect-ratio:1/1;height:auto';

function htmlSnippet(url, size, title) {
  const dims = size.px ? `width="${size.px}" height="${size.px}" ` : '';
  const style = size.px ? STYLE : `${STYLE};${FLUID}`;
  return `<iframe src="${esc(url)}" ${dims}title="${esc(title)}" loading="lazy"\n  style="${style}" allowtransparency="true"></iframe>`;
}

function reactSnippet(url, size, title) {
  const dims = size.px
    ? `width: ${size.px}, height: ${size.px}`
    : `width: '100%', maxWidth: 520, aspectRatio: '1 / 1'`;
  return `// ClayMates character: render <ClayMate /> where it should appear
const CLAYMATE_SRC =
  ${JSON.stringify(url)};

export function ClayMate({ style, ...props }) {
  return (
    <iframe
      src={CLAYMATE_SRC}
      title=${JSON.stringify(title)}
      loading="lazy"
      style={{ ${dims}, border: 0, background: 'transparent', overflow: 'hidden', ...style }}
      {...props}
    />
  );
}`;
}

const HINTS = {
  html: [
    'Copy the code.',
    'Paste it into the page HTML where the character should appear: in Webflow use an Embed element, in WordPress a “Custom HTML” block, in Tilda an “HTML code” block.',
    'To change the size, edit <code>width</code> and <code>height</code> in the code (or pick Fluid to fill the container).',
  ],
  react: [
    'Copy the component into your project, for example <code>ClayMate.jsx</code>.',
    'Render <code>&lt;ClayMate /&gt;</code> where the character should appear.',
    'Pass <code>style</code> to override the size, e.g. <code>&lt;ClayMate style={{ width: 200, height: 200 }} /&gt;</code>.',
  ],
  json: [
    'These are all the settings of the character: shape, colours, face, limbs, accessories, emotion and animation.',
    'Use them in your own code or keep them as a record. To reopen the character in ClayMates, use “Copy link” in the export menu.',
  ],
};

export function createEmbedModal({ getHash, getConfig, getTitle, toast, onCopy }) {
  const root = document.createElement('div');
  root.className = 'em-overlay';
  root.hidden = true;
  root.innerHTML = `
    <div class="em-dialog" role="dialog" aria-modal="true" aria-labelledby="em-title">
      <header class="em-head">
        <h2 id="em-title">Export code</h2>
        <button class="em-close" type="button" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <p class="em-lead">Put this character on your website: it appears on a transparent background, plays its animation and follows the cursor with its eyes.</p>
      <div class="em-tabs" role="tablist" aria-label="Format">
        ${FORMATS.map((f) => `<button type="button" class="em-tab" role="tab" data-id="${f.id}">${f.label}</button>`).join('')}
      </div>
      <div class="em-sizes" role="radiogroup" aria-label="Size">
        ${SIZES.map((s) => `<button type="button" class="em-size" role="radio" data-id="${s.id}">${s.label}<small>${s.px ? `${s.px}×${s.px}` : s.hint}</small></button>`).join('')}
      </div>
      <textarea class="em-code" readonly spellcheck="false" aria-label="Code"></textarea>
      <button class="em-copy" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>
        <span>Copy code</span>
      </button>
      <ol class="em-steps"></ol>
      <p class="em-warn" hidden></p>
    </div>`;
  document.body.appendChild(root);

  const q = (s) => root.querySelector(s);
  const code = q('.em-code'), copyBtn = q('.em-copy'), warn = q('.em-warn'), steps = q('.em-steps'), sizes = q('.em-sizes');
  let size = SIZES[1], format = FORMATS[0], lastFocus = null;

  const local = () => /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(location.hostname);
  // embed URL: this site when it is online, the live site when running locally
  const base = () => (local() ? LIVE_URL : `${location.origin}${location.pathname}`);
  const url = () => `${base()}?embed#${getHash()}`;

  function render() {
    root.querySelectorAll('.em-tab').forEach((b) => {
      const on = b.dataset.id === format.id;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
    });
    root.querySelectorAll('.em-size').forEach((b) => {
      const on = b.dataset.id === size.id;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    });
    sizes.hidden = format.id === 'json';
    code.value = format.id === 'html' ? htmlSnippet(url(), size, getTitle())
      : format.id === 'react' ? reactSnippet(url(), size, getTitle())
      : JSON.stringify(getConfig(), null, 2);
    code.classList.toggle('tall', format.id !== 'html');
    steps.innerHTML = HINTS[format.id].map((h) => `<li>${h}</li>`).join('');
    warn.hidden = !(local() && format.id !== 'json');
    warn.textContent = warn.hidden ? '' : `The site is running locally, so the code points to the live site ${LIVE_URL.replace(/\/$/, '')}. Publish your changes there so the embedded character looks the same.`;
  }

  async function copy() {
    try { await navigator.clipboard.writeText(code.value); }
    catch { code.select(); document.execCommand && document.execCommand('copy'); }
    copyBtn.classList.add('done');
    copyBtn.querySelector('span').textContent = 'Copied';
    toast && toast('Code copied');
    onCopy && onCopy({ format: format.id, size: size.id });
    clearTimeout(copy.t);
    copy.t = setTimeout(() => { copyBtn.classList.remove('done'); copyBtn.querySelector('span').textContent = 'Copy code'; }, 1800);
  }

  function open() {
    lastFocus = document.activeElement;
    render();
    root.hidden = false;
    requestAnimationFrame(() => root.classList.add('open'));
    copyBtn.focus();
  }
  function close() {
    root.classList.remove('open');
    setTimeout(() => { root.hidden = true; }, 220);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  root.querySelectorAll('.em-tab').forEach((b) => b.addEventListener('click', () => { format = FORMATS.find((f) => f.id === b.dataset.id); render(); }));
  root.querySelectorAll('.em-size').forEach((b) => b.addEventListener('click', () => { size = SIZES.find((s) => s.id === b.dataset.id); render(); }));
  copyBtn.addEventListener('click', copy);
  code.addEventListener('focus', () => code.select());
  q('.em-close').addEventListener('click', close);
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = [...root.querySelectorAll('button, textarea')].filter((el) => el.offsetParent);
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });

  return { open, close };
}
