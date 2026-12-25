'use strict';
/* Turns scan measurements into the Site Health Score and the recommendations. */

const kb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(b ? 1 : 0, Math.round(b / 1024)) + ' KB');
const sec = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : Math.round(ms) + ' ms');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** 1 at "good" or better, 0 at "bad" or worse, a straight line between. */
const ramp = (v, good, bad) => Math.max(0, Math.min(1, (bad - v) / (bad - good)));

const CATEGORIES = [
  { id: 'speed', name: 'Speed' },
  { id: 'images', name: 'Images' },
  { id: 'code', name: 'Scripts and code' },
  { id: 'cache', name: 'Caching' },
  { id: 'basics', name: 'Basics and safety' },
];

function evaluate(d) {
  const p = d.page;
  const sum = (kind) => d.files.filter((f) => f.kind === kind).reduce((a, f) => a + (f.bytes || 0), 0);
  const weights = { html: d.htmlBytes, style: sum('style'), script: sum('script'), image: sum('image'), font: sum('font') };
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const requests = d.filesFound + 1;
  const checks = [];
  /** score null means the check does not apply to this page. */
  const add = (id, cat, weight, score, c) => { if (score !== null) checks.push({ id, cat, weight, score, ...c }); };

  // Speed
  add('ttfb', 'speed', 14, ramp(d.ttfb, 600, 1800), {
    good: 'The server answers quickly', bad: 'Make the server answer faster', value: `First answer after ${sec(d.ttfb)}`,
    why: 'Nothing can appear on screen until the server answers. Aim for under 600 ms.',
    how: ['Turn on page cache so WordPress does not rebuild the page for every visitor.', 'Remove plugins you no longer use.', 'If it is still slow, ask your host about a faster plan or a newer PHP version.'], fix: 'cache',
  });
  add('weight', 'speed', 12, ramp(total, 1.5 * 1048576, 5 * 1048576), {
    good: 'The page is light', bad: 'Make the page lighter', value: `${kb(total)}, with images further down`,
    why: 'Visitors on mobile data wait for every megabyte. Aim for under 1.5 MB.',
    how: ['Start with the heaviest files listed in this report.', 'Compress or resize large images.', 'Remove sliders, videos and widgets that visitors do not need.'],
  });
  add('requests', 'speed', 6, ramp(requests, 50, 120), {
    good: 'The page loads a sensible number of files', bad: 'Load fewer files', value: plural(requests, 'file'),
    why: 'Each file is one more trip to the server. Aim for 50 or fewer.',
    how: ['Remove plugins that add their own scripts and styles to every page.', 'Replace icon fonts and social widgets with simple images or links.'],
  });

  // Images
  const imgFiles = d.files.filter((f) => f.kind === 'image' && f.ok);
  const big = imgFiles.filter((f) => f.bytes > 200 * 1024);
  add('image-size', 'images', 10, imgFiles.length ? ramp(big.length, 0, 5) * (big.length ? 0.85 : 1) : null, {
    good: 'Images are a good size', bad: 'Compress your images', value: big.length ? `${plural(big.length, 'image')} over 200 KB` : 'No image over 200 KB',
    why: 'Images are usually the heaviest part of a page.',
    how: ['Resize images to the width they are shown at, usually 1600 px or less.', 'Save photos as WebP at about 80% quality.', 'Upload the smaller version in the Media Library and swap it in.'],
    fix: 'webp', fixNote: 'The plugin makes new uploads smaller. Images already on the site need to be uploaded again.', files: big.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((f) => ({ name: f.name, size: kb(f.bytes) })),
  });
  const later = p.images.slice(3);
  const notLazy = later.filter((i) => !i.lazy).length;
  add('lazy', 'images', 10, later.length ? 1 - notLazy / later.length : null, {
    good: 'Images further down load only when needed', bad: 'Use lazy load for images', value: notLazy ? `${plural(notLazy, 'image')} load too early` : 'Lazy load is on',
    why: 'Images below the first screen should wait until the visitor scrolls to them.',
    how: ['Add loading="lazy" to images below the first screen.', 'Leave the first image alone, so the top of the page still appears fast.'], fix: 'lazyload',
  });
  const photos = imgFiles.filter((f) => !/svg|icon|gif/.test(f.type));
  const old = photos.filter((f) => !/webp|avif/.test(f.type)).length;
  add('format', 'images', 5, photos.length ? 1 - old / photos.length : null, {
    good: 'Images use a modern format', bad: 'Switch to a modern image format', value: old ? `${plural(old, 'image')} in JPEG or PNG` : 'WebP or AVIF in use',
    why: 'WebP photos are usually noticeably smaller than JPEG at the same quality.',
    how: ['Convert JPEG and PNG photos to WebP before uploading.', 'Some hosts and CDNs can convert images for you. Check their settings.'],
    fix: 'webp', fixNote: 'This applies to new uploads.',
  });
  const unsized = p.images.filter((i) => !i.sized).length;
  add('dimensions', 'images', 4, p.images.length ? 1 - unsized / p.images.length : null, {
    good: 'Images have a set size', bad: 'Give every image a width and height', value: unsized ? `${plural(unsized, 'image')} without a size` : 'All images have a size',
    why: 'Without a size, text jumps around while images load.',
    how: ['Add width and height to each image tag.', 'In WordPress, insert images from the Media Library so this happens for you.'],
  });

  // Code
  add('blocking', 'code', 9, ramp(p.blocking.length, 0, 6), {
    good: 'Scripts do not hold up the page', bad: 'Stop scripts from holding up the page', value: p.blocking.length ? `${plural(p.blocking.length, 'script')} in the way` : 'No blocking scripts',
    why: 'The browser shows nothing until these scripts have finished loading.',
    how: ['Add "defer" to scripts that are not needed straight away.', 'Test menus, sliders and forms afterwards, because some scripts depend on order.'],
    fix: 'defer', fixNote: 'Test your site after turning this on. jQuery is left as it is, for safety.', files: p.blocking.slice(0, 6).map((name) => ({ name, size: '' })),
  });
  add('scripts', 'code', 6, ramp(p.scripts, 12, 40), {
    good: 'The page uses few scripts', bad: 'Reduce scripts', value: plural(p.scripts, 'script file'),
    why: 'Phones need time to run every script, even after it has downloaded.',
    how: ['Deactivate plugins you do not need, then scan again.', 'Remove old tracking codes, chat boxes and social widgets.'],
  });
  add('styles', 'code', 4, ramp(p.styles, 8, 30), {
    good: 'The page uses few style files', bad: 'Reduce style files', value: plural(p.styles, 'style file'),
    why: 'The browser waits for every style file before it shows the page.',
    how: ['Remove unused plugins and page builder add-ons.', 'Choose a lighter theme if most of these files come from the theme.'],
  });
  const waste = d.htmlChars ? d.htmlSavable / d.htmlChars : 0;
  add('minify', 'code', 4, ramp(waste, 0.05, 0.25), {
    good: 'The page code is compact', bad: 'Minify the page code', value: `${Math.round(waste * 100)}% spare space in the code`,
    why: 'Spaces and comments in the code are downloaded but never seen.', how: ['Turn on HTML minify in your optimization plugin.'], fix: 'minify',
  });

  // Cache
  add('gzip', 'cache', 9, d.htmlBytes < 1400 ? null : d.compressed ? 1 : 0, {
    good: 'Text is compressed before sending', bad: 'Turn on compression', value: d.compressed ? 'Compression is on' : 'Compression is off',
    why: 'Compression usually shrinks page code to about a quarter of its size.',
    how: ['Turn on Gzip or Brotli in your hosting panel.', 'Using Cloudflare also turns it on.'], fix: 'browser_cache', fixNote: 'Works on Apache and LiteSpeed hosting.',
  });
  add('page-cache', 'cache', 8, d.cacheHit ? 1 : d.ttfb < 200 ? 0.8 : 0, {
    good: 'Pages are served from cache', bad: 'Enable page cache', value: d.cacheHit ? 'Page cache found' : 'No page cache found',
    why: 'A cache keeps a ready copy of each page instead of building it again for every visitor.',
    how: ['Turn on page cache in one plugin only. Two cache plugins can clash.', 'Leave cart, checkout and account pages out of the cache.'], fix: 'cache',
  });
  const own = d.files.filter((f) => f.ok && f.host === d.host);
  const short = own.filter((f) => f.maxAge < 7 * 86400).length;
  add('browser-cache', 'cache', 8, own.length ? 1 - short / own.length : null, {
    good: 'Returning visitors reuse saved files', bad: 'Let browsers keep files longer', value: short ? `${plural(short, 'file')} kept for under a week` : 'Files are kept for a week or more',
    why: 'Returning visitors should not have to download the same logo and styles again.',
    how: ['Set browser cache to 30 days or more for images, styles, scripts and fonts.'], fix: 'browser_cache', fixNote: 'Works on Apache and LiteSpeed hosting.',
  });

  // Basics
  add('https', 'basics', 8, d.https ? 1 : 0, {
    good: 'The site uses a secure connection', bad: 'Switch to a secure connection', value: d.https ? 'HTTPS is on' : 'HTTPS is off',
    why: 'Without HTTPS, browsers mark the site as "Not secure".', how: ['Turn on the free SSL certificate in your hosting panel.', 'Change both addresses to https in WordPress under Settings, General.'],
  });
  add('mixed', 'basics', 3, d.https ? (p.insecure ? 0 : 1) : null, {
    good: 'Every file is loaded securely', bad: 'Load every file securely', value: p.insecure ? `${plural(p.insecure, 'file')} over http` : 'No insecure files',
    why: 'Browsers may block insecure files on a secure page.', how: ['Change http:// to https:// in old posts, widgets and theme settings.'],
  });
  add('viewport', 'basics', 5, p.viewport ? 1 : 0, {
    good: 'The page is set up for phones', bad: 'Set the page up for phones', value: p.viewport ? 'Mobile setting found' : 'Mobile setting missing',
    why: 'Without this setting, phones show a tiny desktop page.', how: ['Use a responsive theme, or add the viewport meta tag to the page head.'],
  });
  add('title', 'basics', 4, p.title ? (p.title.length <= 70 ? 1 : 0.6) : 0, {
    good: 'The page has a clear title', bad: p.title ? 'Shorten the page title' : 'Add a page title', value: p.title ? `${p.title.length} characters` : 'No title',
    why: 'The title is what people see in search results and browser tabs. Long titles get cut off.', how: ['Write a title of 30 to 60 characters that says what the page offers.'],
  });
  add('description', 'basics', 4, p.description ? 1 : 0, {
    good: 'The page has a search description', bad: 'Add a search description', value: p.description ? `${p.description.length} characters` : 'No description',
    why: 'Search engines often show this text under your title.', how: ['Write one or two sentences, up to about 155 characters, in your SEO plugin.'],
  });
  add('h1', 'basics', 2, p.h1 ? 1 : 0, {
    good: 'The page has a main heading', bad: 'Add a main heading', value: plural(p.h1, 'main heading'),
    why: 'A main heading (H1) tells visitors and search engines what the page is about.', how: ['Set the main title of the page to Heading 1 in the editor.'],
  });
  const noAlt = p.images.filter((i) => !i.alt).length;
  add('alt', 'basics', 3, p.images.length ? 1 - noAlt / p.images.length : null, {
    good: 'Images have alternative text', bad: 'Describe your images', value: noAlt ? `${plural(noAlt, 'image')} without alternative text` : 'All images covered',
    why: 'Screen readers and image search rely on this text.', how: ['Fill in "Alternative text" for each image in the Media Library.'],
  });
  add('wp-version', 'basics', 3, d.wp.detected ? (d.wp.version ? 0 : 1) : null, {
    good: 'The WordPress version is hidden', bad: 'Hide the WordPress version', value: d.wp.version ? `Version ${d.wp.version} is visible` : 'Version not shown',
    why: 'Hiding it is a small extra. Keeping WordPress up to date matters far more.', how: ['Update WordPress first.', 'Then remove the generator tag from the page head.'], fix: 'cleanup',
  });

  const weigh = (list) => {
    const w = list.reduce((a, c) => a + c.weight, 0);
    return w ? Math.round((100 * list.reduce((a, c) => a + c.weight * c.score, 0)) / w) : null;
  };
  const allWeight = checks.reduce((a, c) => a + c.weight, 0);
  const shape = (c) => {
    const lost = c.weight * (1 - c.score);
    const points = (100 * lost) / allWeight;
    return {
      id: c.id, category: c.cat, passed: c.score >= 0.9, title: c.score >= 0.9 ? c.good : c.bad, value: c.value, why: c.why, how: c.how,
      fix: d.wp.detected ? c.fix || null : null, fixNote: c.fixNote || '', files: c.files || [],
      points: Math.round(points * 10) / 10, impact: points >= 5 ? 'high' : points >= 2 ? 'medium' : 'low',
    };
  };
  const shaped = checks.map(shape).sort((a, b) => b.points - a.points);
  const measured = d.files.filter((f) => f.bytes !== null).length;
  return {
    url: d.url, host: d.host, scannedAt: new Date().toISOString(), score: weigh(checks),
    categories: CATEGORIES.map((c) => ({ ...c, score: weigh(checks.filter((k) => k.cat === c.id)) })).filter((c) => c.score !== null),
    metrics: {
      ttfb: d.ttfb, weight: total, requests,
      // Answer time plus download time at 9 Mbps, a typical 4G speed.
      load: Math.round(d.ttfb + (total * 8) / 9000),
      measured, found: d.filesFound,
    },
    weights,
    heaviest: d.files.filter((f) => f.bytes).sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((f) => ({ name: f.name, kind: f.kind, bytes: f.bytes })),
    todo: shaped.filter((c) => !c.passed), passed: shaped.filter((c) => c.passed),
    wp: d.wp,
  };
}
module.exports = { evaluate, ramp, CATEGORIES };
