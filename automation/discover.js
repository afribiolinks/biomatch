// Weekly discovery: Gemini search -> drafts in the review queue -> link diagnostics -> email the team.
// Nothing found here is visible to students until a team member verifies and publishes it.
import { readFileSync } from 'node:fs';
import { config, requireSettings, skipUnlessConfigured } from './lib/config.js';
import { db } from './lib/db.js';
import { buildQueries, discover, normalizeCandidate, GeminiQuotaError } from './lib/gemini.js';
import { checkUrl } from './lib/linkcheck.js';
import { createMailer } from './lib/mailer.js';
import { alertTeam, summary } from './lib/team.js';

const sources = JSON.parse(readFileSync(new URL('./config/sources.json', import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  skipUnlessConfigured('Weekly discovery', 'geminiApiKey', ...(config.dryRun ? [] : ['supabaseUrl', 'supabaseServiceKey']));
  requireSettings('geminiApiKey');
  const today = new Date().toISOString().slice(0, 10);
  const queries = buildQueries(sources, { max: config.maxQueries });

  let run = null;
  if (!config.dryRun) {
    const expired = await db.rpc('expire_past_deadlines');
    console.log(`Expired ${expired} past-deadline item(s).`);
    [run] = await db.insert('crawl_runs', [{ queries: queries.length }]);
  }

  const errors = [];
  const byKey = new Map();
  let found = 0;
  for (const q of queries) {
    try {
      const raw = await discover(q, { today, disciplines: sources.disciplines });
      found += raw.length;
      for (const c of raw) {
        const n = normalizeCandidate(c, { today, sources });
        if (!n.ok) { console.log(`  skip "${c.title}": ${n.reasons.join(', ')}`); continue; }
        const key = n.draft.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
        if (!byKey.has(key)) byKey.set(key, n.draft);
      }
      console.log(`✓ ${q.label}: ${raw.length} found`);
    } catch (e) {
      errors.push({ query: q.label, error: e.message });
      console.error(`✗ ${q.label}: ${e.message}`);
      // Stop early if Google refuses the key, or the first three searches all fail:
      // repeating the same refusal for every query only burns the 45-minute job limit.
      const allFailed = errors.length >= 3 && found === 0 && errors.length === queries.indexOf(q) + 1;
      if (e instanceof GeminiQuotaError || allFailed) {
        console.log(`::error title=Gemini refused the request::${e.message}`);
        console.log('::notice title=What to check::In Google AI Studio (aistudio.google.com) open your API key\'s project and look at Rate limits / Usage. If the free allowance for this model is 0, either set the GitHub variable GEMINI_MODEL to another model (e.g. gemini-2.5-flash) or enable billing on that project.');
        break;
      }
    }
    await sleep(4000); // stay well inside free-tier rate limits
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
      intro: 'The weekly search found the opportunities below. Please Open & Inspect each link, verify, then publish or reject. Items published by Tuesday or Friday 08:00 WAT go into that morning\'s digest.',
      items: newItems,
    });
  } else {
    console.log(JSON.stringify(newItems, null, 2));
  }

  summary(`## BioMatch weekly discovery — ${today}
| Queries | Found | New drafts | Re-opened | Already known | Errors |
|---|---|---|---|---|---|
| ${queries.length} | ${found} | ${counts.inserted} | ${counts.reopened} | ${counts.skipped} | ${errors.length} |
${config.dryRun ? '\n_Dry run: nothing was written or emailed._' : ''}`);

  // Fail the run (red in GitHub) when Gemini refused us or every search failed.
  if (found === 0 && errors.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
