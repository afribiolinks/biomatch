// BioMatch Team Portal. All rules are enforced by the database; this file is only the UI.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';
import { DISCIPLINES, ALL_DISCIPLINES, CAREER_STAGES, OPPORTUNITY_TYPES } from '../shared/taxonomy.js';
import { parseTemplate } from './import.js';

const TEMPLATE_URL = 'BioMatch-Opportunity-Template.xlsx';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const safeUrl = (u) => { try { const x = new URL(u); return ['https:','http:'].includes(x.protocol) ? x.toString() : null; } catch { return null; } };
const todayISO = () => new Date().toISOString().slice(0,10);
const daysLeft = (d) => d ? Math.round((Date.parse(d) - Date.parse(todayISO())) / 86400000) : null;

const TABS = [
  { id:'review',    label:'Needs review',        statuses:['draft','needs_review'] },
  { id:'verified',  label:'Verified · ready to publish', statuses:['verified'] },
  { id:'live',      label:'Live',                statuses:['published'] },
  { id:'add',       label:'+ Add manually',      statuses:[] },
  { id:'import',    label:'Import from Excel',   statuses:[], adminOnly:true },
  { id:'archive',   label:'Rejected / expired',  statuses:['rejected','expired'] },
];
let state = { tab:'review', items:[], team:new Map(), me:null, isAdmin:false, editing:null, checking:null, importPreview:null, importResult:null, importing:false };

function toast(msg, err=false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), err ? 7000 : 3500);
}
const friendly = (e) => (e?.code === '23505' || /dedupe_key/.test(e?.message || ''))
  ? 'This link is already in BioMatch. Search for it in the lists instead of adding it again.'
  : (e?.message || String(e)).replace(/^.*?ERROR:\s*/,'');
// Same rule as public.normalize_url_key: keep the query, drop fragment and tracking tags.
const urlKey = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '')
  .replace(/([?&])(utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid)=[^&]*/gi, '$1').replace(/\?&+/g, '?')
  .replace(/&{2,}/g, '&').replace(/[?&]+$/, '').replace(/\/+(\?|$)/, '$1').toLowerCase();
const STATUS_WORDS = { draft:'Needs review', needs_review:'Needs review', verified:'Verified', published:'Live', rejected:'Rejected', expired:'Expired' };

// ---------- auth & inactivity ----------
const IDLE_MS = 30 * 60 * 1000;
let idleTimer;
function resetIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(async () => { await releaseMine(); await sb.auth.signOut(); toast('Signed out after 30 minutes of inactivity'); }, IDLE_MS); }
['click','keydown','scroll'].forEach((ev) => addEventListener(ev, resetIdle, { passive:true }));

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
  if (error) toast(error.message, true);
});
$('#signOut').addEventListener('click', async () => { await releaseMine(); await sb.auth.signOut(); });

sb.auth.onAuthStateChange(async (_evt, session) => {
  if (!session) { state.me = null; $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); $('#who').classList.add('hidden'); return; }
  const { data: isTeam } = await sb.rpc('is_team_member');
  if (!isTeam) { toast('This account is not on the BioMatch team.', true); await sb.auth.signOut(); return; }
  state.me = session.user;
  state.isAdmin = (await sb.rpc('is_team_admin')).data === true;
  state.canPublishOwn = (await sb.rpc('can_publish_own')).data === true;
  $('#whoName').textContent = session.user.email;
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#who').classList.remove('hidden');
  resetIdle(); await loadAll();
});

