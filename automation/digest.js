// Tuesday & Friday 08:00 WAT digest.
//   node digest.js            -> scheduled run for the current Tue/Fri slot
//   node digest.js --catch-up -> continue a run that hit the daily email allowance
// Each subscriber gets only NEW verified items (published since their last digest)
// matching discipline AND career stage AND opportunity type. No matches = no email.
import { config, requireSettings, skipUnlessConfigured } from './lib/config.js';
import { db } from './lib/db.js';
import { digestEmail } from './lib/emails.js';
import { currentSlot, selectForSubscriber } from './lib/matching.js';
import { BudgetExhausted, createMailer } from './lib/mailer.js';
import { alertTeam, summary } from './lib/team.js';

const catchUp = process.argv.includes('--catch-up');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runDigest({ dbImpl = db, mailer, cfg = config, now = new Date(), catchUpMode = false, log = console.log } = {}) {
  // 1. Which run are we doing?
  let run;
  if (catchUpMode) {
    [run] = await dbImpl.select('digest_runs', 'status=eq.partial&order=slot.desc&limit=1');
    if (!run) { log('Nothing to catch up.'); return { sent: 0, status: 'none' }; }
  } else {
    const slot = currentSlot(now);
    const wait = slot.getTime() - now.getTime();
    if (wait > 0) { log(`Waiting ${Math.round(wait / 1000)}s until 08:00 WAT…`); await sleep(wait); }
    const existing = await dbImpl.select('digest_runs', `slot=eq.${slot.toISOString()}`);
    if (existing[0]?.status === 'complete') { log('This slot was already sent.'); return { sent: 0, status: 'complete' }; }
    run = existing[0] || (cfg.dryRun ? { id: 'dry-run', slot: slot.toISOString(), started_at: new Date().toISOString(), sent: 0, no_matches: 0 }
      : (await dbImpl.insert('digest_runs', [{ slot: slot.toISOString() }]))[0]);
  }
  // Items published after this moment wait for the next digest, so nothing slips through.
  const cutoff = run.started_at;
  const today = new Date(cutoff).toISOString().slice(0, 10);

  // 2. Live items and subscribers still due for this run.
  const opps = await dbImpl.select('public_opportunities', 'select=*');
  const subs = await dbImpl.select('subscribers',
    `select=*&status=eq.active&or=(last_digest_sent_at.is.null,last_digest_sent_at.lt.%22${encodeURIComponent(cutoff)}%22)&order=last_digest_sent_at.asc.nullsfirst,created_at.asc`);

  let sent = run.sent || 0;
  let noMatches = run.no_matches || 0;
  let status = 'complete';
  const failures = [];

  for (const sub of subs) {
    const items = selectForSubscriber(sub, opps, { cutoff, today, max: cfg.maxItemsPerDigest });

    if (items.length) {
      const msg = digestEmail({ subscriber: sub, items, today, cfg });
      try {
        await mailer.send({ to: sub.email, subject: msg.subject, html: msg.html, text: msg.text,
          kind: 'digest', subscriberId: sub.id, unsubscribeUrl: msg.unsubscribeUrl });
      } catch (e) {
        if (e instanceof BudgetExhausted) { status = 'partial'; log(`Daily email allowance reached after ${sent} digests.`); break; }
        failures.push({ subscriber: sub.id, error: e.message });
        continue; // do not advance their pointer; they get it next time
      }
      sent++;
      if (!cfg.dryRun) {
        await dbImpl.insert('digest_log', [{ run_id: run.id, subscriber_id: sub.id, opportunity_ids: items.map((o) => o.id) }]);
      }
    } else {
      noMatches++;
    }
    if (!cfg.dryRun) {
      await dbImpl.update('subscribers', `id=eq.${sub.id}`, { last_digest_sent_at: cutoff });
    }
  }

  if (!cfg.dryRun) {
    await dbImpl.update('digest_runs', `id=eq.${run.id}`, {
      status, sent, no_matches: noMatches, finished_at: status === 'complete' ? new Date().toISOString() : null,
    });
  }
  return { sent, noMatches, status, failures, due: subs.length, slot: run.slot };
}

async function main() {
  skipUnlessConfigured('Digest', 'supabaseUrl', 'supabaseServiceKey', 'tokenSecret', 'functionsUrl',
    ...(config.dryRun ? [] : ['brevoApiKey']));
  if (config.tokenSecret.length < 32) throw new Error('BIOMATCH_TOKEN_SECRET must be at least 32 characters');
  requireSettings('supabaseUrl', 'supabaseServiceKey', 'tokenSecret', 'functionsUrl',
    ...(config.dryRun ? [] : ['brevoApiKey']));
  const mailer = createMailer();
  const r = await runDigest({ mailer, catchUpMode: catchUp });

  // Gentle nudge if drafts are waiting — approvals before Tue/Fri 08:00 WAT reach students sooner.
  if (!catchUp && !config.dryRun) {
    const waiting = await db.select('opportunities',
      'select=id,title,provider,url,deadline,link_check,source_domain&status=in.(draft,needs_review,verified)&order=deadline.asc.nullslast&limit=25');
    if (waiting.length) {
      await alertTeam(mailer, {
        heading: `BioMatch: ${waiting.length} item${waiting.length === 1 ? '' : 's'} still waiting for review`,
        intro: 'Today\'s digest has gone out. These drafts were not included because they are not yet verified and published.',
        items: waiting,
      }).catch((e) => console.error(e.message));
    }
  }

  summary(`## BioMatch digest${catchUp ? ' (catch-up)' : ''} — slot ${r.slot || 'n/a'}
Status **${r.status}** · emails sent ${r.sent ?? 0} · subscribers with nothing new ${r.noMatches ?? 0} · failures ${r.failures?.length ?? 0}
${r.status === 'partial' ? '\n⚠️ Daily email allowance reached — the catch-up run will continue tomorrow at 07:45 WAT.' : ''}`);
  if (r.failures?.length) console.error(maskEmails(JSON.stringify(r.failures, null, 2)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
