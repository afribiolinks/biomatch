// Weekly discovery: Gemini search -> drafts in the review queue -> link diagnostics -> email the team.
// Nothing found here is visible to students until a team member verifies and publishes it.
import { readFileSync } from 'node:fs';
import { config, requireSettings, skipUnlessConfigured } from './lib/config.js';
import { db } from './lib/db.js';
import { buildQueries, discover, normalizeCandidate, GeminiQuotaError } from './lib/gemini.js';
import { discoverFromPages } from './lib/pagesDiscovery.js';
import { checkUrl } from './lib/linkcheck.js';
import { createMailer } from './lib/mailer.js';
import { alertTeam, summary } from './lib/team.js';

const sources = JSON.parse(readFileSync(new URL('./config/sources.json', import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  skipUnlessConfigured('Weekly discovery', 'geminiApiKey', ...(config.dryRun ? [] : ['supabaseUrl', 'supabaseServiceKey']));
  requireSettings('geminiApiKey');
  const today = new Date().toISOString().slice(0, 10);
  const pagesMode = config.discoveryMode !== 'search';
  const queries = pagesMode ? [] : buildQueries(sources, { max: config.maxQueries });
  const units = pagesMode ? sources.sources.reduce((n, s) => n + (s.pages || []).length, 0) : queries.length;
  console.log(`Mode: ${pagesMode ? 'reading official pages' : 'Google Search grounding'} · model ${config.geminiModel}`);

  let run = null;
  if (!config.dryRun) {
    const expired = await db.rpc('expire_past_deadlines');
    console.log(`Expired ${expired} past-deadline item(s).`);
    [run] = await db.insert('crawl_runs', [{ queries: units }]);
  }

  const errors = [];
  const byKey = new Map();
  let found = 0;
  let unitsDone = 0;
  let quotaError = null;
  const addCandidate = (c) => {
    const n = normalizeCandidate(c, { today, sources });
    if (!n.ok) { console.log(`  skip "${c.title}": ${n.reasons.join(', ')}`); return; }
    const key = n.draft.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
    if (!byKey.has(key)) byKey.set(key, n.draft);
  };

  if (pagesMode) {
    const r = await discoverFromPages({ sources, today, cfg: config });
    found = r.candidates.length;
    unitsDone = r.pagesRead;
    errors.push(...r.errors);
    r.notes.forEach((n) => console.log(`::notice::${n}`));
    r.candidates.forEach(addCandidate);
    quotaError = r.stopped;
    console.log(`Read ${r.pagesRead} page(s) with ${r.geminiCalls} Gemini request(s).`);
  } else {
    for (const q of queries) {
      unitsDone++;
      try {
        const raw = await discover(q, { today, disciplines: sources.disciplines });
        found += raw.length;
        raw.forEach(addCandidate);
        console.log(`✓ ${q.label}: ${raw.length} found`);
      } catch (e) {
        errors.push({ query: q.label, error: e.message });
        console.error(`✗ ${q.label}: ${e.message}`);
        const allFailed = errors.length >= 3 && found === 0 && errors.length === unitsDone;
        if (e instanceof GeminiQuotaError || allFailed) { quotaError = e; break; }
      }
      await sleep(4000);
    }
  }

  if (quotaError) {
    console.log(`::error title=Gemini refused the request::${quotaError.message}`);
    console.log(`::notice title=What to check::Open aistudio.google.com/rate-limit with the account that owns the key and look at the limits for ${config.geminiModel}. ${pagesMode ? 'Page-reading mode does not use Google Search, so it should work on the free tier: if this model shows 0, set the GitHub variable GEMINI_MODEL to a model that has free requests.' : 'Search mode needs a billing-enabled project; remove the DISCOVERY_MODE variable to go back to free page-reading mode.'}`);
  }

  const counts = { inserted: 0, reopened: 0, skipped: 0 };
  const newItems = [];
  for (const draft of byKey.values()) {
    const lc = await checkUrl(draft.url, { trustedDomains: sources.trusted_domains, title: draft.title, deadline: draft.deadline });
    if (lc.failure === 'hard') { console.log(`  drop (dead link ${lc.status || lc.error}): ${draft.url}`); continue; }
    if (config.dryRun) { newItems.push({ ...draft, link_check: lc }); continue; }

    try {
      const r = await db.rpc('ingest_draft', { d: draft, p_run: run.id });
      counts[r.result]++;
      if (r.result !== 'skipped') {
        await db.rpc('record_link_check', { p_id: r.id, p_result: lc, p_take_down: false });
        newItems.push({ ...draft, link_check: lc });
      }
    } catch (e) {
      errors.push({ url: draft.url, error: e.message });
    }
  }

  if (!config.dryRun) {
    await db.update('crawl_runs', `id=eq.${run.id}`, {
      finished_at: new Date().toISOString(), found, ...counts, errors,
    });
    if (!config.brevoApiKey) {
      console.log(`::notice title=Team email skipped::${newItems.length} new draft(s) are in the Team Portal. Add BREVO_API_KEY to also email the team.`);
    } else await alertTeam(createMailer(), {
      heading: `BioMatch: ${newItems.length} new draft${newItems.length === 1 ? '' : 's'} ready for review`,
      intro: 'This week\'s check of the institutions\' own pages found the opportunities below. Please Open & Inspect each link, verify, then publish or reject. Items published by Tuesday or Friday 08:00 WAT go into that morning\'s digest.',
      items: newItems,
    });
  } else {
    console.log(JSON.stringify(newItems, null, 2));
  }

  summary(`## BioMatch weekly discovery — ${today}
| ${pagesMode ? 'Pages read' : 'Searches'} | Found | New drafts | Re-opened | Already known | Errors |
|---|---|---|---|---|---|
| ${unitsDone} | ${found} | ${counts.inserted} | ${counts.reopened} | ${counts.skipped} | ${errors.length} |
${config.dryRun ? '\n_Dry run: nothing was written or emailed._' : ''}`);

  // Fail the run (red in GitHub) when Gemini refused us or every page/search failed.
  if (quotaError || (found === 0 && unitsDone > 0 && errors.length >= unitsDone)) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
