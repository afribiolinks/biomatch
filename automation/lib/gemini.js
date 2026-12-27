// Gemini helpers for weekly discovery.
//  * extractFromPage(): DEFAULT. BioMatch fetches an institution's own page and Gemini only
//    reads it and returns the open calls as JSON. No web search, so it works on the free tier.
//  * discover(): optional "search" mode (DISCOVERY_MODE=search). Uses Grounding with Google
//    Search, which Google offers only on paid (billing-enabled) projects for Gemini 3 models.
import { config } from './config.js';
import { hostOf, isTrustedHost } from './linkcheck.js';

export const OPPORTUNITY_TYPES = [
  'Full Scholarship', 'Partial Scholarship', 'Research Internship', 'Training / Short Course',
  'Workshop', 'Conference', 'Travel Grant',
];
export const CAREER_STAGES = ['Undergraduate', 'Masters', 'PhD', 'Postdoctoral', 'Early-Career Scientist'];

const TYPE_SYNONYMS = {
  scholarship: 'Full Scholarship', 'fully funded scholarship': 'Full Scholarship',
  'partial funding': 'Partial Scholarship', internship: 'Research Internship',
  course: 'Training / Short Course', 'short course': 'Training / Short Course', training: 'Training / Short Course',
  'training/short course': 'Training / Short Course', 'summer school': 'Training / Short Course',
  school: 'Training / Short Course', symposium: 'Conference', meeting: 'Conference',
  'travel award': 'Travel Grant', 'travel fellowship': 'Travel Grant', grant: 'Travel Grant',
  // Funded fellowships map to Full Scholarship (the proposal's 7 types have no separate "Fellowship").
  fellowship: 'Full Scholarship', 'postdoctoral fellowship': 'Full Scholarship', 'phd fellowship': 'Full Scholarship',
};

const RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      provider: { type: 'string' },
      url: { type: 'string', description: 'Official page on the provider\'s own website' },
      opportunity_type: { type: 'string', enum: OPPORTUNITY_TYPES },
      disciplines: { type: 'array', items: { type: 'string' } },
      career_stages: { type: 'array', items: { type: 'string', enum: CAREER_STAGES } },
      deadline: { type: 'string', description: 'YYYY-MM-DD, or empty if not stated' },
      funding_note: { type: 'string' },
      location: { type: 'string' },
      eligibility: { type: 'string' },
      description: { type: 'string' },
    },
    required: ['title', 'url', 'opportunity_type', 'deadline'],
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Raised when Google refuses the key outright (no quota, billing or region problem).
// Retrying cannot help, so discover.js stops the whole run with Google's own message.
export class GeminiQuotaError extends Error {}

const describe = (status, json) => {
  const e = json?.error || {};
  const quota = (e.details || []).flatMap((d) => d.violations || []).map((v) => v.quotaId || v.quotaMetric).filter(Boolean);
  return `Gemini ${status} ${e.status || ''}: ${String(e.message || JSON.stringify(json)).slice(0, 500)}${quota.length ? ` [quota: ${[...new Set(quota)].join(', ')}]` : ''}`;
};
const retryDelayMs = (json) => {
  const d = (json?.error?.details || []).find((x) => String(x['@type'] || '').includes('RetryInfo'))?.retryDelay;
  const sec = d ? parseFloat(d) : NaN;
  return Number.isFinite(sec) ? Math.min(sec, 90) * 1000 : null;
};

async function generate(body, { fetchImpl = fetch, cfg = config } = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.geminiModel}:generateContent`;
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'x-goog-api-key': cfg.geminiApiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    last = describe(res.status, json);
    const msg = JSON.stringify(json).toLowerCase();
    // No allowance at all, per-day quota used up, billing or location problems: stop now.
    if ([400, 401, 403, 404].includes(res.status)
        || (res.status === 429 && /limit: 0|per ?day|perday|billing|free_tier|free tier|not available|location/.test(msg))) {
      throw new GeminiQuotaError(last);
    }
    if (res.status === 429 || res.status >= 500) {
      await sleep(retryDelayMs(json) ?? 20000 * (attempt + 1));
      continue;
    }
    throw new Error(last);
  }
  throw new Error(`Gemini: still refused after 3 tries. Last reply: ${last}`);
}

export function buildQueries(sources, { now = new Date(), max = 20 } = {}) {
  const queries = sources.sources.map((s) => ({
    label: s.name,
    prompt: `Search the official website ${s.domain} (${s.name}) for life-science opportunities that are OPEN NOW: fellowships, scholarships, research internships, training courses, workshops, conferences and travel grants.`,
  }));
  // Rotate disciplines weekly so all are covered over a few weeks.
  const week = Math.floor(now.getTime() / (7 * 86_400_000));
  const slots = Math.max(0, max - queries.length);
  const d = sources.disciplines;
  for (let i = 0; i < Math.min(slots, d.length); i++) {
    const disc = d[(week * slots + i) % d.length];
    queries.push({
      label: disc,
      prompt: `Search for international ${disc} opportunities open to applicants from Africa: fully or partially funded scholarships, fellowships, research internships, training courses, workshops, conferences and travel grants, published by universities, institutes, academies, societies or funders.`,
    });
  }
  return queries.slice(0, max);
}

export async function discover(query, { today, disciplines, fetchImpl, cfg } = {}) {
  const findings = await generate({
    contents: [{ role: 'user', parts: [{ text: `${query.prompt}

