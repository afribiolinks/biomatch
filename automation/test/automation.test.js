import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { matches, selectForSubscriber, currentSlot } from '../lib/matching.js';
import { checkUrl, decideTakeDown, isTrustedHost, pageHints } from '../lib/linkcheck.js';
import { normalizeCandidate, buildQueries } from '../lib/gemini.js';
import { digestEmail, unsubscribeToken, esc } from '../lib/emails.js';
import { createMailer, BudgetExhausted } from '../lib/mailer.js';
import { runDigest } from '../digest.js';
import * as webTax from '../../web/shared/taxonomy.js';

const sources = JSON.parse(readFileSync(new URL('../config/sources.json', import.meta.url)));
const sub = { id: 's1', email: 'a@x.org', full_name: 'Amina Bello', discipline: 'Microbiology', extra_disciplines: [],
  career_stages: ['PhD'], opportunity_types: ['Workshop', 'Travel Grant'], consent_version: 'CONSENT-ABL-2027-V1', last_digest_sent_at: null };
const opp = (o) => ({ id: o.id || 'o', title: 'T', url: 'https://embo.org/x', opportunity_type: 'Workshop',
  disciplines: ['Microbiology'], career_stages: ['PhD'], deadline: '2027-03-01', published_at: '2026-12-10T10:00:00Z', ...o });

test('strict matching: discipline AND stage AND type', () => {
  assert.equal(matches(sub, opp({})), true);
  assert.equal(matches(sub, opp({ disciplines: ['Neuroscience'] })), false);
  assert.equal(matches(sub, opp({ disciplines: ['All Life Sciences'] })), true);
  assert.equal(matches(sub, opp({ career_stages: ['Postdoctoral'] })), false);
  assert.equal(matches(sub, opp({ career_stages: [] })), true, 'no stage listed = open to all');
  assert.equal(matches({ ...sub, career_stages: ['Masters', 'Postdoctoral'] }, opp({ career_stages: ['Postdoctoral'] })), true, 'any selected stage matches');
  assert.equal(matches(sub, opp({ opportunity_type: 'Conference' })), false);
  assert.equal(matches({ ...sub, opportunity_types: [] }, opp({ opportunity_type: 'Conference' })), true, 'no type chosen = all types');
});

test('delta selection: only items published since last digest and before cutoff', () => {
  const opps = [
    opp({ id: 'old', published_at: '2026-12-01T00:00:00Z' }),
    opp({ id: 'new', published_at: '2026-12-10T00:00:00Z', deadline: '2027-01-05' }),
    opp({ id: 'late', published_at: '2026-12-15T08:00:00Z' }),
    opp({ id: 'expired', published_at: '2026-12-10T00:00:00Z', deadline: '2026-12-01' }),
  ];
  const s = { ...sub, last_digest_sent_at: '2026-12-05T07:00:00Z' };
  const r = selectForSubscriber(s, opps, { cutoff: '2026-12-15T07:00:00Z', today: '2026-12-15', max: 12 });
  assert.deepEqual(r.map((o) => o.id), ['new']);
  const first = selectForSubscriber(sub, opps, { cutoff: '2026-12-15T07:00:00Z', today: '2026-12-15', max: 12 });
  assert.deepEqual(first.map((o) => o.id).sort(), ['new', 'old'], 'new subscribers get everything currently live');
});

test('digest slot is Tue/Fri 07:00 UTC and tolerates an early start', () => {
  assert.equal(currentSlot(new Date('2026-12-15T06:45:00Z')).toISOString(), '2026-12-15T07:00:00.000Z'); // Tue, early
  assert.equal(currentSlot(new Date('2026-12-16T10:00:00Z')).toISOString(), '2026-12-15T07:00:00.000Z'); // Wed catch-up
  assert.equal(currentSlot(new Date('2026-12-18T07:05:00Z')).toISOString(), '2026-12-18T07:00:00.000Z'); // Fri
  assert.equal(currentSlot(new Date('2026-12-14T12:00:00Z')).toISOString(), '2026-12-11T07:00:00.000Z'); // Mon -> last Fri
});

