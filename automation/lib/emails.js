// Email templates. Plain, image-free HTML for low-bandwidth inboxes.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { daysLeft } from './matching.js';

export const SOCIAL = JSON.parse(readFileSync(new URL('../config/social.json', import.meta.url))).links;
const socialHtml = () => `Follow Afribiolink Scientific: ${SOCIAL.map((l) => `<a href="${esc(l.url)}" style="color:#0F5C6E">${esc(l.name)}</a>`).join(' | ')}`;
const socialText = () => ['Follow Afribiolink Scientific:', ...SOCIAL.map((l) => `${l.name}: ${l.url}`)].join('\n');

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const safeUrl = (u) => {
  try { const x = new URL(u); return ['https:', 'http:'].includes(x.protocol) ? x.toString() : '#'; }
  catch { return '#'; }
};

// Same algorithm as supabase/functions/_shared/tokens.ts
export const unsubscribeToken = (subscriberId, secret) =>
  createHmac('sha256', secret).update(`unsubscribe:${subscriberId}`).digest('base64url');

export function unsubscribeUrl(cfg, subscriberId) {
  const t = unsubscribeToken(subscriberId, cfg.tokenSecret);
  return `${cfg.functionsUrl}/unsubscribe?id=${encodeURIComponent(subscriberId)}&t=${t}`;
}

const fmtDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

const shell = (inner, footer) => `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1d2a24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px">
<tr><td style="padding:20px 24px;border-bottom:3px solid #4CB81B">
<div style="font-size:20px;font-weight:bold;color:#0A2563">BioMatch</div>
<div style="font-size:12px;color:#5b6b63">Afribiolink Academy · Afribiolink Scientific Limited</div></td></tr>
${inner}
<tr><td style="padding:16px 24px;font-size:12px;color:#5b6b63;border-top:1px solid #e3e8e5">${footer}</td></tr>
</table></td></tr></table></body></html>`;

export function digestEmail({ subscriber, items, today, cfg }) {
  const name = subscriber.full_name ? esc(subscriber.full_name.split(' ')[0]) : 'there';
  const institution = subscriber.subscriber_type === 'institution' ? subscriber.institution_name : null;
  const unsub = unsubscribeUrl(cfg, subscriber.id);
  const manage = `${cfg.siteUrl}#manage`;

  const cards = items.map((o) => {
    const left = daysLeft(o.deadline, today);
    const urgent = left <= 7;
    const row = (label, value) => (value ? `<tr><td style="padding:2px 12px 2px 0;color:#5A6577;font-size:13px;vertical-align:top;white-space:nowrap">${label}</td><td style="padding:2px 0;font-size:14px;color:#1B2433">${esc(value)}</td></tr>` : '');
    return `<tr><td style="padding:18px 24px;border-bottom:1px solid #D9DFE7">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:18px;font-weight:bold;line-height:1.3;color:#0A2563">${esc(o.title)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:8px">
${row('Institution', o.provider)}${row('Location', o.location)}${row('Type', o.opportunity_type)}${row('Eligibility', o.eligibility)}${row('Funding', o.funding_note)}
<tr><td style="padding:2px 12px 2px 0;color:#5A6577;font-size:13px">Deadline</td><td style="padding:2px 0;font-size:14px;color:${urgent ? '#A15C07' : '#1B2433'}"><b>${fmtDate(o.deadline)}</b> (${left} day${left === 1 ? '' : 's'} left)</td></tr>
</table>
<a href="${esc(safeUrl(o.url))}" style="display:inline-block;margin-top:10px;padding:8px 14px;background:#0A2563;color:#fff;text-decoration:none;border-radius:4px;font-size:14px">Open official page</a>
</td></tr>`;
  }).join('');

  const subject = items.length === 1
    ? `BioMatch: ${items[0].title.slice(0, 70)}${items[0].provider ? ` (${items[0].provider.slice(0, 40)})` : ''}`
    : `BioMatch: ${items.length} new opportunities, ${[...new Set(items.map((o) => o.provider).filter(Boolean))].slice(0, 2).join(', ')}${items.length > 2 ? ' and more' : ''}`;

  const html = shell(
    `<tr><td style="padding:20px 24px 8px;font-size:15px">Hello ${name},<br><br>
${items.length === 1 ? 'This new listing matches' : `These ${items.length} new listings match`} ${institution ? `the preferences set for ${esc(institution)}` : 'your preferences'}: ${esc(subscriber.discipline)}; ${esc((subscriber.career_stages || []).join(', '))}.
Each link and deadline was checked by the Afribiolink Scientific team.${institution ? ' Please share them with your students and staff.' : ''}</td></tr>${cards}`,
    `You receive this because you subscribed ${institution ? `${esc(institution)} ` : ''}to BioMatch (consent ${esc(subscriber.consent_version)}).<br>
<a href="${esc(manage)}" style="color:#0A2563">Update preferences</a> ·
<a href="${esc(unsub)}" style="color:#0A2563">Unsubscribe and delete my data</a><br><br>
${socialHtml()}<br><br>
Afribiolink Academy, a service of Afribiolink Scientific Limited, afribiolinks.com, contact@afribiolinks.com`,
  );

  const text = [
    `Hello ${subscriber.full_name || 'there'},`, '',
    `New verified opportunities for ${institution ? `${institution}: ` : ''}${subscriber.discipline} · ${(subscriber.career_stages || []).join(', ')}:`, '',
    ...items.map((o) => [`- ${o.title}`, o.provider && `  Institution: ${o.provider}`, o.location && `  Location: ${o.location}`,
      `  Type: ${o.opportunity_type}`, `  Deadline: ${fmtDate(o.deadline)} (${daysLeft(o.deadline, today)} days left)`, `  ${safeUrl(o.url)}`].filter(Boolean).join('\n')),
    '', `Update preferences: ${manage}`, `Unsubscribe and delete my data: ${unsub}`, '', socialText(),
  ].join('\n');

  return { subject, html, text, unsubscribeUrl: unsub };
}