// ---------- data ----------
async function loadAll() {
  const [items, team, crawl, settings, digest] = await Promise.all([
    sb.from('opportunities').select('*').order('deadline', { ascending:true, nullsFirst:false }).limit(1000),
    sb.from('team_members').select('user_id,email,display_name'),
    sb.from('crawl_runs').select('*').order('started_at', { ascending:false }).limit(1),
    sb.from('app_settings').select('key,value'),
    sb.from('digest_runs').select('*').order('slot', { ascending:false }).limit(1),
  ]);
  if (items.error) return toast(friendly(items.error), true);
  state.items = items.data;
  state.team = new Map((team.data || []).map((m) => [m.user_id, m.display_name || m.email]));
  state.settings = Object.fromEntries((settings.data || []).map((r) => [r.key, r.value]));
  renderStats(crawl.data?.[0], digest.data?.[0]);
  render();
}
async function rpc(fn, args, okMsg) {
  const { error } = await sb.rpc(fn, args);
  if (error) { toast(friendly(error), true); return false; }
  if (okMsg) toast(okMsg);
  await loadAll(); return true;
}
async function releaseMine() {
  if (!state.me) return;
  const mine = state.items.filter((o) => o.claimed_by === state.me.id);
  await Promise.all(mine.map((o) => sb.rpc('release_claim', { p_id:o.id })));
}
// keep my claims alive while I am active (heartbeat)
setInterval(async () => {
  if (!state.me || document.hidden) return;
  const mine = state.items.filter((o) => o.claimed_by === state.me.id && ['draft','needs_review','verified'].includes(o.status));
  for (const o of mine) await sb.rpc('claim_opportunity', { p_id:o.id });
}, 5 * 60 * 1000);
addEventListener('pagehide', () => { releaseMine(); });

// ---------- render ----------
function renderStats(crawl, digest) {
  const by = (s) => state.items.filter((o) => s.includes(o.status)).length;
  $('#stats').innerHTML = `
    <span><b>${by(['draft','needs_review'])}</b> waiting for review</span>
    <span><b>${by(['verified'])}</b> verified, not yet published</span>
    <span><b>${by(['published'])}</b> live</span>
    <span>Last search: ${crawl ? esc(new Date(crawl.started_at).toLocaleString()) + ` (${crawl.inserted} new)` : '—'}</span>
    <span>Last digest: ${digest ? esc(new Date(digest.slot).toLocaleString()) + ` · ${digest.sent} sent · ${esc(digest.status)}` : '—'}</span>`;
}

function render() {
  $('#tabs').innerHTML = TABS.filter((t) => !t.adminOnly || state.isAdmin).map((t) => {
    const n = t.statuses.length ? state.items.filter((o) => t.statuses.includes(o.status)).length : '';
    return `<button role="tab" data-tab="${t.id}" aria-selected="${state.tab === t.id}">${esc(t.label)}${n !== '' ? `<span class="count">${n}</span>` : ''}</button>`;
  }).join('');
  if (state.tab === 'add') {
    $('#list').innerHTML = `<div class="card meta">Adding several at once? <a href="${TEMPLATE_URL}" download>Download the Excel template</a>, fill in one opportunity per row and send it to an admin to import.</div>` + editForm({ status:'draft' }, true);
    return;
  }
  if (state.tab === 'import') { $('#list').innerHTML = importView(); return; }
  const tab = TABS.find((t) => t.id === state.tab);
  const rows = state.items.filter((o) => tab.statuses.includes(o.status));
  $('#list').innerHTML = rows.length ? rows.map(itemCard).join('') : `<div class="card meta">Nothing here right now.</div>`;
}

function diagnostics(lc, checkedAt) {
  if (!lc) return `<div class="diag warn">Automated link check has not run yet.</div>`;
  const bits = [];
  bits.push(lc.ok ? `<span class="ok">✔ HTTP ${esc(lc.status)}</span>` : `<span class="bad">✖ ${esc(lc.status ?? '')} ${esc(lc.error ?? '')}</span>`);
  bits.push(lc.https ? '<span class="ok">HTTPS</span>' : '<span class="bad">not HTTPS</span>');
  bits.push(lc.trusted_domain ? '<span class="ok">trusted domain</span>' : '<span class="warn">domain not on trusted list — check carefully</span>');
  if (lc.redirects?.length) bits.push(`${lc.redirects.length} redirect(s)`);
  if (lc.domain_changed) bits.push(`<span class="warn">redirects to another domain${lc.final_trusted_domain ? ' (trusted)' : ''}</span>`);
  if (lc.mentions_closed) bits.push('<span class="bad">page text says applications are closed</span>');
  if (lc.deadline_year_found === false) bits.push('<span class="warn">deadline year not found on page</span>');
  if (typeof lc.title_match === 'number') bits.push(`title words on page: ${Math.round(lc.title_match * 100)}%`);
  const final = lc.final_url && lc.final_url !== lc.url ? `<div class="url">Final URL: ${esc(lc.final_url)}</div>` : '';
  const pt = lc.page_title ? `<div>Page title: “${esc(lc.page_title)}”</div>` : '';
  return `<div class="diag"><div>${bits.join(' · ')}</div>${pt}${final}<div class="meta">Checked ${esc(checkedAt ? new Date(checkedAt).toLocaleString() : '')}</div></div>`;
}