const fakeFetch = (routes) => async (url) => {
  const r = routes[url];
  if (r instanceof Error) throw r;
  return { status: r.status, headers: new Headers(r.headers || {}), text: async () => r.body || '' };
};

test('link check follows redirects and flags domain changes and closed calls', async () => {
  const r = await checkUrl('https://embo.org/a', {
    trustedDomains: ['embo.org'], title: 'EMBO Postdoctoral Fellowship', deadline: '2027-02-01',
    fetchImpl: fakeFetch({
      'https://embo.org/a': { status: 301, headers: { location: 'https://scam-mirror.example/b' } },
      'https://scam-mirror.example/b': { status: 200, headers: { 'content-type': 'text/html' },
        body: '<title>EMBO Fellowship</title> Applications are now closed for 2027 postdoctoral fellowship' },
    }),
  });
  assert.equal(r.ok, true);
  assert.equal(r.domain_changed, true);
  assert.equal(r.final_trusted_domain, false);
  assert.equal(r.mentions_closed, true);
  assert.equal(r.deadline_year_found, true);
  assert.equal(r.redirects.length, 1);
});

test('link check classifies failures', async () => {
  const notFound = await checkUrl('https://x.org/', { fetchImpl: fakeFetch({ 'https://x.org/': { status: 404 } }) });
  assert.equal(notFound.failure, 'hard');
  const blocked = await checkUrl('https://x.org/', { fetchImpl: fakeFetch({ 'https://x.org/': { status: 403 } }) });
  assert.equal(blocked.failure, 'soft');
  const dns = await checkUrl('https://x.org/', { fetchImpl: fakeFetch({ 'https://x.org/': Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }) }) });
  assert.equal(dns.failure, 'hard');
});

test('take-down policy: hard at once, soft only after two in a row', () => {
  assert.equal(decideTakeDown(null, { ok: false, failure: 'hard' }), true);
  const first = { ok: false, failure: 'soft' };
  assert.equal(decideTakeDown({ ok: true }, first), false);
  assert.equal(decideTakeDown(first, { ok: false, failure: 'soft' }), true);
  assert.equal(decideTakeDown(first, { ok: true }), false);
});

test('trusted domain matching includes subdomains only', () => {
  assert.equal(isTrustedHost('meetings.cshl.edu', ['cshl.edu']), true);
  assert.equal(isTrustedHost('cshl.edu.evil.com', ['cshl.edu']), false);
  assert.equal(isTrustedHost('notcshl.edu', ['cshl.edu']), false);
});

test('page hints ignore scripts', () => {
  const h = pageHints('<script>applications are now closed</script><p>Open call</p>', {});
  assert.equal(h.mentions_closed, false);
});

test('candidate normalisation rejects aggregators, past deadlines and bad URLs', () => {
  const base = { title: 'Wellcome course', url: 'https://wellcomeconnectingscience.org/c?utm_source=x', opportunity_type: 'Training / Short Course', deadline: '2027-05-01', disciplines: ['Molecular Biology & Genetics', 'Astrology'] };
  const ok = normalizeCandidate(base, { today: '2026-12-13', sources });
  assert.equal(ok.ok, true);
  assert.equal(ok.draft.url, 'https://wellcomeconnectingscience.org/c');
  assert.deepEqual(ok.draft.disciplines, ['Molecular Biology & Genetics']);
  assert.equal(normalizeCandidate({ ...base, url: 'https://www.opportunitydesk.org/x' }, { today: '2026-12-13', sources }).ok, false);
  assert.equal(normalizeCandidate({ ...base, deadline: '2026-01-01' }, { today: '2026-12-13', sources }).ok, false);
  assert.equal(normalizeCandidate({ ...base, url: 'javascript:alert(1)' }, { today: '2026-12-13', sources }).ok, false);
  assert.equal(normalizeCandidate({ ...base, opportunity_type: 'summer school' }, { today: '2026-12-13', sources }).draft.opportunity_type, 'Training / Short Course');
  assert.equal(normalizeCandidate({ ...base, opportunity_type: 'Postdoctoral Fellowship' }, { today: '2026-12-13', sources }).draft.opportunity_type, 'Full Scholarship');
});

