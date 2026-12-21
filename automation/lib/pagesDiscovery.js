// "Read the institutions' own pages" discovery (free-tier default).
// For each source page: fetch it, ask Gemini to list open calls, keep only links on the
// institution's own site (or written on the page), and open the call's own page when the
// listing has no deadline. Returns clean drafts; discover.js saves them for review.
import { fetchPage, htmlToText, normalizeLink } from './pages.js';
import { extractFromPage, GeminiQuotaError } from './gemini.js';
import { hostOf, isTrustedHost } from './linkcheck.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function discoverFromPages({
  sources, today, cfg, log = console.log,
  pageFetch = fetch, geminiFetch = fetch, wait = sleep,
}) {
  const results = [];          // raw candidates (already source-checked), with source attached
  const errors = [];
  const notes = [];
  let pagesRead = 0;
  let geminiCalls = 0;
  let detailBudget = cfg.maxDetailPages ?? 15;
  let stopped = null;

  const ask = async (args) => {
    if (geminiCalls > 0) await wait(cfg.geminiDelayMs ?? 6500); // stay inside free-tier per-minute limits
    geminiCalls++;
    return extractFromPage(args, { fetchImpl: geminiFetch, cfg });
  };

  const read = async (url) => {
    const page = await fetchPage(url, { fetchImpl: pageFetch });
    if (!page.ok) return { error: page.error };
    const { text, links } = htmlToText(page.html, page.finalUrl || url);
    if (text.length < 200) return { error: 'page had no readable text (it may need JavaScript)' };
    return { text, links, finalUrl: page.finalUrl || url };
  };

  outer:
  for (const source of sources.sources) {
    const domains = [source.domain, ...(source.also_domains || [])];
    for (const pageUrl of source.pages || []) {
      if (pagesRead >= (cfg.maxPages ?? 30)) { notes.push(`Stopped at the page limit (${cfg.maxPages}).`); break outer; }
      pagesRead++;
      const page = await read(pageUrl);
      if (page.error) {
        errors.push({ page: pageUrl, error: page.error });
        log(`✗ ${source.name}: ${pageUrl} — ${page.error}`);
        continue;
      }

      let items;
      try {
        items = await ask({ source, pageUrl: page.finalUrl, text: page.text, today, disciplines: sources.disciplines });
      } catch (e) {
        errors.push({ page: pageUrl, error: e.message });
        log(`✗ ${source.name}: ${pageUrl} — ${e.message}`);
        if (e instanceof GeminiQuotaError) { stopped = e; break outer; }
        continue;
      }

      let kept = 0;
      for (const item of items) {
        let url = String(item.url || '').trim() || page.finalUrl;
        try { url = new URL(url, page.finalUrl).toString(); } catch { url = ''; }
        const host = hostOf(url);
        const onOfficialSite = host && isTrustedHost(host, domains);
        const writtenOnPage = url && page.links.has(normalizeLink(url));
        if (!onOfficialSite && !writtenOnPage) {
          log(`  skip "${item.title}": link ${url || '(none)'} is not on ${source.domain} or on the page`);
          continue;
        }

        let merged = { ...item, url, provider: item.provider || source.name };
        // Listing pages often omit deadlines: open the call's own page (same site) to find it.
        if (!merged.deadline && onOfficialSite && normalizeLink(url) !== normalizeLink(page.finalUrl) && detailBudget > 0) {
          detailBudget--;
          const detail = await read(url);
          if (!detail.error) {
            try {
              const found = await ask({ source, pageUrl: detail.finalUrl, text: detail.text, today, disciplines: sources.disciplines });
              const best = found.find((f) => f.deadline) || found[0];
              if (best) {
                merged = {
                  ...best, ...Object.fromEntries(Object.entries(merged).filter(([, v]) => v && (!Array.isArray(v) || v.length))),
                  deadline: best.deadline || merged.deadline, url,
                };
              }
            } catch (e) {
              if (e instanceof GeminiQuotaError) { stopped = e; break outer; }
            }
          }
        }
        results.push({ ...merged, _source: source.name });
        kept++;
      }
      log(`✓ ${source.name}: ${pageUrl} — ${items.length} listed, ${kept} kept`);
    }
  }

  return { candidates: results, errors, notes, pagesRead, geminiCalls, stopped };
}
