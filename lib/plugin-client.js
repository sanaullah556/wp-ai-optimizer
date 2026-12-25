'use strict';
/* Talks to the WP AI Optimizer plugin on a visitor's own WordPress site. */
const { requestOnce, normalizeUrl, decode, ScanError, ALLOW_PRIVATE } = require('./safe-fetch');

const FEATURES = ['lazyload', 'cache', 'minify', 'heartbeat', 'cleanup', 'webp', 'browser_cache', 'defer'];
const ACTIONS = { status: 'GET', optimize: 'POST', restore: 'POST' };

async function callPlugin(action, { url, key, features }) {
  if (!Object.hasOwn(ACTIONS, action)) throw new ScanError('bad_action', 'Unknown action.');
  if (typeof key !== 'string' || !/^wpao_[A-Za-z0-9]{40}$/.test(key.trim())) {
    throw new ScanError('bad_key', 'That connection key is not complete. Copy it again from the plugin page in WordPress.');
  }
  const home = normalizeUrl(url);
  if (home.protocol !== 'https:' && !ALLOW_PRIVATE) throw new ScanError('insecure', 'Turn on HTTPS for your site first, so the connection key is sent safely.');
  home.search = '';
  if (!home.pathname.endsWith('/')) home.pathname += '/';
  home.searchParams.set('rest_route', `/wpao/v1/${action}`);

  const post = ACTIONS[action] === 'POST';
  const body = post ? JSON.stringify(action === 'optimize' ? { features: (Array.isArray(features) ? features : []).filter((f) => FEATURES.includes(f)) } : {}) : null;
  // Redirects are not followed, so the key only ever reaches the address typed.
  const r = await requestOnce(home, {
    method: ACTIONS[action], timeout: 20000, maxBytes: 200000, body, accept: 'application/json',
    headers: { 'X-WPAO-Key': key.trim(), ...(post ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) },
  });
  if (r.status >= 300 && r.status < 400) {
    let to = ''; try { to = new URL(r.headers.location, home).origin; } catch { /* ignore */ }
    throw new ScanError('redirect', `This address redirects${to ? ' to ' + to : ''}. Use the exact address shown on the plugin page.`);
  }
  let json = null;
  try { json = JSON.parse(decode(r.body, r.headers['content-encoding'], 1e6).toString('utf8')); } catch { /* handled below */ }
  if (r.status === 401 || r.status === 403) throw new ScanError('denied', 'The site did not accept this key. Create a new key on the plugin page and try again.');
  if (r.status === 404 || !json) throw new ScanError('no_plugin', 'The plugin was not found on this site. Install and activate it, then try again.');
  if (r.status >= 400) throw new ScanError('plugin', 'The plugin reported a problem. Check the plugin page in WordPress.');
  const bools = (o) => Object.fromEntries(FEATURES.map((f) => [f, Boolean(o && o[f])]));
  return { features: bools(json.features), notes: (Array.isArray(json.notes) ? json.notes : []).slice(0, 5).map((n) => String(n).slice(0, 300)), canUndo: Boolean(json.can_undo) };
}
module.exports = { callPlugin, FEATURES };
