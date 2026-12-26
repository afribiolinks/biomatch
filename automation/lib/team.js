import { appendFileSync } from 'node:fs';
import { config } from './config.js';
import { db } from './db.js';
import { teamAlertEmail } from './emails.js';
import { maskEmails } from './privacy.js';

export async function teamRecipients(dbImpl = db, cfg = config) {
  const members = cfg.dryRun ? [] : await dbImpl.select('team_members', 'select=email');
  return [...new Set([...cfg.teamAlertEmails, ...members.map((m) => m.email)].map((e) => e.toLowerCase()))];
}

export async function alertTeam(mailer, { heading, intro, items }, { dbImpl = db, cfg = config } = {}) {
  if (!items.length) return 0;
  const msg = teamAlertEmail({ heading, intro, items, cfg });
  let sent = 0;
  for (const to of await teamRecipients(dbImpl, cfg)) {
    try { await mailer.send({ to, ...msg, kind: 'team' }); sent++; }
    catch (e) { console.error(maskEmails(`Team alert to ${to} failed: ${e.message}`)); }
  }
  return sent;
}

// Writes a Markdown summary to the GitHub Actions run page.
export function summary(md) {
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
}
