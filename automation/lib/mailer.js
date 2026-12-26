// Brevo transactional email with a daily budget guard and logging.
import { config } from './config.js';
import { db } from './db.js';
import { maskEmails } from './privacy.js';

export class BudgetExhausted extends Error {}

export function createMailer({ fetchImpl = fetch, dbImpl = db, cfg = config } = {}) {
  let remaining = null;

  async function remainingToday() {
    if (remaining === null) {
      const sent = cfg.dryRun ? 0 : await dbImpl.rpc('emails_sent_today');
      remaining = Math.max(0, cfg.dailyEmailBudget - Number(sent || 0));
    }
    return remaining;
  }

  async function send({ to, subject, html, text, kind, subscriberId = null, unsubscribeUrl }) {
    if ((await remainingToday()) <= 0) throw new BudgetExhausted('Daily email budget used up');

    if (cfg.dryRun) {
      console.log(`[dry-run] ${kind} -> ${maskEmails(to)}: ${subject}`);
      remaining -= 1;
      return { ok: true, id: 'dry-run' };
    }

    const headers = {};
    if (unsubscribeUrl) {
      // One-click unsubscribe (RFC 8058) — Gmail and Yahoo expect this for bulk mail.
      headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }

    const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': cfg.brevoApiKey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: cfg.senderEmail, name: cfg.senderName },
        to: [{ email: to }],
        subject, htmlContent: html, textContent: text,
        headers: Object.keys(headers).length ? headers : undefined,
      }),
    });
    const body = await res.json().catch(() => ({}));
    const ok = res.ok;
    remaining -= 1;
    await dbImpl.insert('email_log', [{ kind, subscriber_id: subscriberId, ok, provider_id: body.messageId ?? null }]);
    if (res.status === 429) throw new BudgetExhausted(`Brevo rate/limit reached: ${JSON.stringify(body)}`);
    if (!ok) throw new Error(`Brevo send failed (${res.status}): ${JSON.stringify(body)}`);
    return { ok, id: body.messageId };
  }

  return { send, remainingToday };
}