test('weekly queries: every source plus rotating disciplines', () => {
  const q1 = buildQueries(sources, { now: new Date('2026-12-14'), max: 20 });
  const q2 = buildQueries(sources, { now: new Date('2026-12-21'), max: 20 });
  assert.equal(q1.length, 20);
  assert.equal(q1.slice(0, sources.sources.length).every((q, i) => q.label === sources.sources[i].name), true);
  assert.notDeepEqual(q1.slice(12).map((q) => q.label), q2.slice(12).map((q) => q.label));
});

test('digest email escapes content and blocks unsafe links', () => {
  const cfg = { siteUrl: 'https://afribiolinks.com/biomatch/', functionsUrl: 'https://p.supabase.co/functions/v1', tokenSecret: 's' };
  const m = digestEmail({ subscriber: sub, today: '2026-12-15', cfg,
    items: [opp({ title: '<img src=x onerror=alert(1)>', url: 'javascript:alert(1)' })] });
  assert.ok(!m.html.includes('<img src=x'));
  assert.ok(!m.html.includes('javascript:'));
  assert.ok(m.unsubscribeUrl.includes(unsubscribeToken('s1', 's')));
  assert.equal(esc(`"'<>&`), '&quot;&#39;&lt;&gt;&amp;');
});

test('taxonomy is identical across crawler, web and edge functions', () => {
  assert.deepEqual(webTax.DISCIPLINES, sources.disciplines);
  const ts = readFileSync(new URL('../../supabase/functions/_shared/taxonomy.ts', import.meta.url), 'utf8');
  const list = (name) => JSON.parse(ts.match(new RegExp(`${name} = (\\[[\\s\\S]*?\\]);`))[1].replace(/,\s*\]/, ']'));
  assert.deepEqual(list('DISCIPLINES'), sources.disciplines);
  assert.deepEqual(list('CAREER_STAGES'), webTax.CAREER_STAGES);
  assert.deepEqual(list('OPPORTUNITY_TYPES'), webTax.OPPORTUNITY_TYPES);
  assert.deepEqual(list('REGIONS'), webTax.REGIONS);
  assert.deepEqual(list('SUBSCRIBER_TYPES'), webTax.SUBSCRIBER_TYPES);
  assert.ok(ts.includes(`ALL_DISCIPLINES = "${webTax.ALL_DISCIPLINES}"`));
});

// ---- digest run end-to-end with an in-memory database ----
function memoryDb({ subs, opps, runs = [] }) {
  const state = { subs: structuredClone(subs), runs: structuredClone(runs), logs: [], emailLog: [] };
  return {
    state,
    async select(table, q) {
      if (table === 'digest_runs') {
        if (q.startsWith('status=eq.partial')) return state.runs.filter((r) => r.status === 'partial');
        const slot = q.match(/slot=eq\.(.*)$/)[1];
        return state.runs.filter((r) => r.slot === slot);
      }
      if (table === 'public_opportunities') return opps;
      if (table === 'subscribers') {
        const cutoff = decodeURIComponent(q.match(/lt\.%22(.*?)%22/)[1]);
        return state.subs.filter((s) => s.status === 'active' && (!s.last_digest_sent_at || s.last_digest_sent_at < cutoff));
      }
      return [];
    },
    async insert(table, rows) {
      if (table === 'digest_runs') { const r = { id: `run${state.runs.length}`, started_at: '2026-12-15T07:00:05.000Z', sent: 0, no_matches: 0, status: 'running', ...rows[0] }; state.runs.push(r); return [r]; }
      if (table === 'digest_log') state.logs.push(...rows);
      if (table === 'email_log') state.emailLog.push(...rows);
      return rows;
    },
    async update(table, q, patch) {
      const id = q.replace('id=eq.', '');
      const coll = table === 'subscribers' ? state.subs : state.runs;
      Object.assign(coll.find((x) => x.id === id), patch);
      return [];
    },
    async rpc(name) { return name === 'emails_sent_today' ? state.emailLog.length : null; },
  };
}

