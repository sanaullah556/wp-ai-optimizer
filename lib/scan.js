'use strict';
const { request, normalizeUrl, decode, ScanError } = require('./safe-fetch');
const { parseTags } = require('./parse-html');
const { evaluate } = require('./score');

const MAX_FILES = 60;
const FILE_BUDGET_MS = 20000;

const fileName = (u) => {
  const last = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
  let s = last; try { s = decodeURIComponent(last); } catch { /* keep raw */ }
  return s.length > 60 ? s.slice(0, 57) + '...' : s;
};

function maxAge(headers) {
  const cc = String(headers['cache-control'] || '');
  if (/no-store|no-cache/i.test(cc)) return 0;
  const m = /max-age=(\d+)/i.exec(cc);
  if (m) return Number(m[1]);
  const exp = Date.parse(headers.expires || '');
  return Number.isNaN(exp) ? 0 : Math.max(0, (exp - Date.now()) / 1000);
}

function cacheHit(h) {
  const v = ['x-wpao-cache', 'x-cache', 'cf-cache-status', 'x-litespeed-cache', 'x-proxy-cache', 'x-nginx-cache', 'x-fastcgi-cache', 'x-hcdn-cache-status', 'x-varnish-cache', 'x-sucuri-cache']
    .map((k) => String(h[k] || '')).join(' ');
  return /\bhit\b/i.test(v) || Number(h.age) > 0;
}

function collect(tags, base) {
  const baseTag = tags.find((t) => t.name === 'base' && t.attrs.href);
  let root = base;
  if (baseTag) { try { root = new URL(baseTag.attrs.href, base); } catch { /* ignore */ } }
  const abs = (s) => { try { const u = new URL(s.trim(), root); u.hash = ''; return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };

  const files = new Map();
  const add = (kind, src) => {
    const u = src ? abs(src) : null;
    if (u && !files.has(u.href)) files.set(u.href, { kind, url: u });
  };
  const p = {
    images: [], scripts: 0, blocking: [], inlineScriptBytes: 0, styles: 0, iframes: 0, iframesLazy: 0,
    title: '', description: '', viewport: false, h1: 0, generator: '', restRoot: '', insecure: 0, themes: new Set(), plugins: new Set(),
  };
  for (const { name, attrs, inHead, text } of tags) {
    const src = attrs.src || attrs.href || '';
    if (src) {
      const m = /\/wp-content\/(themes|plugins)\/([a-z0-9._-]+)\//i.exec(src);
      if (m) p[m[1].toLowerCase()].add(m[2]);
    }
    if (name === 'img') {
      const real = attrs['data-src'] || attrs['data-lazy-src'] || attrs.src || '';
      if (!real || (real.startsWith('data:') && !attrs.srcset)) continue;
      p.images.push({
        lazy: attrs.loading === 'lazy' || 'data-src' in attrs || 'data-lazy-src' in attrs,
        sized: Boolean(attrs.width && attrs.height),
        alt: 'alt' in attrs,
      });
      add('image', real);
    } else if (name === 'script') {
      const type = (attrs.type || '').toLowerCase();
      const isJs = !type || type === 'module' || /javascript|ecmascript/.test(type);
      if (!isJs) continue;
      if (attrs.src) {
        p.scripts++;
        add('script', attrs.src);
        if (inHead && !('async' in attrs) && !('defer' in attrs) && type !== 'module') {
          const u = abs(attrs.src); if (u) p.blocking.push(fileName(u));
        }
      } else p.inlineScriptBytes += text.length;
    } else if (name === 'link') {
      const rel = (attrs.rel || '').toLowerCase().split(/\s+/);
      if (rel.includes('stylesheet')) { p.styles++; add('style', attrs.href); }
      else if (rel.includes('preload') && attrs.as === 'font') add('font', attrs.href);
      if (rel.includes('https://api.w.org/')) p.restRoot = attrs.href || '';
    } else if (name === 'iframe') {
      p.iframes++; if (attrs.loading === 'lazy') p.iframesLazy++;
    } else if (name === 'meta') {
      const k = (attrs.name || '').toLowerCase();
      if (k === 'description') p.description = (attrs.content || '').trim();
      if (k === 'viewport') p.viewport = true;
      if (k === 'generator' && /wordpress/i.test(attrs.content || '')) p.generator = attrs.content.trim().slice(0, 60);
    } else if (name === 'title' && !p.title) p.title = text.trim().slice(0, 200);
    else if (name === 'h1') p.h1++;
  }
  p.files = [...files.values()];
  if (base.protocol === 'https:') p.insecure = p.files.filter((f) => f.url.protocol === 'http:').length;
  return p;
}

async function measureFile(f) {
  const accept = f.kind === 'image' ? 'image/avif,image/webp,image/*,*/*;q=0.8' : '*/*';
  const out = { kind: f.kind, name: fileName(f.url), host: f.url.host, bytes: null, type: '', maxAge: 0, compressed: false, ok: false };
  try {
    let r = await request(f.url, { method: 'HEAD', timeout: 6000, accept, readBody: false });
    let bytes = Number(r.headers['content-length']) || 0;
    if (r.status >= 400 || !bytes) {
      r = await request(f.url, { timeout: 8000, accept, readBody: false, maxBytes: 5e6 });
      bytes = r.size;
    }
    out.ok = r.status < 400;
    out.bytes = out.ok ? bytes : 0;
    out.type = String(r.headers['content-type'] || '').split(';')[0];
    out.maxAge = maxAge(r.headers);
    out.compressed = Boolean(r.headers['content-encoding']);
  } catch { /* a file that fails is reported as not measured */ }
  return out;
}

async function measureAll(files, onProgress) {
  const list = files.slice(0, MAX_FILES);
  const results = new Array(list.length);
  const deadline = Date.now() + FILE_BUDGET_MS;
  let next = 0; let finished = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < list.length && Date.now() < deadline) {
      const i = next++;
      results[i] = await measureFile(list[i]);
      onProgress(++finished, list.length);
    }
  }));
  return results.filter(Boolean);
}