function itemCard(o) {
  const left = daysLeft(o.deadline);
  const url = safeUrl(o.url);
  const claimedByOther = o.claimed_by && o.claimed_by !== state.me.id && (Date.now() - Date.parse(o.claimed_at)) < 20 * 60 * 1000;
  const openedByMe = o.link_opened_at && o.link_opened_by === state.me.id;
  const lcFailed = o.link_check && !o.link_check.ok;

  let actions = '';
  if (['draft','needs_review'].includes(o.status)) {
    actions = `
      <button class="primary" data-act="open" data-id="${o.id}" ${!url || claimedByOther ? 'disabled' : ''}>1 · Open &amp; Inspect Link</button>
      ${openedByMe ? `<span class="step-done">✔ opened ${esc(new Date(o.link_opened_at).toLocaleTimeString())}</span>` : ''}
      <button class="primary" data-act="check" data-id="${o.id}" ${!openedByMe ? 'disabled title="Open the link first"' : ''}>2 · Verify Link</button>
      <button data-act="edit" data-id="${o.id}">Edit</button>
      <button class="danger" data-act="reject" data-id="${o.id}">Reject</button>`;
  } else if (o.status === 'verified') {
    actions = `<span class="step-done">✔ verified by ${esc(state.team.get(o.verified_by) || 'team')}</span>
      ${publishControl(o)}
      <button data-act="edit" data-id="${o.id}">Edit</button>
      <button class="danger" data-act="reject" data-id="${o.id}">Reject</button>`;
  } else if (o.status === 'published') {
    actions = `<span class="step-done">Live since ${esc(new Date(o.published_at).toLocaleDateString())} · published by ${esc(state.team.get(o.published_by) || 'team')}</span>
      <a href="${esc(url || '#')}" target="_blank" rel="noopener noreferrer">View</a>
      <button data-act="edit" data-id="${o.id}">Edit (sends back to review)</button>
      <button class="danger" data-act="unpublish" data-id="${o.id}">Take down</button>`;
  }

  const checklist = state.checking === o.id ? `
    <div class="diag checks">
      <b>Verification checklist</b>
      <label><input type="checkbox" name="domain_authentic"> The page is on the provider's official domain (not a mirror, blog or aggregator).</label>
      <label><input type="checkbox" name="deadline_confirmed"> The deadline shown here (${esc(o.deadline || 'not set')}) matches the official page and the call is open.</label>
      <label><input type="checkbox" name="details_match"> Title, type, eligibility and career stages match the official call.</label>
      ${lcFailed ? `<label><input type="checkbox" name="override_failed_diagnostics"> The automated check failed, but the page loads correctly for me.</label>` : ''}
      <div class="steps"><button class="primary" data-act="verify" data-id="${o.id}">Confirm verification</button><button data-act="cancel">Cancel</button></div>
    </div>` : '';

  const rejectBox = state.rejecting === o.id ? `
    <div class="diag"><label for="rej-${o.id}">Reason (kept for the team)</label><textarea id="rej-${o.id}" rows="2"></textarea>
    <div class="steps"><button class="danger" data-act="reject-confirm" data-id="${o.id}">Reject item</button><button data-act="cancel">Cancel</button></div></div>` : '';

  return `<article class="card" id="o-${o.id}">
    <div class="meta">${esc(o.opportunity_type)} · ${esc(o.provider || o.source_domain || '')} · ${o.origin === 'manual' ? 'added manually' : 'found by weekly search'}${o.status === 'needs_review' ? ' · <span class="warn">needs re-review</span>' : ''}</div>
    <div class="title">${esc(o.title)}</div>
    <div class="meta">Deadline: <b>${esc(o.deadline || 'not set')}</b>${left !== null ? ` (${left} days left)` : ''}${o.location ? ` · ${esc(o.location)}` : ''}${o.funding_note ? ` · ${esc(o.funding_note)}` : ''}</div>
    <div class="chips">${(o.disciplines||[]).map((d) => `<span>${esc(d)}</span>`).join('')}${(o.career_stages||[]).map((d) => `<span>${esc(d)}</span>`).join('')}</div>
    ${o.eligibility ? `<div class="meta">Eligibility: ${esc(o.eligibility)}</div>` : ''}
    <div class="url">${esc(o.url)}</div>
    ${o.reviewed_note ? `<div class="meta warn">Note: ${esc(o.reviewed_note)}</div>` : ''}
    ${claimedByOther ? `<div class="claimed">Being reviewed by ${esc(state.team.get(o.claimed_by) || 'a colleague')}</div>` : ''}
    ${['draft','needs_review','verified','published'].includes(o.status) ? diagnostics(o.link_check, o.link_checked_at) : ''}
    <div class="steps">${actions}</div>
    ${checklist}${rejectBox}
    ${state.editing === o.id ? editForm(o, false) : ''}
  </article>`;
}