test('digest: sends only to matching subscribers, stops at the email budget, catch-up finishes', async () => {
  const subs = [1, 2, 3, 4].map((i) => ({ ...sub, id: `s${i}`, email: `s${i}@x.org`, status: 'active', created_at: `2026-12-0${i}` }));
  subs[3].discipline = 'Neuroscience'; // no match
  const opps = [opp({ id: 'o1', published_at: '2026-12-14T09:00:00Z' })];
  const cfg = { dryRun: false, dailyEmailBudget: 2, maxItemsPerDigest: 12, brevoApiKey: 'k', senderEmail: 'c@a.com',
    siteUrl: 'https://afribiolinks.com/biomatch/', functionsUrl: 'https://p/functions/v1', tokenSecret: 's' };
  const dbm = memoryDb({ subs, opps });
  const sends = [];
  const okFetch = async (_u, init) => { sends.push(JSON.parse(init.body).to[0].email); return { ok: true, status: 201, json: async () => ({ messageId: 'm' }) }; };

  const r1 = await runDigest({ dbImpl: dbm, cfg, mailer: createMailer({ fetchImpl: okFetch, dbImpl: dbm, cfg }),
    now: new Date('2026-12-15T07:00:00Z'), log: () => {} });
  assert.equal(r1.status, 'partial');
  assert.deepEqual(sends, ['s1@x.org', 's2@x.org']);

  dbm.state.emailLog = []; // next day: allowance resets
  const r2 = await runDigest({ dbImpl: dbm, cfg, mailer: createMailer({ fetchImpl: okFetch, dbImpl: dbm, cfg }),
    catchUpMode: true, log: () => {} });
  assert.equal(r2.status, 'complete');
  assert.deepEqual(sends, ['s1@x.org', 's2@x.org', 's3@x.org'], 'catch-up continues; non-matching s4 gets nothing');
  assert.equal(dbm.state.subs.every((s) => s.last_digest_sent_at === '2026-12-15T07:00:05.000Z'), true);

  // Running the same slot again sends nothing
  const r3 = await runDigest({ dbImpl: dbm, cfg, mailer: createMailer({ fetchImpl: okFetch, dbImpl: dbm, cfg }),
    now: new Date('2026-12-15T08:00:00Z'), log: () => {} });
  assert.equal(r3.sent, 0);
  assert.equal(sends.length, 3);
});

test('mailer refuses to exceed budget', async () => {
  const cfg = { dryRun: true, dailyEmailBudget: 1 };
  const m = createMailer({ cfg, dbImpl: {} });
  const orig = console.log; console.log = () => {};
  await m.send({ to: 'a@b.c', subject: 's', html: '', text: '', kind: 'team' });
  console.log = orig;
  await assert.rejects(() => m.send({ to: 'a@b.c', subject: 's', html: '', text: '', kind: 'team' }), BudgetExhausted);
});

test('alert emails show the institution and Afribiolink channels', () => {
  const cfg = { siteUrl: 'https://afribiolinks.com/biomatch/', functionsUrl: 'https://p/functions/v1', tokenSecret: 's' };
  const m = digestEmail({ subscriber: sub, today: '2026-12-15', cfg,
    items: [opp({ provider: 'EMBO', location: 'Heidelberg, Germany' })] });
  assert.ok(m.html.includes('Institution') && m.html.includes('EMBO'));
  assert.ok(m.text.includes('Institution: EMBO'));
  assert.ok(m.subject.includes('EMBO'));
  const social = JSON.parse(readFileSync(new URL('../config/social.json', import.meta.url))).links;
  for (const l of social) assert.ok(m.html.includes(l.url) && m.text.includes(l.url), `missing ${l.name}`);
});

