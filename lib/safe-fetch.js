'use strict';
/*
 * Fetches public web pages safely. Visitors choose the address, so every
 * connection (redirects included) is checked: private networks are refused.
 */
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

// Only for testing on your own computer. Never switch this on for a live site.
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE_HOSTS === '1';
const UA = 'Mozilla/5.0 (compatible; WPAIOptimizer/1.0; website health scan)';

const blocked = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(ip, bits, 'ipv4');

const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new net.BlockList();
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) blockedV6.addSubnet(ip, bits, 'ipv6');

function isPublicIp(ip) {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return publicV6.check(ip, 'ipv6') && !blockedV6.check(ip, 'ipv6');
  return false;
}

class ScanError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err);
    const ok = ALLOW_PRIVATE ? list : list.filter((a) => isPublicIp(a.address));
    if (!ok.length) return callback(new ScanError('private', 'This address is not a public website.'));
    if (options.all) return callback(null, ok);
    callback(null, ok[0].address, ok[0].family);
  });
}

function checkUrl(u) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ScanError('bad_url', 'Only http and https addresses can be scanned.');
  if (u.username || u.password) throw new ScanError('bad_url', 'Remove the username and password from the address.');
  if (ALLOW_PRIVATE) return;
  if (u.port && u.port !== '80' && u.port !== '443') throw new ScanError('bad_url', 'Addresses with a custom port cannot be scanned.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicIp(host)) throw new ScanError('private', 'This address is not a public website.');
}

/** Turns what a person typed ("mysite.com") into a URL, or throws. */
function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new ScanError('bad_url', 'Enter a website address first.');
  if (s.length > 2000) throw new ScanError('bad_url', 'That address is too long.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new ScanError('bad_url', 'That does not look like a website address. Try something like mysite.com.'); }
  if (!ALLOW_PRIVATE && !u.hostname.includes('.') && !u.hostname.startsWith('[')) {
    throw new ScanError('bad_url', 'That does not look like a website address. Try something like mysite.com.');
  }
  u.hash = '';
  checkUrl(u);
  return u;
}

/** One request, no redirects. Resolves with status, headers, timing and (optionally) the body. */
function requestOnce(url, opts = {}) {
  const { method = 'GET', headers = {}, body = null, maxBytes = 3e6, timeout = 12000, readBody = true, accept = '*/*' } = opts;
  checkUrl(url);
  return new Promise((resolve, reject) => {
    const started = performance.now();
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method,
      lookup: guardedLookup,
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Encoding': 'br, gzip', ...headers },
    }, (res) => {
      const ttfb = performance.now() - started;
      const chunks = [];
      let size = 0;
      let truncated = false;
      const end = () => finish(resolve, {
        url, status: res.statusCode, headers: res.headers, ttfb, total: performance.now() - started,
        size, truncated, body: Buffer.concat(chunks),
      });
      res.on('data', (c) => {
        size += c.length;
        if (readBody) chunks.push(c);
        if (size > maxBytes) { truncated = true; end(); req.destroy(); }
      });
      res.on('end', end);
      res.on('error', (e) => finish(reject, e));
    });
    const timer = setTimeout(() => {
      finish(reject, new ScanError('timeout', 'The website took too long to answer.'));
      req.destroy();
    }, timeout);
    req.on('error', (e) => finish(reject, e));
    if (body) req.write(body);
    req.end();
  });
}

/** Like requestOnce, but follows up to five redirects, checking each one. */
async function request(url, opts) {
  let current = url;
  for (let hop = 0; hop <= 5; hop++) {
    const r = await requestOnce(current, opts);
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
      try { current = new URL(r.headers.location, current); } catch { throw new ScanError('redirect', 'The website sent a broken redirect.'); }
      continue;
    }
    r.redirects = hop;
    return r;
  }
  throw new ScanError('redirect', 'The website keeps redirecting and never shows a page.');
}

function decode(buf, encoding, max = 8e6) {
  const o = { maxOutputLength: max };
  const e = String(encoding || '').toLowerCase().trim();
  if (e === 'gzip' || e === 'x-gzip') return zlib.gunzipSync(buf, o);
  if (e === 'br') return zlib.brotliDecompressSync(buf, o);
  if (e === 'deflate') return zlib.inflateSync(buf, o);
  return buf;
}

function friendlyError(e) {
  if (e instanceof ScanError) return e;
  const c = e && e.code;
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return new ScanError('dns', 'No website was found at this address. Check the spelling.');
  if (c === 'ECONNREFUSED') return new ScanError('refused', 'The website refused the connection. It may be down.');
  if (c === 'ERR_BUFFER_TOO_LARGE') return new ScanError('too_big', 'This page is too large to scan.');
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/i.test(String(c))) return new ScanError('ssl', 'This website has a problem with its security certificate (SSL). Fix that first, then scan again.');
  return new ScanError('network', 'The website could not be reached. Try again in a minute.');
}

module.exports = { request, requestOnce, normalizeUrl, decode, friendlyError, ScanError, isPublicIp, ALLOW_PRIVATE };