function multi(name, options, selected) {
  return `<div class="multi">${options.map((v) => `<label><input type="checkbox" name="${name}" value="${esc(v)}" ${selected.includes(v) ? 'checked' : ''}>${esc(v)}</label>`).join('')}</div>`;
}
function editForm(o, isNew) {
  return `<form class="card" data-form="${isNew ? 'new' : o.id}" style="margin-top:10px">
    ${isNew ? '<h3 style="margin-top:0">Add an opportunity manually</h3><p class="meta">It goes into the review queue like any other draft.</p>' : '<b>Edit details</b> <span class="meta">Changing the URL, title, deadline or eligibility clears verification.</span>'}
    <div class="grid">
      <div><label>Title</label><input name="title" required maxlength="300" value="${esc(o.title)}"></div>
      <div><label>Provider</label><input name="provider" value="${esc(o.provider)}"></div>
      <div><label>Official URL</label><input name="url" type="url" required value="${esc(o.url)}"></div>
      <div><label>Type</label><select name="opportunity_type">${OPPORTUNITY_TYPES.map((t) => `<option ${o.opportunity_type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      <div><label>Deadline</label><input name="deadline" type="date" value="${esc(o.deadline)}"></div>
      <div><label>Location</label><input name="location" value="${esc(o.location)}"></div>
      <div><label>Funding</label><input name="funding_note" value="${esc(o.funding_note)}"></div>
    </div>
    <label>Eligibility</label><textarea name="eligibility" rows="2">${esc(o.eligibility)}</textarea>
    <label>Description</label><textarea name="description" rows="3">${esc(o.description)}</textarea>
    <label>Disciplines</label>${multi('disciplines', [ALL_DISCIPLINES, ...DISCIPLINES], o.disciplines || [])}
    <label>Career stages (none ticked = all)</label>${multi('career_stages', CAREER_STAGES, o.career_stages || [])}
    <div class="steps"><button class="primary" type="submit">${isNew ? 'Add to review queue' : 'Save changes'}</button>${isNew ? '' : '<button type="button" data-act="cancel">Cancel</button>'}</div>
  </form>`;
}

// Final approval: the database enforces these rules; the portal just explains them.
function publishControl(o) {
  const s = state.settings || {};
  if (s.publish_requires_admin === true && !state.isAdmin) {
    return `<span class="claimed">Waiting for an admin's final approval</span>`;
  }
  if (s.require_second_reviewer === true && o.verified_by === state.me.id && !state.canPublishOwn) {
    return `<span class="claimed">You verified this. Another ${s.publish_requires_admin === true ? 'admin' : 'team member'} gives final approval.</span>`;
  }
  return `<button class="primary" data-act="publish" data-id="${o.id}">3 · Final approval &amp; Publish</button>`;
}