export function teamAlertEmail({ heading, intro, items, cfg }) {
  const rows = items.map((o) => {
    const lc = o.link_check || {};
    const badge = lc.ok
      ? `<span style="color:#0A2563">✔ ${esc(lc.status)}</span>`
      : `<span style="color:#b3261e">✖ ${esc(lc.status || lc.error || 'not checked')}</span>`;
    const flags = [
      lc.trusted_domain === false ? 'untrusted domain' : null,
      lc.domain_changed ? 'redirects to another domain' : null,
      lc.mentions_closed ? 'page says closed' : null,
      lc.deadline_year_found === false ? 'deadline year not on page' : null,
    ].filter(Boolean);
    return `<tr><td style="padding:10px 24px;border-bottom:1px solid #eef1ef;font-size:14px">
<b>${esc(o.title)}</b><br><span style="color:#5b6b63">${esc(o.provider || o.source_domain || '')} · deadline ${esc(o.deadline || 'unknown')}</span><br>
Link: ${badge}${flags.length ? ` · <span style="color:#a15c00">${esc(flags.join(', '))}</span>` : ''}</td></tr>`;
  }).join('');
  const html = shell(
    `<tr><td style="padding:20px 24px 8px;font-size:15px"><b>${esc(heading)}</b><br>${esc(intro)}</td></tr>${rows}
<tr><td style="padding:16px 24px"><a href="${esc(cfg.teamPortalUrl)}" style="display:inline-block;padding:10px 16px;background:#0A2563;color:#fff;text-decoration:none;border-radius:4px">Open the Team Portal</a></td></tr>`,
    'Automated message from the BioMatch pipeline. Nothing is published until a team member verifies it.',
  );
  const text = `${heading}\n${intro}\n\n${items.map((o) => `- ${o.title} (${o.deadline || 'no deadline'}) ${o.url}`).join('\n')}\n\nReview: ${cfg.teamPortalUrl}`;
  return { subject: heading, html, text };
}