/** Scans one page. onStage receives real progress as the work happens. */
async function scan(input, onStage = () => {}) {
  const url = normalizeUrl(input);
  const typedScheme = /^https?:\/\//i.test(String(input).trim());
  onStage({ stage: 'connect' });
  const opts = { accept: 'text/html,application/xhtml+xml', timeout: 15000 };
  let first;
  try { first = await request(url, opts); } catch (e) {
    // "mysite.com" with no https available: try plain http before giving up.
    if (typedScheme || e instanceof ScanError && e.code !== 'timeout') throw e;
    const plain = new URL(url); plain.protocol = 'http:';
    first = await request(plain, opts);
  }
  if (first.status >= 400) {
    const why = [401, 403, 429, 503].includes(first.status) ? ' It may be blocking automated visits.' : '';
    throw new ScanError('status', `The website answered with error ${first.status} instead of a page.${why}`);
  }
  if (first.truncated) throw new ScanError('too_big', 'This page is too large to scan.');
  const type = String(first.headers['content-type'] || '');
  if (type && !/html/i.test(type)) throw new ScanError('not_html', 'This address opens a file, not a web page. Scan the home page instead.');

  onStage({ stage: 'page' });
  // A second visit shows whether the site keeps a ready-made copy (page cache).
  let second = null;
  try { second = await request(first.url, opts); } catch { /* one good answer is enough */ }
  if (second && (second.status !== 200 || second.truncated)) second = null;
  const main = second || first;
  const html = decode(main.body, main.headers['content-encoding']).toString('utf8');
  const page = collect(parseTags(html), main.url);

  onStage({ stage: 'files', done: 0, total: Math.min(page.files.length, MAX_FILES) });
  const files = await measureAll(page.files, (done, total) => onStage({ stage: 'files', done, total }));

  onStage({ stage: 'score' });
  const collapsed = html.replace(/<!--(?!\[)[\s\S]*?-->/g, '').replace(/\s+/g, ' ').length;
  const isWp = Boolean(page.generator || page.restRoot || page.themes.size || page.plugins.size || /\/wp-(content|includes)\//.test(html));
  let home = main.url.origin + '/';
  if (page.restRoot) {
    try {
      const r = new URL(page.restRoot, main.url);
      if (r.host === main.url.host) home = r.origin + r.pathname.replace(/(index\.php\/?)?(wp-json\/.*)?$/, '');
    } catch { /* keep origin */ }
  }
  const data = {
    url: main.url.href,
    host: main.url.host,
    https: main.url.protocol === 'https:',
    ttfb: Math.round(Math.min(first.ttfb, second ? second.ttfb : Infinity)),
    htmlTime: Math.round(Math.min(first.total, second ? second.total : Infinity)),
    redirects: first.redirects,
    htmlBytes: main.size,
    htmlChars: html.length,
    htmlSavable: Math.max(0, html.length - collapsed),
    compressed: Boolean(main.headers['content-encoding']),
    cacheHit: Boolean(second && cacheHit(second.headers)),
    page, files,
    filesFound: page.files.length,
    wp: { detected: isWp, version: (/wordpress\s+([\d.]+)/i.exec(page.generator) || [])[1] || '', home, theme: [...page.themes][0] || '', plugins: page.plugins.size, optimizer: Boolean(main.headers['x-wpao']) },
  };
  return evaluate(data);
}

module.exports = { scan, collect, maxAge, cacheHit };