test('institutions: may follow all disciplines, and their alert names the institution', () => {
  const inst = { ...sub, subscriber_type: 'institution', institution_name: 'Dept <of> Biology', discipline: 'All Life Sciences' };
  assert.equal(matches(inst, opp({ disciplines: ['Biochemistry'] })), true);
  assert.equal(matches(inst, opp({ career_stages: ['Postdoctoral'] })), false, 'stage still has to match');
  const cfg = { siteUrl: 'https://x/', functionsUrl: 'https://p/functions/v1', tokenSecret: 's' };
  const m = digestEmail({ subscriber: inst, today: '2026-12-15', cfg, items: [opp({})] });
  assert.ok(m.html.includes('the preferences set for Dept &lt;of&gt; Biology') && !m.html.includes('Dept <of>'));
  assert.ok(m.text.includes('Dept <of> Biology'));
  const person = digestEmail({ subscriber: sub, today: '2026-12-15', cfg, items: [opp({})] });
  assert.ok(person.html.includes('matches your preferences') && !person.html.includes('students and staff'));
});

test('social links are identical on the website, emails and edge functions', () => {
  const social = JSON.parse(readFileSync(new URL('../config/social.json', import.meta.url))).links;
  const page = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  const ts = readFileSync(new URL('../../supabase/functions/_shared/social.ts', import.meta.url), 'utf8');
  for (const l of social) {
    assert.ok(page.includes(`href="${l.url}"`), `website missing ${l.name}`);
    assert.ok(ts.includes(l.url), `edge functions missing ${l.name}`);
  }
});

// ---- Excel template import (web/team/import.js) ----
import { parseTemplate } from '../../web/team/import.js';
import { toIsoDate } from '../../web/team/xlsx.js';

for (const fixture of ['filled-template.xlsx', 'filled-template-libreoffice.xlsx']) {
  test(`Excel import reads the template and flags bad rows (${fixture})`, async () => {
    const b = readFileSync(new URL(`./fixtures/${fixture}`, import.meta.url));
    const { rows } = await parseTemplate(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { today: '2026-12-21' });
    assert.equal(rows.length, 6);
    const [ok1, ok2, noDeadline, badUrl, past, dup] = rows;
    assert.deepEqual(ok1.errors, []);
    assert.equal(ok1.data.deadline, '2027-02-01');
    assert.deepEqual(ok1.data.career_stages, ['Postdoctoral']);
    assert.deepEqual(ok2.errors, []);
    assert.equal(ok2.data.deadline, '2027-03-31', 'text date 31/03/2027 is read day-first');
    assert.deepEqual(ok2.data.disciplines, ['Microbiology', 'Bioinformatics & Computational Biology']);
    assert.match(noDeadline.errors.join(), /Deadline is missing/);
    assert.match(badUrl.errors.join(), /https/);
    assert.match(past.errors.join(), /has passed/);
    assert.match(dup.errors.join(), /Same link as row 2/);
  });
}

test('template dates: Excel day numbers and typed dates', () => {
  assert.equal(toIsoDate(46419), '2027-02-01');
  assert.equal(toIsoDate('31 March 2027'), '2027-03-31');
  assert.equal(toIsoDate('2027-03-31'), '2027-03-31');
  assert.equal(toIsoDate('31/02/2027'), '', 'impossible date rejected');
});

test('template, database import and website use the same disciplines', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261221125800_excel_import.sql', import.meta.url), 'utf8');
  for (const d of webTax.DISCIPLINES) assert.ok(sql.includes(`'${d}'`), `import function missing ${d}`);
});