// ---------- Excel import (admins) ----------
function importView() {
  const p = state.importPreview, res = state.importResult;
  let html = `<section class="card">
    <h3 style="margin-top:0">Import opportunities from Excel</h3>
    <p class="meta">1. <a href="${TEMPLATE_URL}" download>Download the template</a> and share it with the team. Compulsory columns are marked with an asterisk (*).<br>
    2. Choose a filled-in file below and check the preview.<br>
    3. Import. Rows become drafts in <b>Needs review</b> and still have to be opened, verified and published.</p>
    <label for="importFile">Filled-in template (.xlsx)</label>
    <input type="file" id="importFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
  </section>`;
  if (res) {
    const c = (k) => res.results.filter((r) => r.result === k).length;
    const issues = res.results.filter((r) => r.result !== 'inserted');
    html += `<section class="card"><h3 style="margin-top:0">Imported from ${esc(res.fileName)}</h3>
      <p><span class="ok"><b>${c('inserted')}</b> added to Needs review</span> · ${c('duplicate')} already in BioMatch · <span class="${c('error') ? 'bad' : ''}">${c('error')} with problems</span></p>
      ${issues.length ? `<table class="imp"><thead><tr><th>Row</th><th>Result</th></tr></thead><tbody>${issues.map((r) => `<tr><td>${esc(r.row)}</td><td>${esc(r.message || r.result)}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="steps"><button class="primary" data-act="goto-review">Go to Needs review</button><button data-act="import-reset">Import another file</button></div></section>`;
  } else if (p) {
    const ok = p.rows.filter((r) => !r.errors.length);
    html += `<section class="card"><h3 style="margin-top:0">Preview: ${esc(p.fileName)}</h3>
      <p>${p.rows.length} row${p.rows.length === 1 ? '' : 's'} found · <span class="ok">${ok.length} ready</span> · <span class="${ok.length < p.rows.length ? 'bad' : ''}">${p.rows.length - ok.length} with problems (left out)</span></p>
      <table class="imp"><thead><tr><th>Row</th><th>Title</th><th>Institution</th><th>Deadline</th><th>Check</th></tr></thead><tbody>
      ${p.rows.map((r) => `<tr class="${r.errors.length ? 'row-bad' : ''}"><td>${r.row}</td><td>${esc(r.data.title)}</td><td>${esc(r.data.provider)}</td><td>${esc(r.data.deadline)}</td>
        <td>${r.errors.length ? `<span class="bad">${esc(r.errors.join('; '))}</span>` : '<span class="ok">Ready</span>'}</td></tr>`).join('')}
      </tbody></table>
      <p class="meta">Fix rows with problems in the file and import it again; rows already added will be skipped as duplicates.</p>
      <div class="steps"><button class="primary" data-act="import-run" ${ok.length && !state.importing ? '' : 'disabled'}>${state.importing ? 'Importing…' : `Import ${ok.length} row${ok.length === 1 ? '' : 's'}`}</button><button data-act="import-reset">Choose another file</button></div></section>`;
  }
  return html;
}

$('#list').addEventListener('change', async (e) => {
  if (e.target.id !== 'importFile' || !e.target.files?.[0]) return;
  const file = e.target.files[0];
  if (file.size > 5 * 1024 * 1024) return toast('That file is larger than 5 MB. Use the BioMatch template.', true);
  try {
    const parsed = await parseTemplate(await file.arrayBuffer());
    if (!parsed.rows.length) return toast('No filled-in rows were found on the Opportunities sheet.', true);
    if (parsed.rows.length > 500) return toast('Import at most 500 rows at a time.', true);
    state.importPreview = { fileName: file.name, rows: parsed.rows }; state.importResult = null;
    render();
  } catch (err) { toast(err.message || 'This file could not be read.', true); }
});

async function runImport() {
  const p = state.importPreview; if (!p || state.importing) return;
  const rows = p.rows.filter((r) => !r.errors.length).map((r) => r.data);
  state.importing = true; render();
  const { data, error } = await sb.rpc('import_drafts', { p_rows: rows, p_source: p.fileName });
  state.importing = false;
  if (error) { render(); return toast(friendly(error), true); }
  const skipped = p.rows.filter((r) => r.errors.length).map((r) => ({ row: r.row, result: 'error', message: r.errors.join('; ') }));
  state.importResult = { fileName: p.fileName, results: [...data, ...skipped].sort((a, b) => a.row - b.row) };
  state.importPreview = null;
  toast(`${data.filter((r) => r.result === 'inserted').length} opportunities added to Needs review`);
  await loadAll();
}

// ---------- events (delegated; no inline handlers) ----------
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  state.tab = b.dataset.tab; state.editing = state.checking = state.rejecting = null; render();
});