Today is ${today}. Only include opportunities whose application deadline is after ${today}.
For each opportunity give: title, organisation, the OFFICIAL URL of the call on the organisation's own website (never a blog, news or aggregator site), application deadline (exact date), type, eligible career stages, eligibility (especially whether applicants from African countries can apply), funding provided, and location.
If you cannot confirm a detail from an official source, say "unknown". Do not invent URLs.` }] }],
    tools: [{ google_search: {} }],
  }, { fetchImpl, cfg });

  if (!findings.trim()) return [];

  const json = await generate({
    contents: [{ role: 'user', parts: [{ text: `Convert these research notes into JSON. Use only facts present in the notes. Use "" for anything unknown.
Allowed disciplines (pick all that apply, or "All Life Sciences" if open to any life-science field): ${[...disciplines, 'All Life Sciences'].join('; ')}.

NOTES:
${findings}` }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0 },
  }, { fetchImpl, cfg });

  try { return JSON.parse(json); } catch { return []; }
}

// Read one official page and return the open calls on it.
export async function extractFromPage({ source, pageUrl, text, today, disciplines }, { fetchImpl, cfg } = {}) {
  const json = await generate({
    contents: [{ role: 'user', parts: [{ text: `${source.aggregator
      ? `You are reading a page from ${source.name} (${source.domain}), a job board that lists positions offered by other organisations.`
      : `You are reading a page from the official website of ${source.name} (${source.domain}).`}
Page address: ${pageUrl}
Today is ${today}.

List every opportunity on this page that students or researchers can apply for and whose application deadline is after ${today}: fellowships, scholarships, studentships, research internships, training courses, workshops, summer schools, conferences that offer bursaries, and travel grants.

Rules:
- Use only facts written on the page. Never guess or invent anything.
${source.aggregator
  ? '- provider: the university, institute or funder offering the position (never the job board itself).\n- Leave out ordinary paid jobs (technician, engineer, manager, industry or company roles, and postdoc posts that are not fellowships). Keep PhD studentships, fellowships, internships, courses and grants.\n- Leave out anything open only to UK/home/domestic students or one country\'s citizens, and anything marked self-funded or awaiting funding. Keep items marked "Students Worldwide" or open to international applicants.'
  : `- provider: "${source.name}" unless the page names a different organiser.`}
- url: the link written on the page for that specific opportunity (links appear as [link: ...]). If this page itself is the opportunity, use the page address. Never make up a link.
- deadline: the application deadline as YYYY-MM-DD. For conferences use the bursary or travel-grant deadline if there is one, otherwise the registration deadline. If the page gives a relative deadline such as "closes in 11 days", work out the date from today's date. If no deadline is written or it says "open until filled", use "".
- Leave out anything marked closed, events that have already happened, and money meant for organisations to run meetings or courses.
- opportunity_type must be one of: ${OPPORTUNITY_TYPES.join('; ')}. Funded fellowships and studentships are "Full Scholarship".
- disciplines: pick from ${[...disciplines, 'All Life Sciences'].join('; ')}. Use "All Life Sciences" when any life-science field may apply.
- career_stages: only stages the page states or clearly implies.
- eligibility: one short sentence; say whether applicants from African or low/middle-income countries can apply if the page says so.
- Return [] if there is nothing open.

PAGE TEXT:
${text}` }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0 },
  }, { fetchImpl, cfg });
  try {
    const out = JSON.parse(json);
    return Array.isArray(out) ? out : [];
  } catch { return []; }
}

export function normalizeCandidate(c, { today, sources }) {
  const reasons = [];
  let url = String(c.url || '').trim();
  try {
    const u = new URL(url);
    if (!['https:', 'http:'].includes(u.protocol)) reasons.push('bad scheme');
    for (const p of [...u.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/i.test(p)) u.searchParams.delete(p);
    url = u.toString();
  } catch { reasons.push('invalid url'); }

  const host = hostOf(url);
  if (host && isTrustedHost(host, sources.blocked_domains)) reasons.push(`aggregator domain ${host}`);
  if (host && /vertexaisearch|google\.com\/url/.test(url)) reasons.push('search redirect url');

  let type = OPPORTUNITY_TYPES.find((t) => t.toLowerCase() === String(c.opportunity_type || '').toLowerCase())
    || TYPE_SYNONYMS[String(c.opportunity_type || '').toLowerCase()];
  if (!type) reasons.push(`unknown type "${c.opportunity_type}"`);

  let deadline = String(c.deadline || '').trim();
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) deadline = '';
  if (deadline && Number.isNaN(Date.parse(deadline))) deadline = '';
  if (deadline && deadline < today) reasons.push('deadline passed');

  const known = new Map([...sources.disciplines, 'All Life Sciences'].map((d) => [d.toLowerCase(), d]));
  let disciplines = (c.disciplines || []).map((d) => known.get(String(d).toLowerCase())).filter(Boolean);
  if (!disciplines.length) disciplines = ['All Life Sciences'];
  const career_stages = (c.career_stages || []).filter((s) => CAREER_STAGES.includes(s));

  const title = String(c.title || '').trim();
  if (title.length < 3) reasons.push('missing title');

  const clean = (s, n = 1000) => { const v = String(s || '').trim(); return v && v.toLowerCase() !== 'unknown' ? v.slice(0, n) : null; };

  return {
    ok: reasons.length === 0,
    reasons,
    draft: {
      title: title.slice(0, 300), provider: clean(c.provider, 200), url,
      opportunity_type: type, disciplines, career_stages,
      deadline: deadline || null, funding_note: clean(c.funding_note, 300),
      location: clean(c.location, 200), eligibility: clean(c.eligibility, 600),
      description: clean(c.description, 1500),
    },
  };
}