// ---- Free-tier discovery: read official pages (lib/pages.js, lib/pagesDiscovery.js) ----
import { htmlToText } from '../lib/pages.js';
import { discoverFromPages } from '../lib/pagesDiscovery.js';

test('page text keeps links as absolute URLs and drops scripts', () => {
  const { text, links } = htmlToText(`<html><head><title>x</title><script>var a="<a href='/evil'>"</script></head>
    <body><h2>Courses</h2><p><a href="/event/genomics-africa/">Genomics &amp; Africa</a> Applications close 25 January 2027</p></body></html>`,
  'https://coursesandconferences.wellcomeconnectingscience.org/our-events/courses/');
  assert.match(text, /Genomics & Africa \[link: https:\/\/coursesandconferences\.wellcomeconnectingscience\.org\/event\/genomics-africa\/\]/);
  assert.match(text, /25 January 2027/);
  assert.ok(!text.includes('evil'));
  assert.ok(links.has('https://coursesandconferences.wellcomeconnectingscience.org/event/genomics-africa'));
});

function fakeWeb(pages) {
  return async (url) => {
    const body = pages[url];
    if (!body) return { ok: false, status: 404, headers: new Headers(), text: async () => '' };
    return { ok: true, status: 200, url, headers: new Headers({ 'content-type': 'text/html' }), text: async () => body };
  };
}
const pad = '<p>' + 'BioMatch test page text. '.repeat(20) + '</p>';
function fakeGemini(byPage, { refuse = false } = {}) {
  const calls = [];
  const fn = async (_url, init) => {
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    const page = prompt.match(/Page address: (\S+)/)[1];
    calls.push(page);
    if (refuse) return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded, limit: 0' } }) };
    assert.ok(!JSON.parse(init.body).tools, 'page mode must not use Google Search');
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(byPage[page] || []) }] } }] }) };
  };
  fn.calls = calls;
  return fn;
}

test('page discovery keeps official links, drops invented ones, and follows links for missing deadlines', async () => {
  const list = 'https://coursesandconferences.wellcomeconnectingscience.org/our-events/global-training/';
  const detail = 'https://coursesandconferences.wellcomeconnectingscience.org/event/genome-analysis-asia/';
  const src = { sources: [{ name: 'Wellcome Connecting Science', domain: 'wellcomeconnectingscience.org', pages: [list] }], disciplines: sources.disciplines };
  const pageFetch = fakeWeb({
    [list]: `<a href="/event/gut-microbiome-africa/">Gut microbiome Africa</a> <a href="${detail}">Genome analysis Asia</a>${pad}`,
    [detail]: `<h1>Genome analysis Asia</h1> Application deadline 22 February 2027 ${pad}`,
  });
  const geminiFetch = fakeGemini({
    [list]: [
      { title: 'Human Gut Microbiome Metagenomics - Africa', url: '/event/gut-microbiome-africa/', opportunity_type: 'Training / Short Course', deadline: '2027-01-25', disciplines: ['Microbiology'] },
      { title: 'Genome Sequence Analysis - Asia', url: detail, opportunity_type: 'Training / Short Course', deadline: '' },
      { title: 'Invented elsewhere', url: 'https://scholarship-blog.example/fake', opportunity_type: 'Workshop', deadline: '2027-03-01' },
    ],
    [detail]: [{ title: 'Genome Sequence Analysis - Asia', url: detail, opportunity_type: 'Training / Short Course', deadline: '2027-02-22', location: 'Asia' }],
  });
  const r = await discoverFromPages({ sources: src, today: '2026-12-21', cfg: { maxPages: 30, maxDetailPages: 5, geminiDelayMs: 0 },
    pageFetch, geminiFetch, wait: async () => {}, log: () => {} });
  assert.equal(r.stopped, null);
  assert.deepEqual(r.candidates.map((c) => [c.title, c.deadline]), [
    ['Human Gut Microbiome Metagenomics - Africa', '2027-01-25'],
    ['Genome Sequence Analysis - Asia', '2027-02-22'],
  ]);
  assert.equal(r.candidates[0].url, 'https://coursesandconferences.wellcomeconnectingscience.org/event/gut-microbiome-africa/', 'relative link made absolute');
  assert.equal(r.candidates[0].provider, 'Wellcome Connecting Science');
  assert.equal(geminiFetch.calls.length, 2, 'one listing call + one detail call');
});

