// Daily: re-check every live and pending link. Broken live links are pulled from students
// automatically and the team is told. Also expires past-deadline items.
import { readFileSync } from 'node:fs';
import { config, requireSettings, skipUnlessConfigured } from './lib/config.js';
import { db } from './lib/db.js';
import { checkUrl, decideTakeDown } from './lib/linkcheck.js';
import { createMailer } from './lib/mailer.js';
import { alertTeam, summary } from './lib/team.js';

const sources = JSON.parse(readFileSync(new URL('./config/sources.json', import.meta.url)));

async function main() {
  skipUnlessConfigured('Link check', 'supabaseUrl', 'supabaseServiceKey');
  requireSettings('supabaseUrl', 'supabaseServiceKey');
  const expired = config.dryRun ? 0 : await db.rpc('expire_past_deadlines');

  const items = await db.select('opportunities',
    'select=id,title,provider,url,deadline,status,link_check,source_domain&status=in.(published,draft,needs_review,verified)');

  const takenDown = [];
  let ok = 0;
  for (const o of items) {
    const result = await checkUrl(o.url, { trustedDomains: sources.trusted_domains, title: o.title, deadline: o.deadline });
    const takeDown = o.status === 'published' && decideTakeDown(o.link_check, result);
    if (result.ok) ok++;
    if (!config.dryRun) await db.rpc('record_link_check', { p_id: o.id, p_result: result, p_take_down: takeDown });
    if (takeDown) takenDown.push({ ...o, link_check: result });
  }

  if (takenDown.length && !config.dryRun && !config.brevoApiKey) {
    console.log(`::warning::${takenDown.length} live item(s) were taken down; add BREVO_API_KEY to email the team about it.`);
  } else if (takenDown.length && !config.dryRun) {
    await alertTeam(createMailer(), {
      heading: `BioMatch: ${takenDown.length} live opportunit${takenDown.length === 1 ? 'y was' : 'ies were'} taken down`,
      intro: 'These links stopped working, so they were removed from the public feed and digests. Re-inspect each one: fix the URL and re-verify, or reject it.',
      items: takenDown,
    });
  }

  summary(`## BioMatch link check — ${new Date().toISOString().slice(0, 10)}
Checked ${items.length} · OK ${ok} · taken down ${takenDown.length} · expired ${expired}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
