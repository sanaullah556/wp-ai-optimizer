'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Builds an element. Text always goes in as plain text, never as HTML. */
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'style') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
    return n;
  };
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('wpao-' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('wpao-' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const size = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(b ? 1 : 0, Math.round(b / 1024)) + ' KB');
  const time = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : ms + ' ms');
  const tone = (s) => (s >= 80 ? 'good' : s >= 50 ? 'mid' : 'low');
  const countUp = (node, from, to, ms = 1300, digits = 0) => {
    if (node._raf) cancelAnimationFrame(node._raf);
    if (calm) { node.textContent = to.toFixed(digits); return; }
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, Math.max(0, (t - t0) / ms));
      node.textContent = (from + (to - from) * (1 - (1 - p) ** 3)).toFixed(digits);
      if (p < 1) node._raf = requestAnimationFrame(tick);
    };
    node._raf = requestAnimationFrame(tick);
  };
  let toastTimer;
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200); };

  /* ---------- Example page: a loading chart that reacts to each switch ---------- */
  const SWITCHES = [['cache', 'Page cache'], ['images', 'Compress images'], ['lazy', 'Lazy load'], ['defer', 'Defer scripts'], ['minify', 'Minify']];
  const on = Object.fromEntries(SWITCHES.map(([k]) => [k, false]));
  const SPAN = 6;
  const C = { html: 'var(--petrol)', css: 'var(--sky)', js: 'var(--plum)', img: 'var(--coral)' };
  function model() {
    const m = on.minify ? 0.8 : 1; const pic = on.images ? 0.38 : 1; const html = on.cache ? 0.3 : 1.3;
    const css = 0.55 * m; const js = 0.95 * m; const js2 = 0.75 * m;
    const css1 = html + css; const jsEnd = html + 0.1 + js + js2 * 0.7;
    const imgStart = on.defer ? css1 : Math.max(css1, jsEnd);
    const hero = 1.5 * pic;
    const crowd = on.lazy ? 1 : 1.3; // images further down compete for the same connection
    const ready = imgStart + hero * crowd;
    const jsAt = on.defer ? ready - 0.35 : html + 0.1;
    const g = imgStart + 0.15;
    return { ready, rows: [
      ['Page', C.html, 0, html], ['Styles', C.css, html, css], ['Theme script', C.js, jsAt, js], ['Slider script', C.js, jsAt + 0.3 * js, js2],
      ['Main photo', C.img, imgStart, hero * crowd],
      ...[1.15, 1.3, 1.05].map((w, i) => ['Photo ' + (i + 2), C.img, on.lazy ? ready + 0.2 : g + i * 0.12, w * pic, on.lazy]),
    ] };
  }
  const fall = $('#fall'); const rows = []; let line; let shown = 0;
  function drawDemo() {
    const { ready, rows: data } = model();
    if (!rows.length) {
      for (const [name, c] of data) { const r = el('div', { className: 'fall-row', style: { '--c': c } }, el('span', {}, name), el('i'), el('em', {}, 'on scroll')); rows.push(r); fall.append(r); }
      line = el('div', { className: 'fall-line' }); fall.append(line);
    }
    data.forEach(([, , x, w, later], i) => {
      const bar = rows[i].children[1]; const left = Math.min(x, SPAN - 0.1);
      bar.style.setProperty('--x', (left / SPAN) * 100 + '%');
      bar.style.setProperty('--w', (Math.min(w, SPAN - left) / SPAN) * 100 + '%');
      rows[i].classList.toggle('later', Boolean(later));
    });
    line.style.left = `calc(92px + (100% - 92px) * ${ready / SPAN})`;
    countUp($('#demo-num'), shown || ready, ready, 900, 1); shown = ready;
  }
  const flip = (k, v) => { on[k] = v; $(`[data-sw="${k}"]`).setAttribute('aria-checked', String(v)); drawDemo(); };
  let auto = [];
  for (const [k, label] of SWITCHES) {
    $('#switches').append(el('button', { type: 'button', className: 'sw', role: 'switch', 'aria-checked': 'false', 'data-sw': k, onclick: () => { auto.forEach(clearTimeout); auto = []; flip(k, !on[k]); } }, label));
  }
  drawDemo();
  if (!calm) auto = SWITCHES.map(([k], i) => setTimeout(() => flip(k, true), 1500 + i * 1050));

  /* ---------- Scan ---------- */
  const form = $('#scan-form'); const input = $('#url'); const errorBox = $('#form-error');
  let controller = null; let session = { features: null, key: '', before: null };
  const showError = (msg) => {
    errorBox.textContent = msg; const f = $('.field'); f.classList.remove('bad'); void f.offsetWidth; f.classList.add('bad'); input.setAttribute('aria-invalid', 'true');
    input.focus();
  };
  const clearError = () => { errorBox.textContent = ''; $('.field').classList.remove('bad'); input.removeAttribute('aria-invalid'); };
  input.addEventListener('input', clearError);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return showError('Enter your website address first.');
    if (/\s/.test(v) || !/[.:]/.test(v)) return showError('That address is not complete. Try something like mysite.com.');
    session = { features: null, key: '', before: null };
    startScan(v);
  });
  $('#cancel').addEventListener('click', () => controller && controller.abort());

  const ORDER = ['connect', 'page', 'files', 'score'];
  function setStage(s) {
    const at = ORDER.indexOf(s.stage); if (at < 0) return;
    document.querySelectorAll('#stages li').forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'now' : ''; });
    if (s.stage === 'files' && s.total) $('#file-count').textContent = `${s.done} of ${s.total}`;
  }
  async function readScan(url, signal) {
    let res;
    try { res = await fetch('api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), signal }); } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('The scan service cannot be reached. Check your connection and try again.');
    }
    const kind = res.headers.get('content-type') || '';
    if (!/json/.test(kind)) throw new Error('The scan service is not running here. You can still open the sample report.');
    if (!/ndjson/.test(kind)) { const j = await res.json(); throw new Error(j.error ? j.error.message : 'The scan did not finish. Try again.'); }
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let report = null;
    const handle = (l) => { if (!l.trim()) return; const o = JSON.parse(l); if (o.error) throw new Error(o.error.message); if (o.report) report = o.report; else setStage(o); };
    for (;;) {
      const { value, done } = await reader.read();
      buf += value ? dec.decode(value, { stream: true }) : '';
      const parts = buf.split('\n'); buf = done ? '' : parts.pop();
      parts.forEach(handle);
      if (done) break;
    }
    if (!report) throw new Error('The scan stopped before it finished. Try again.');
    return report;
  }
  async function startScan(url) {
    if (controller) return;
    clearError();
    controller = new AbortController();
    const btn = $('button', form); btn.disabled = true; btn.textContent = 'Scanning...';
    $('#scan-host').textContent = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    $('#file-count').textContent = '';
    setStage({ stage: 'connect' });
    $('#report').hidden = true; $('#scanning').hidden = false;
    $('#scanning').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    try {
      const report = await readScan(url, controller.signal);
      const list = store.get('recent', []);
      const last = list.find((r) => r.url === report.url);
      const before = session.before ?? (last ? last.score : null);
      store.set('recent', [{ url: report.url, host: report.host, score: report.score, at: report.scannedAt }, ...list.filter((r) => r.url !== report.url)].slice(0, 8));
      drawRecent();
      render(report, { before });
    } catch (e) {
      $('#scanning').hidden = true;
      scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
      if (e.name === 'AbortError') toast('Scan stopped.'); else showError(e.message);
    } finally {
      controller = null; btn.disabled = false; btn.textContent = 'Scan My Website';
    }
  }

  /* ---------- Report ---------- */
  const KINDS = { html: 'Page code', style: 'Styles', script: 'Scripts', image: 'Images', font: 'Fonts' };
  const FEATURES = [['lazyload', 'Lazy load', 1], ['cache', 'Page cache', 1], ['minify', 'Minify HTML', 1], ['heartbeat', 'Slower heartbeat', 1], ['cleanup', 'Clean page head', 1], ['webp', 'WebP for new uploads', 1], ['browser_cache', 'Browser cache', 1], ['defer', 'Defer scripts (test after)', 0]];

  function verdict(r) {
    const high = r.todo.filter((t) => t.impact === 'high').length;
    if (!r.todo.length) return 'Everything we check is in good shape.';
    const n = r.todo.length;
    const list = `${n} thing${n === 1 ? '' : 's'} to improve`;
    if (r.score >= 80) return `This page is in good shape, with ${list}.`;
    return `We found ${list}. ${high ? `Start with the ${high === 1 ? 'one' : high} at the top, because ${high === 1 ? 'it makes' : 'they make'} the biggest difference.` : 'None is large on its own, but they add up.'}`;
  }
  function render(r, { before = null, sample = false } = {}) {
    const box = $('#report'); const R = 100; const LEN = 2 * Math.PI * R;
    const num = el('strong', {}, calm ? String(r.score) : '0');
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 220 220'); svg.setAttribute('aria-hidden', 'true');
    const circle = (cls) => { const c = document.createElementNS(NS, 'circle'); for (const [k, v] of [['cx', 110], ['cy', 110], ['r', R], ['class', cls]]) c.setAttribute(k, v); svg.append(c); return c; };
    circle('track'); const arc = circle('arc'); arc.style.strokeDasharray = LEN; arc.style.strokeDashoffset = LEN;
    const diff = before === null ? null : r.score - before;
    const bars = [];
    const total = r.metrics.weight || 1;

    const body = [
      sample && el('p', { className: 'sample-note' }, 'This is a sample report for a test shop. Enter your own address above to scan your site.'),
      el('div', { className: 'summary' },
        el('div', { className: 'ring ' + tone(r.score) }, svg, el('div', {}, num, 'out of 100')),
        el('div', {},
          el('h2', {}, `Site Health Score for ${r.host}`),
          el('p', { className: 'verdict' }, verdict(r)),
          diff ? el('p', { className: 'delta' + (diff < 0 ? ' down' : '') }, diff > 0 ? `Up ${diff} from your last scan (${before})` : `Down ${-diff} from your last scan (${before})`) : null,
          el('div', { className: 'actions' },
            !sample && el('button', { type: 'button', className: 'btn btn-main', onclick: () => startScan(r.url) }, 'Scan again'),
            el('button', { type: 'button', className: 'btn btn-soft', onclick: printReport }, 'Save as PDF'),
            !sample && el('button', { type: 'button', className: 'btn btn-soft', onclick: () => share(r) }, 'Share')))),
      el('dl', { className: 'facts' },
        [['First answer', time(r.metrics.ttfb)], ['Page size', size(r.metrics.weight)], ['Files', r.metrics.requests], ['Estimated load on 4G', time(r.metrics.load)]].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v))))),
      el('div', { className: 'split' },
        el('div', {}, el('h3', {}, 'Score by area'), r.categories.map((c) => {
          const i = el('i', { style: { transform: 'scaleX(0)' } }); bars.push([i, c.score]);
          return el('div', { className: 'cat ' + tone(c.score) }, el('span', {}, c.name), el('b', {}, String(c.score)), el('div', { className: 'bar' }, i));
        })),
        el('div', {}, el('h3', {}, 'What visitors download'),
          el('div', { className: 'stack', 'aria-hidden': 'true' }, Object.keys(KINDS).filter((k) => r.weights[k]).map((k) => el('i', { className: 'k-' + k, style: { '--v': r.weights[k] / total } }))),
          el('ul', { className: 'key' }, Object.keys(KINDS).filter((k) => r.weights[k]).map((k) => el('li', { className: 'k-' + k }, `${KINDS[k]} ${size(r.weights[k])}`))),
          el('ul', { className: 'heavy' }, r.heaviest.slice(0, 5).map((f) => el('li', { className: 'k-' + f.kind }, el('span', { title: f.name }, f.name), el('b', {}, size(f.bytes))))))),
      r.wp.detected && connectPanel(r, sample),
      fixes(r),
      el('p', { className: 'method' }, `Measured from our server${sample ? '' : ' on ' + new Date(r.scannedAt).toLocaleString()}. We weighed ${r.metrics.measured} of ${r.metrics.found} files named in the page code. Files that scripts or style files add later are not counted. The 4G estimate assumes 9 Mbps.`),
    ];
    box.replaceChildren(...body.filter(Boolean));
    $('#scanning').hidden = true; box.hidden = false;
    box.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    box.focus({ preventScroll: true });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      arc.style.strokeDashoffset = LEN * (1 - r.score / 100);
      bars.forEach(([i, s], n) => { i.style.transitionDelay = n * 90 + 'ms'; i.style.transform = `scaleX(${s / 100})`; });
      countUp(num, before ?? 0, r.score, 1500);
    }));
    if (!sample && ((diff !== null && diff > 0) || r.score >= 90)) setTimeout(() => celebrate($('.ring')), calm ? 0 : 1300);
  }

  function fixes(r) {
    const list = el('div'); const doneKey = 'done-' + r.host; const done = new Set(store.get(doneKey, []));
    const views = [['todo', `To improve (${r.todo.length})`, () => r.todo], ['plugin', `Plugin can help (${r.todo.filter((t) => t.fix).length})`, () => r.todo.filter((t) => t.fix)], ['passed', `Passed (${r.passed.length})`, () => r.passed]].filter(([id]) => id !== 'plugin' || r.wp.detected);
    const item = (c) => {
      const active = c.fix && session.features && session.features[c.fix];
      const d = el('details', { className: `fix ${c.passed ? 'ok' : c.impact === 'low' ? 'lowi' : c.impact}` },
        el('summary', {},
          el('span', { className: 'mark', title: c.passed ? 'Passed' : c.impact[0].toUpperCase() + c.impact.slice(1) + ' impact' }, el('i')),
          el('span', {}, el('span', { className: 'fix-title' }, c.title), el('span', { className: 'fix-value' }, c.passed ? c.value : `${c.value}, ${c.impact} impact`)),
          !c.passed && c.fix ? el('span', { className: 'tag' }, active ? 'On in the plugin' : 'Plugin can help') : el('span')),
        el('div', { className: 'fix-body' }, el('p', {}, c.why),
          !c.passed && [
            el('ul', {}, c.how.map((h) => el('li', {}, h))),
            c.files.length ? el('ul', { className: 'names' }, c.files.map((f) => el('li', {}, el('span', {}, f.name), f.size && el('b', {}, f.size)))) : null,
            c.fix && c.fixNote ? el('p', {}, c.fixNote) : null,
            el('label', { className: 'tick' }, el('input', { type: 'checkbox', checked: done.has(c.id), onchange: (e) => { e.target.checked ? done.add(c.id) : done.delete(c.id); store.set(doneKey, [...done]); d.classList.toggle('done-by-user', e.target.checked); } }), 'I have done this'),
          ]));
      if (!c.passed && done.has(c.id)) d.classList.add('done-by-user');
      return d;
    };
    const show = (id) => {
      const items = views.find((v) => v[0] === id)[2]();
      list.replaceChildren(...(items.length ? items.map(item) : [el('p', { className: 'empty' }, id === 'passed' ? 'Nothing has passed yet. Start with the first item under To improve.' : 'Nothing left to do here.')]));
      tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === id)));
    };
    const tabs = el('div', { className: 'tabs', role: 'group', 'aria-label': 'Filter' }, views.map(([id, label]) => el('button', { type: 'button', 'data-v': id, onclick: () => show(id) }, label)));
    show('todo');
    return el('div', { className: 'fixes' }, el('div', { className: 'fixes-head' }, el('h3', {}, 'Your recommendations'), tabs), list);
  }

  /* ---------- One-click optimization through the plugin ---------- */
  function connectPanel(r, sample) {
    if (sample) return el('div', { className: 'connect' }, el('h2', {}, 'Optimize in one click'), el('p', {}, 'On your own WordPress report, you can paste a key from the plugin here and optimize your site without leaving the page.'), el('a', { className: 'btn btn-main', href: '#plugin' }, 'Get the plugin'));
    const msg = el('div', { className: 'connect-msg', role: 'status' });
    const say = (text, bad, notes = []) => { msg.className = 'connect-msg' + (bad ? ' bad' : ''); msg.replaceChildren(el('p', {}, text), ...notes.map((n) => el('p', {}, n))); };
    const addr = el('input', { type: 'text', value: r.wp.home, inputMode: 'url', autocapitalize: 'none', spellcheck: false });
    const key = el('input', { type: 'password', value: session.key, placeholder: 'wpao_...', autocomplete: 'off', spellcheck: false });
    const boxes = FEATURES.map(([id, label, def]) => [id, el('input', { type: 'checkbox', checked: session.features ? session.features[id] : Boolean(def) }), label]);
    const go = el('button', { type: 'submit', className: 'btn btn-main' }, 'Optimize my site');
    const undo = el('button', { type: 'button', className: 'btn btn-soft', hidden: !session.canUndo, onclick: () => run('restore') }, 'Undo last change');
    const call = async (action) => {
      let res;
      try { res = await fetch('api/plugin/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: addr.value, key: key.value.trim(), features: boxes.filter((b) => b[1].checked).map((b) => b[0]) }) }); } catch { throw new Error('The connection failed. Try again.'); }
      const j = await res.json().catch(() => ({ error: { message: 'The connection failed. Try again.' } }));
      if (j.error) throw new Error(j.error.message);
      return j;
    };
    const run = async (action) => {
      if (!key.value.trim()) { say('Paste the connection key from the plugin page first.', true); key.focus(); return; }
      go.disabled = undo.disabled = true; say(action === 'optimize' ? 'Optimizing your site...' : 'Putting your settings back...');
      try {
        const out = await call(action);
        session = { features: out.features, key: key.value.trim(), canUndo: out.canUndo, before: r.score, notes: out.notes };
        say(action === 'optimize' ? 'Done. Scanning again to measure the change.' : 'Your previous settings are back. Scanning again.', false, out.notes);
        await new Promise((ok) => setTimeout(ok, out.notes.length ? 2600 : 1100));
        await startScan(r.url);
      } catch (e) { say(e.message, true); } finally { go.disabled = undo.disabled = false; }
    };
    if (session.features) say('Connected. You can change the choices and optimize again.', false, session.notes || []);
    return el('div', { className: 'connect' },
      el('h2', {}, session.features ? 'Your site is connected' : 'Optimize in one click'),
      el('p', {}, session.features ? 'The switches below match your site right now.' : 'Install the plugin, open AI Optimizer in WordPress, create a connection key and paste it here. Make a backup before your first change.', ' ', !session.features && el('a', { href: '#plugin' }, 'Get the plugin')),
      el('form', { className: 'connect-form', onsubmit: (e) => { e.preventDefault(); run('optimize'); } },
        el('label', {}, 'Site address', addr), el('label', {}, 'Connection key', key),
        el('fieldset', { className: 'features' }, el('legend', {}, 'Turn on'), boxes.map(([, b, label]) => el('label', {}, b, label))),
        el('div', { className: 'connect-foot' }, go, undo), msg));
  }

  /* ---------- Extras ---------- */
  function printReport() {
    const all = [...document.querySelectorAll('.fix')]; const was = all.map((d) => d.open);
    all.forEach((d) => { d.open = true; });
    addEventListener('afterprint', () => all.forEach((d, i) => { d.open = was[i]; }), { once: true });
    print();
  }
  async function share(r) {
    const link = `${location.origin}${location.pathname}?url=${encodeURIComponent(r.url)}`;
    const data = { title: 'Site Health Score', text: `${r.host} scored ${r.score} out of 100`, url: link };
    try { if (navigator.share) return await navigator.share(data); await navigator.clipboard.writeText(link); toast('Link copied. It runs a fresh scan when opened.'); } catch (e) { if (e.name !== 'AbortError') toast('The link could not be copied.'); }
  }
  /** A burst of little loading bars, for a score that went up. */
  function celebrate(from) {
    if (calm || !from) return;
    const b = from.getBoundingClientRect(); const colors = ['#0f6b68', '#f0705a', '#4fa3c7', '#8467b8'];
    for (let i = 0; i < 34; i++) {
      const n = el('i', { className: 'bit', style: { left: b.left + b.width / 2 + 'px', top: b.top + b.height / 2 + 'px', width: 12 + Math.random() * 26 + 'px', background: colors[i % 4] } });
      document.body.append(n);
      const a = (i / 34) * Math.PI * 2; const d = b.width * (0.6 + Math.random() * 0.5);
      n.animate([{ transform: 'translate(-50%,-50%) scaleX(.2)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), ${Math.sin(a) * d}px)`, opacity: 1, offset: 0.55 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d * 1.1}px), ${Math.sin(a) * d + 130}px) scaleX(.6)`, opacity: 0 }], { duration: 1300 + Math.random() * 600, easing: 'cubic-bezier(.15,.75,.35,1)' }).onfinish = () => n.remove();
    }
  }
  function drawRecent() {
    const list = store.get('recent', []);
    $('#recent').hidden = $('#nav-recent').hidden = !list.length;
    $('#recent-list').replaceChildren(...list.map((r) => el('li', {}, el('button', { type: 'button', title: 'Scan again', onclick: () => { session = { features: null, key: '', before: null }; input.value = r.url; startScan(r.url); } }, el('b', {}, String(r.score)), el('span', {}, r.url.replace(/^https?:\/\//, '').replace(/\/$/, '')), new Date(r.at).toLocaleDateString()))));
  }
  $('#clear-recent').addEventListener('click', () => { store.set('recent', []); drawRecent(); toast('List cleared.'); });
  $('#see-sample').addEventListener('click', async () => {
    try { const r = await (await fetch('sample-report.json')).json(); session = { features: null, key: '', before: null }; render(r, { sample: true }); } catch { toast('The sample report could not be opened.'); }
  });
  drawRecent();
  const asked = new URLSearchParams(location.search).get('url');
  if (asked) { input.value = asked; auto.forEach(clearTimeout); startScan(asked); }
})();