test('page discovery stops at once when Google refuses the key', async () => {
  const p1 = 'https://twas.org/opportunities/fellowships';
  const src = { sources: [{ name: 'TWAS', domain: 'twas.org', pages: [p1, 'https://twas.org/other'] }], disciplines: sources.disciplines };
  const geminiFetch = fakeGemini({}, { refuse: true });
  const r = await discoverFromPages({ sources: src, today: '2026-12-21', cfg: { geminiDelayMs: 0 },
    pageFetch: fakeWeb({ [p1]: pad, 'https://twas.org/other': pad }), geminiFetch, wait: async () => {}, log: () => {} });
  assert.ok(r.stopped);
  assert.equal(geminiFetch.calls.length, 1);
});

test('every configured source page is on that source\'s own domain', () => {
  for (const s of sources.sources) for (const p of s.pages || []) {
    const host = new URL(p).hostname.replace(/^www\./, '');
    assert.ok([s.domain, ...(s.also_domains || [])].some((d) => host === d || host.endsWith(`.${d}`)), `${p} not on ${s.domain}`);
  }
});

test('duplicate key keeps the query that identifies a course, drops tracking tags', async () => {
  const { urlKey } = await import('../lib/pages.js');
  assert.notEqual(urlKey('https://meetings.cshl.edu/courses.aspx?course=c-mcn'), urlKey('https://meetings.cshl.edu/courses.aspx?course=c-rna'));
  assert.equal(urlKey('https://www.embo.org/funding/x/?utm_source=nl&utm_medium=email#apply'), 'embo.org/funding/x');
  assert.equal(urlKey('http://Example.org/a/?id=5&fbclid=abc'), 'example.org/a?id=5');
  assert.equal(urlKey('https://example.org/a?gclid=1&id=5'), 'example.org/a?id=5');
});

test('job logs never show a full email address', async (t) => {
  const { maskEmails } = await import('../lib/privacy.js');
  assert.equal(maskEmails('to jane.doe+x@mail.example.com, b@example.org'), 'to j***@mail.example.com, b***@example.org');

  const lines = [];
  t.mock.method(console, 'log', (m) => lines.push(m));
  t.mock.method(console, 'error', (m) => lines.push(m));

  await createMailer({ cfg: { dryRun: true, dailyEmailBudget: 1 } }).send({ to: 'student@example.com', subject: 'S', kind: 'digest' });
  const { alertTeam } = await import('../lib/team.js');
  await alertTeam({ send: async () => { throw new Error('rejected staff@example.com'); } },
    { heading: 'H', intro: 'I', items: [{ id: 1, title: 'T', url: 'https://example.org/' }] },
    { dbImpl: { select: async () => [] }, cfg: { teamAlertEmails: ['staff@example.com'], teamPortalUrl: 'https://example.org/' } });

  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => l.includes('s***@example.com') && !/student@|staff@/.test(l)), lines.join('\n'));
});

test('team alert addresses reach every job as a secret, so GitHub hides them in the log', () => {
  for (const wf of ['digest', 'linkcheck', 'discover']) {
    const yml = readFileSync(new URL(`../../.github/workflows/${wf}.yml`, import.meta.url), 'utf8');
    assert.match(yml, /TEAM_ALERT_EMAILS: \$\{\{ secrets\.TEAM_ALERT_EMAILS \|\| vars\.TEAM_ALERT_EMAILS \}\}/, wf);
  }
});