$('#list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const id = b.dataset.id; const o = state.items.find((x) => x.id === id);
  switch (b.dataset.act) {
    case 'open': {
      const url = safeUrl(o.url); if (!url) return toast('This URL is not valid', true);
      window.open(url, '_blank', 'noopener,noreferrer');
      await rpc('record_link_opened', { p_id:id }, 'Link opened — inspect the page, then click Verify Link');
      break;
    }
    case 'check': state.checking = id; state.rejecting = null; render(); break;
    case 'verify': {
      const box = b.closest('.checks');
      const checks = Object.fromEntries([...box.querySelectorAll('input[type=checkbox]')].map((i) => [i.name, i.checked]));
      if (await rpc('verify_opportunity', { p_id:id, p_checks:checks }, 'Verified ✔ — ready to publish')) state.checking = null;
      break;
    }
    case 'publish': await rpc('publish_opportunity', { p_id:id }, 'Published — it will be in the next Tue/Fri digest'); break;
    case 'reject': state.rejecting = id; state.checking = null; render(); break;
    case 'reject-confirm': {
      const note = document.getElementById(`rej-${id}`).value.trim() || null;
      if (await rpc('reject_opportunity', { p_id:id, p_note:note }, 'Rejected')) state.rejecting = null;
      break;
    }
    case 'unpublish': await rpc('unpublish_opportunity', { p_id:id, p_note:'Taken down by reviewer' }, 'Taken down — moved to Needs review'); break;
    case 'edit': state.editing = id; render(); break;
    case 'cancel': state.editing = state.checking = state.rejecting = null; render(); break;
    case 'import-run': await runImport(); break;
    case 'import-reset': state.importPreview = state.importResult = null; render(); break;
    case 'goto-review': state.importResult = null; state.tab = 'review'; render(); break;
  }
});

$('#list').addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  const fd = new FormData(f);
  const url = safeUrl(fd.get('url')); if (!url) return toast('Enter a full https:// URL', true);
  const row = {
    title: fd.get('title').trim(), provider: fd.get('provider').trim() || null, url,
    opportunity_type: fd.get('opportunity_type'), deadline: fd.get('deadline') || null,
    location: fd.get('location').trim() || null, funding_note: fd.get('funding_note').trim() || null,
    eligibility: fd.get('eligibility').trim() || null, description: fd.get('description').trim() || null,
    disciplines: fd.getAll('disciplines'), career_stages: fd.getAll('career_stages'),
  };
  if (!row.disciplines.length) return toast('Tick at least one discipline', true);
  const same = (state.items || []).find((o) => o.id !== f.dataset.form && urlKey(o.url) === urlKey(url));
  if (same) return toast(`This link is already in BioMatch: "${same.title}" (${STATUS_WORDS[same.status] || same.status}). Open that one instead of adding it again.`, true);
  const res = f.dataset.form === 'new'
    ? await sb.from('opportunities').insert({ ...row, origin:'manual' })
    : await sb.from('opportunities').update(row).eq('id', f.dataset.form);
  if (res.error) return toast(friendly(res.error), true);
  toast(f.dataset.form === 'new' ? 'Added to the review queue' : 'Saved');
  state.editing = null; if (f.dataset.form === 'new') state.tab = 'review';
  await loadAll();
});
