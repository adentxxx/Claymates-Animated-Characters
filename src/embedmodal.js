// "Export code" — modal with ready-to-paste code that puts the current character on another site.
// The character runs in embed mode (?embed: character only, transparent background, plays its
// animation); the whole character lives in the URL hash, so the code needs nothing else.
// Formats: HTML <iframe>, a React component, and the raw character settings as JSON.
// The embed is always fluid: it fills the width of its container.
const FORMATS = [
  {
    id: 'html', label: 'HTML',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#e34f26" d="M1.5 0h21l-1.91 21.563L11.977 24l-8.564-2.438L1.5 0zm7.031 9.75l-.232-2.718 10.059.003.23-2.622L5.412 4.41l.698 8.01h9.126l-.326 3.426-2.91.804-2.955-.81-.188-2.11H6.248l.33 4.171L12 19.351l5.379-1.443.744-8.157H8.531z"/></svg>',
  },
  {
    id: 'react', label: 'React',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#149eca" stroke-width="1.5"><circle cx="12" cy="12" r="2.1" fill="#149eca" stroke="none"/><ellipse cx="12" cy="12" rx="11" ry="4.3"/><ellipse cx="12" cy="12" rx="11" ry="4.3" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="11" ry="4.3" transform="rotate(120 12 12)"/></svg>',
  },
  {
    id: 'json', label: 'JSON',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#b7791f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 3H7.5a2.5 2.5 0 0 0-2.5 2.5v3.6A2.9 2.9 0 0 1 2.5 12 2.9 2.9 0 0 1 5 14.9v3.6A2.5 2.5 0 0 0 7.5 21h1M15.5 3h1A2.5 2.5 0 0 1 19 5.5v3.6a2.9 2.9 0 0 0 2.5 2.9 2.9 2.9 0 0 0-2.5 2.9v3.6a2.5 2.5 0 0 1-2.5 2.5h-1"/><path d="M9.5 12h.01M14.5 12h.01"/></svg>',
  },
];
// where the embed code points: the live site, unless this copy is itself published elsewhere
export const LIVE_URL = 'https://claymates.fun/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function htmlSnippet(url, title) {
  return `<iframe
  src="${esc(url)}"
  title="${esc(title)}"
  loading="lazy"
  allowtransparency="true"
  style="
    width: 100%;
    max-width: 520px;
    height: auto;
    aspect-ratio: 1 / 1;
    border: 0;
    background: transparent;
    overflow: hidden;
  "
></iframe>`;
}

function reactSnippet(url, title) {
  return `// Render <ClayMate /> where the character should appear
const CLAYMATE_SRC =
  ${JSON.stringify(url)};

export function ClayMate({ style, ...props }) {
  return (
    <iframe
      src={CLAYMATE_SRC}
      title=${JSON.stringify(title)}
      loading="lazy"
      style={{
        width: "100%",
        maxWidth: 520,
        aspectRatio: "1 / 1",
        border: 0,
        background: "transparent",
        overflow: "hidden",
        ...style,
      }}
      {...props}
    />
  );
}`;
}

