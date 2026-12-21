// Automated link diagnostics shown to reviewers (and used to auto-pull broken live links).
// These checks ASSIST the human reviewer; they never publish anything on their own.

const UA = 'BioMatchLinkCheck/1.0 (+https://afribiolinks.com/biomatch; contact@afribiolinks.com)';
const MAX_HOPS = 8;
const MAX_BODY = 400_000;

export const hostOf = (u) => {
  try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
};

// true if host equals or is a subdomain of any trusted domain
export function isTrustedHost(host, trustedDomains = []) {
  if (!host) return false;
  return trustedDomains.some((d) => host === d || host.endsWith(`.${d}`));
}

const CLOSED_PATTERNS = [
  /applications? (are|is) (now )?closed/i,
  /call (is|has) (now )?closed/i,
  /no longer accepting applications/i,
  /deadline has passed/i,
];

export function pageHints(html, { title, deadline } = {}) {
  const pageTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  const words = (title || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  const lower = text.toLowerCase();
  const titleWordsFound = words.length ? words.filter((w) => lower.includes(w)).length / words.length : null;
  const year = deadline ? String(deadline).slice(0, 4) : null;
  return {
    page_title: pageTitle.slice(0, 200),
    title_match: titleWordsFound === null ? null : Math.round(titleWordsFound * 100) / 100,
    deadline_year_found: year ? lower.includes(year) : null,
    mentions_closed: CLOSED_PATTERNS.some((re) => re.test(text)),
  };
}

const HARD_CODES = new Set([404, 410]);
const HARD_ERRORS = /ENOTFOUND|EAI_AGAIN_PERMANENT|CERT|certificate|SSL|ERR_TLS/i;

export async function checkUrl(url, { trustedDomains = [], title, deadline, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const result = {
    ok: false, url, final_url: url, status: null, redirects: [],
    https: url.startsWith('https://'), trusted_domain: isTrustedHost(hostOf(url), trustedDomains),
    domain_changed: false, error: null, failure: null, checked_at: new Date().toISOString(),
  };

  let current = url;
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res;
      try {
        res = await fetchImpl(current, {
          redirect: 'manual', signal: ctrl.signal,
          headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
        });
      } finally { clearTimeout(timer); }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = new URL(res.headers.get('location'), current).toString();
        result.redirects.push({ status: res.status, to: next });
        current = next;
        continue;
      }

      result.status = res.status;
      result.final_url = current;
      result.ok = res.status >= 200 && res.status < 300;
      if (result.ok && (res.headers.get('content-type') || '').includes('html')) {
        const html = (await res.text()).slice(0, MAX_BODY);
        Object.assign(result, pageHints(html, { title, deadline }));
      }
      break;
    }
    if (result.status === null) { result.error = 'Too many redirects'; }
  } catch (err) {
    const msg = String(err?.cause?.code || err?.cause?.message || err?.message || err);
    result.error = err?.name === 'AbortError' ? 'Timed out' : msg;
  }

  const startHost = hostOf(url);
  const endHost = hostOf(result.final_url);
  result.domain_changed = Boolean(startHost && endHost && startHost !== endHost);
  if (result.domain_changed) result.final_trusted_domain = isTrustedHost(endHost, trustedDomains);
  if (result.final_url.startsWith('http://')) result.https = false;

  if (!result.ok) {
    result.failure = HARD_CODES.has(result.status) || HARD_ERRORS.test(result.error || '') ? 'hard' : 'soft';
  }
  return result;
}

// Decide whether a LIVE item should be pulled from students.
// Hard failures (404/410, DNS, TLS) -> immediately. Soft failures (403, 429, 5xx,
// timeouts — often bot-blocking or a brief outage) -> only after two checks in a row.
export function decideTakeDown(previous, current) {
  if (current.ok) { current.consecutive_soft_failures = 0; return false; }
  if (current.failure === 'hard') return true;
  const prevCount = previous && !previous.ok ? Number(previous.consecutive_soft_failures || 1) : 0;
  current.consecutive_soft_failures = prevCount + 1;
  return current.consecutive_soft_failures >= 2;
}
