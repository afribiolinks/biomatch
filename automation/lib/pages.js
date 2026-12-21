// Reads an institution's own web page and turns it into plain text that keeps every link,
// so Gemini can pick out open calls without searching the web (free-tier friendly).

const UA = 'BioMatchBot/1.0 (+https://afribiolinks.github.io/biomatch/; contact@afribiolinks.com)';
const MAX_HTML = 2_000_000;
const MAX_TEXT = 60_000;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

export const normalizeLink = (u) => {
  try {
    const x = new URL(u);
    x.hash = '';
    return x.toString().replace(/\/+$/, '').toLowerCase();
  } catch { return null; }
};

// HTML -> readable text. Links become "label [link: https://...]" and are also returned as a set.
export function htmlToText(html, baseUrl) {
  const links = new Set();
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head|iframe)\b[\s\S]*?<\/\1>/gi, ' ');

  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, inner) => {
    const href = (attrs.match(/\bhref\s*=\s*"([^"]*)"|\bhref\s*=\s*'([^']*)'/i) || []).slice(1).find(Boolean);
    const label = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) return ` ${label} `;
    let abs;
    try { abs = new URL(decode(href), baseUrl).toString(); } catch { return ` ${label} `; }
    if (!/^https?:/i.test(abs)) return ` ${label} `;
    const key = normalizeLink(abs);
    if (key) links.add(key);
    return ` ${label} [link: ${abs}] `;
  });

  s = s
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|li|ul|ol|tr|table|h[1-6]|header|footer|main|dd|dt|dl|time|span class="date[^"]*")\b[^>]*>/gi, '\n')
    .replace(/<\/?(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  s = decode(s)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text: s.slice(0, MAX_TEXT), links, truncated: s.length > MAX_TEXT };
}

export async function fetchPage(url, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      redirect: 'follow', signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en' },
    });
    const type = res.headers?.get?.('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (type && !/html|xml|text\/plain/i.test(type)) return { ok: false, status: res.status, error: `Not a web page (${type})` };
    const html = (await res.text()).slice(0, MAX_HTML);
    return { ok: true, status: res.status, finalUrl: res.url || url, html };
  } catch (e) {
    return { ok: false, status: null, error: e?.name === 'AbortError' ? 'Timed out' : String(e?.cause?.code || e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

// Same rule as public.normalize_url_key in the database: keep the query (it often
// identifies the course), drop the fragment and tracking parameters.
export function urlKey(u) {
  return String(u || '')
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/#.*$/, '')
    .replace(/([?&])(utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid)=[^&]*/gi, '$1')
    .replace(/\?&+/g, '?')
    .replace(/&{2,}/g, '&')
    .replace(/[?&]+$/, '')
    .replace(/\/+(\?|$)/, '$1')
    .toLowerCase();
}
