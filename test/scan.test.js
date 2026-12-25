'use strict';
process.env.ALLOW_PRIVATE_HOSTS = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { spawnSync } = require('child_process');
const { scan } = require('../lib/scan');
const { parseTags } = require('../lib/parse-html');

const page = `<!doctype html><html><head><title>Sample Store</title><meta name="viewport" content="width=device-width"><meta name="generator" content="WordPress 6.8">
<link rel="stylesheet" href="/wp-content/themes/shop/style.css"><link rel="stylesheet" href="/wp-content/plugins/slider/slider.css">
<script src="/wp-includes/js/jquery.js"></script><script src="/wp-content/plugins/slider/slider.js"></script><script src="/wp-content/plugins/chat/chat.js"></script></head>
<body><h1>Sample Store</h1>${['summer-banner', 'blue-bag', 'leather-shoes', 'silver-watch', 'cotton-shirt', 'sunglasses', 'travel-mug'].map((n, i) => `\n\n        <img src="/img/${n}.jpg"${i % 2 ? ' alt="" width="800" height="600"' : ''}>`).join('')}
<!-- <img src="/hidden.jpg"> --></body></html>`;
const sizes = { 'style.css': 64e3, 'slider.css': 22e3, 'jquery.js': 88e3, 'slider.js': 146e3, 'chat.js': 210e3, 'summer-banner.jpg': 1240e3, 'blue-bag.jpg': 420e3, 'leather-shoes.jpg': 385e3, 'silver-watch.jpg': 190e3, 'cotton-shirt.jpg': 312e3, 'sunglasses.jpg': 150e3, 'travel-mug.jpg': 120e3 };
let server; let base;
before(() => new Promise((ok) => {
  server = http.createServer((q, s) => {
    const n = q.url.split('/').pop();
    if (q.url === '/') return setTimeout(() => { s.setHeader('Content-Type', 'text/html'); s.end(page); }, 850);
    if (q.url === '/loop') { s.writeHead(302, { Location: '/loop' }); return s.end(); }
    if (q.url === '/gone') { s.writeHead(404); return s.end(); }
    if (!sizes[n]) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Length': sizes[n], 'Content-Type': n.endsWith('jpg') ? 'image/jpeg' : 'text/plain' });
    s.end(q.method === 'HEAD' ? undefined : Buffer.alloc(sizes[n]));
  }).listen(0, () => { base = `http://localhost:${server.address().port}`; ok(); });
}));
after(() => server.close());

test('scans a page, scores it and lists fixes', async () => {
  const r = await scan(base);
  if (process.env.WRITE_SAMPLE) require('fs').writeFileSync(require('path').join(__dirname, '../public/sample-report.json'), JSON.stringify({ ...r, url: 'https://sample-store.example/', host: 'sample-store.example' }));
  assert.ok(r.score > 0 && r.score < 60);
  assert.equal(r.wp.version, '6.8');
  assert.equal(r.metrics.found, 12); // the image inside the comment is not counted
  assert.equal(r.heaviest[0].name, 'summer-banner.jpg');
  assert.ok(r.todo.some((t) => t.id === 'blocking' && t.fix === 'defer'));
});
test('explains errors', async () => {
  await assert.rejects(scan(base + '/loop'), /redirecting/);
  await assert.rejects(scan(base + '/gone'), /404/);
  await assert.rejects(scan(''), /Enter a website/);
  await assert.rejects(scan('ftp://x.com'), /http/);
});
test('reads untidy html without getting stuck', () => {
  assert.equal(parseTags('<img src="a>b" / alt=x><p <b>')[0].attrs.src, 'a>b');
  const t0 = Date.now(); parseTags('<img '.repeat(500000)); parseTags('<img a="'.repeat(200000)); parseTags('<script>'.repeat(200000));
  assert.ok(Date.now() - t0 < 3000);
});
test('refuses private addresses on a live site', () => {
  const code = `const {normalizeUrl,request}=require('./lib/safe-fetch');(async()=>{for(const u of ['127.0.0.1','http://2130706433/','10.0.0.5','[::1]','[::ffff:127.0.0.1]','169.254.169.254']){try{await request(normalizeUrl(u),{timeout:3000});console.log('OPEN '+u)}catch(e){if(e.code!=='private'&&e.code!=='bad_url')console.log(u,e.code)}}})()`;
  const out = spawnSync(process.execPath, ['-e', code], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, ALLOW_PRIVATE_HOSTS: '' } });
  assert.equal(out.stdout.toString() + out.stderr.toString(), '');
});
