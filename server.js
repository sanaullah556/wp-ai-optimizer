'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { scan } = require('./lib/scan');
const { callPlugin } = require('./lib/plugin-client');
const { friendlyError, ScanError } = require('./lib/safe-fetch');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8',
};
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
};

// Every public file is read once at start, so only those files can ever be served.
const files = new Map();
(function load(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { load(full); continue; }
    const type = TYPES[path.extname(e.name)];
    if (!type) continue;
    const raw = fs.readFileSync(full);
    const route = '/' + path.relative(PUBLIC, full).split(path.sep).join('/');
    files.set(route, { type, raw, gz: /text|json|svg/.test(type) ? zlib.gzipSync(raw) : null, etag: '"' + crypto.createHash('sha1').update(raw).digest('base64url') + '"' });
  }
})(PUBLIC);

function serveFile(req, res, route) {
  const f = files.get(route === '/' ? '/index.html' : route);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY }); return res.end('Page not found'); }
  const headers = { 'Content-Type': f.type, ETag: f.etag, Vary: 'Accept-Encoding', 'Cache-Control': /font|image/.test(f.type) ? 'public, max-age=2592000' : 'no-cache', ...SECURITY };
  if (f.type === 'application/zip') headers['Content-Disposition'] = 'attachment';
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); return res.end(); }
  let body = f.raw;
  if (f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = f.gz; headers['Content-Encoding'] = 'gzip'; }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

// Fair use: a few scans per minute per visitor, and a cap on scans at once.
const visits = new Map();
let active = 0;
function tooMany(req, limit = 12) {
  // Behind a hosting proxy set TRUST_PROXY=1, so visitors are told apart.
  const fwd = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : '';
  const ip = fwd || req.socket.remoteAddress;
  const now = Date.now();
  const recent = (visits.get(ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= limit) return true;
  recent.push(now); visits.set(ip, recent);
  return false;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of visits) if (!l.some((t) => now - t < 60000)) visits.delete(ip); }, 60000).unref();

function readJson(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { s += c; if (s.length > 10000) { reject(new ScanError('too_big', 'The request is too large.')); req.destroy(); } });
    req.on('end', () => { try { const o = JSON.parse(s); if (!o || typeof o !== 'object') throw 0; resolve(o); } catch { reject(new ScanError('bad_request', 'The request could not be read.')); } });
    req.on('error', reject);
  });
}
const sendJson = (res, status, obj) => { res.writeHead(status, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', ...SECURITY }); res.end(JSON.stringify(obj)); };
const publicError = (e) => { const f = friendlyError(e); if (f !== e) console.error('[error]', e && (e.code || e.message)); return { error: { code: f.code, message: f.message } }; };

async function api(req, res, route) {
  if (route === '/api/health') return sendJson(res, 200, { ok: true });
  if (req.method !== 'POST') return sendJson(res, 405, { error: { code: 'method', message: 'Use POST.' } });
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: { code: 'type', message: 'Send JSON.' } });
  if (tooMany(req)) return sendJson(res, 429, { error: { code: 'rate', message: 'That is a lot of requests. Wait a minute, then try again.' } });
  let body;
  try { body = await readJson(req); } catch (e) { return sendJson(res, 400, publicError(e)); }

  if (route === '/api/scan') {
    if (active >= 10) return sendJson(res, 503, { error: { code: 'busy', message: 'Many sites are being scanned right now. Try again in a minute.' } });
    active++;
    // One JSON object per line, so the page can show real progress.
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', ...SECURITY });
    const line = (o) => { if (!res.destroyed) res.write(JSON.stringify(o) + '\n'); };
    try { line({ report: await scan(body.url, line) }); } catch (e) { line(publicError(e)); } finally { active--; res.end(); }
    return;
  }
  const m = /^\/api\/plugin\/(status|optimize|restore)$/.exec(route);
  if (m) {
    try { return sendJson(res, 200, await callPlugin(m[1], body)); } catch (e) { return sendJson(res, 400, publicError(e)); }
  }
  sendJson(res, 404, { error: { code: 'not_found', message: 'Not found.' } });
}

const server = http.createServer((req, res) => {
  const route = req.url.split('?')[0];
  if (route.startsWith('/api/')) {
    api(req, res, route).catch((e) => { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: { code: 'server', message: 'Something went wrong on our side. Try again.' } }); else res.end(); });
  } else if (req.method === 'GET' || req.method === 'HEAD') serveFile(req, res, route);
  else { res.writeHead(405); res.end(); }
});
if (require.main === module) server.listen(PORT, () => console.log(`WP AI Optimizer is running: http://localhost:${PORT}`));
module.exports = server;
