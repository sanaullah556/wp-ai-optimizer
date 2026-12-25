'use strict';
/* A small, linear-time reader that lists the opening tags of an HTML page. */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template']);
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

function parseTags(html) {
  const tags = [];
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
  let inHead = true;
  while (i < n) {
    i = html.indexOf('<', i);
    if (i === -1) break;
    if (html.startsWith('<!--', i)) {
      const e = html.indexOf('-->', i + 4);
      if (e === -1) break;
      i = e + 3; continue;
    }
    if (html[i + 1] === '/') {
      if (lower.startsWith('</head', i)) inHead = false;
      i += 2; continue;
    }
    const c = lower.charCodeAt(i + 1);
    if (!(c >= 97 && c <= 122)) { i += 1; continue; }
    let j = i + 1;
    while (j < n && /[a-z0-9:-]/.test(lower[j])) j++;
    const name = lower.slice(i + 1, j);
    const attrs = Object.create(null);
    while (j < n && html[j] !== '>') {
      while (j < n && (isSpace(html[j]) || html[j] === '/')) j++;
      if (j >= n || html[j] === '>') break;
      const s = j;
      j++;
      while (j < n && !isSpace(html[j]) && html[j] !== '=' && html[j] !== '>' && html[j] !== '/') j++;
      const key = lower.slice(s, j);
      while (j < n && isSpace(html[j])) j++;
      let val = '';
      if (html[j] === '=') {
        j++;
        while (j < n && isSpace(html[j])) j++;
        const q = html[j];
        if (q === '"' || q === "'") {
          const e = html.indexOf(q, j + 1);
          if (e === -1) return tags;
          val = html.slice(j + 1, e); j = e + 1;
        } else {
          const vs = j;
          while (j < n && !isSpace(html[j]) && html[j] !== '>') j++;
          val = html.slice(vs, j);
        }
      }
      if (!(key in attrs)) attrs[key] = val.replace(/&amp;/g, '&').replace(/&#0?38;/g, '&');
    }
    j++;
    if (name === 'body') inHead = false;
    const tag = { name, attrs, inHead, text: '' };
    tags.push(tag);
    if (RAW.has(name)) {
      const e = lower.indexOf('</' + name, j);
      if (e === -1) break;
      tag.text = html.slice(j, e);
      j = e;
    }
    i = j;
  }
  return tags;
}
module.exports = { parseTags };