// Syntax highlighting: the first token that matches at a position wins, the rest stays plain text
const TOKENS = {
  html: [['str', /"[^"]*"/], ['tag', /<\/?[\w-]+|\/?>/], ['attr', /[\w-]+(?==)/]],
  react: [
    ['com', /\/\/[^\n]*/], ['str', /"(?:[^"\\]|\\.)*"/], ['kw', /\b(?:const|export|function|return)\b/],
    ['tag', /<\/?[A-Za-z]\w*|\/>/], ['attr', /\b\w+(?==["{]|:)/], ['num', /\b\d+(?:\.\d+)?\b/],
  ],
  json: [['attr', /"(?:[^"\\]|\\.)*"(?=:)/], ['str', /"(?:[^"\\]|\\.)*"/], ['num', /-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/], ['kw', /\b(?:true|false|null)\b/]],
};
function highlight(text, lang) {
  const rules = TOKENS[lang];
  const re = new RegExp(rules.map(([, r]) => `(${r.source})`).join('|'), 'g');
  let out = '', at = 0;
  for (const m of text.matchAll(re)) {
    const rule = rules[m.slice(1).findIndex((g) => g !== undefined)];
    out += `${esc(text.slice(at, m.index))}<span class="tk-${rule[0]}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(text.slice(at));
}

const HINTS = {
  html: [
    'Copy the code.',
    'Paste it into the page HTML where the character should appear: in Webflow use an Embed element, in WordPress a “Custom HTML” block, in Tilda an “HTML code” block.',
    'The character fills the width of its container. To make it larger or smaller, edit <code>max-width</code>.',
  ],
  react: [
    'Copy the component into your project, for example <code>ClayMate.jsx</code>.',
    'Render <code>&lt;ClayMate /&gt;</code> where the character should appear.',
    'The character fills the width of its container. To limit it, pass <code>style</code>, e.g. <code>&lt;ClayMate style={{ maxWidth: 200 }} /&gt;</code>.',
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
        ${FORMATS.map((f) => `<button type="button" class="em-tab" role="tab" data-id="${f.id}">${f.icon}<span>${f.label}</span></button>`).join('')}
      </div>
      <div class="em-code" tabindex="0" role="region" aria-label="Code">
        <pre class="em-nums" aria-hidden="true"></pre>
        <pre class="em-src"><code></code></pre>
      </div>
      <button class="em-copy" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>
        <span>Copy code</span>
      </button>
      <ol class="em-steps"></ol>
      <p class="em-warn" hidden></p>
    </div>`;
  document.body.appendChild(root);

  const q = (s) => root.querySelector(s);
  const codeBox = q('.em-code'), nums = q('.em-nums'), code = q('.em-src code'), copyBtn = q('.em-copy'), warn = q('.em-warn'), steps = q('.em-steps');
  let format = FORMATS[0], text = '', lastFocus = null;

  const local = () => /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(location.hostname);
  // embed URL: this site when it is online, the live site when running locally
  const base = () => (local() ? LIVE_URL : `${location.origin}${location.pathname}`);
  const url = () => `${base()}?embed#${getHash()}`;

  function render() {
    root.querySelectorAll('.em-tab').forEach((b) => {
      const on = b.dataset.id === format.id;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
    });
    text = format.id === 'html' ? htmlSnippet(url(), getTitle())
      : format.id === 'react' ? reactSnippet(url(), getTitle())
      : JSON.stringify(getConfig(), null, 2);
    code.innerHTML = highlight(text, format.id);
    nums.textContent = text.split('\n').map((_, i) => i + 1).join('\n');
    codeBox.scrollTo(0, 0);
    steps.innerHTML = HINTS[format.id].map((h) => `<li>${h}</li>`).join('');
    warn.hidden = !(local() && format.id !== 'json');
    warn.textContent = warn.hidden ? '' : `The site is running locally, so the code points to the live site ${LIVE_URL.replace(/\/$/, '')}. Publish your changes there so the embedded character looks the same.`;
  }

  function selectCode() {
    const range = document.createRange();
    range.selectNodeContents(code);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(text); }
    catch { selectCode(); document.execCommand && document.execCommand('copy'); }
    copyBtn.classList.add('done');
    copyBtn.querySelector('span').textContent = 'Copied';
    toast && toast('Code copied');
    onCopy && onCopy({ format: format.id });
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
  copyBtn.addEventListener('click', copy);
  codeBox.addEventListener('keydown', (e) => {   // select all takes the code only, not the whole page
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyA') { e.preventDefault(); selectCode(); }
  });
  q('.em-close').addEventListener('click', close);
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = [...root.querySelectorAll('button, [tabindex="0"]')].filter((el) => el.offsetParent);
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });

  return { open, close };
}
