// BioMatch student page. Data comes from the live database (web/biomatch-api.js);
// before web/config.js is filled in, the page runs in preview mode with sample data.
import * as API from './biomatch-api.js';
import * as SITE from './config.js';
const { SUPABASE_URL } = SITE;
import { DISCIPLINES, ALL_DISCIPLINES, CAREER_STAGES, OPPORTUNITY_TYPES, REGIONS, CONSENT_VERSION } from './shared/taxonomy.js';

const VERSION = 'v0.23';
const DEMO = !SUPABASE_URL || SUPABASE_URL.includes('YOUR-PROJECT-REF');
// Starting choices for each kind of subscriber; institutions usually serve every stage.
const DEFAULTS = {
  individual: { stages: ['Undergraduate', 'Masters'], types: ['Full Scholarship', 'Research Internship'] },
  institution: { stages: [...CAREER_STAGES], types: [...OPPORTUNITY_TYPES] },
};
const SAVED_KEY = 'biomatch_saved_ids';
const ICONS = 'assets/icons.svg';

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const safeUrl = (u) => { try { const x = new URL(u); return ['https:', 'http:'].includes(x.protocol) ? x.toString() : null; } catch { return null; } };
const icon = (name, cls = 'w-4 h-4', extra = '') => `<svg class="i ${cls} ${extra}" aria-hidden="true"><use href="${ICONS}#${name}"/></svg>`;
const todayISO = () => new Date().toISOString().slice(0, 10);
const daysLeft = (d) => Math.round((Date.parse(d) - Date.parse(todayISO())) / 86400000);
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const fmtShort = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const show = (el, display = 'block') => { el.classList.remove('hidden'); if (display !== 'block') el.classList.add(display); };
const hide = (el, display) => { el.classList.add('hidden'); if (display) el.classList.remove(display); };

const storage = {
  get() { try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); } catch { return []; } },
  set(v) { try { localStorage.setItem(SAVED_KEY, JSON.stringify(v)); } catch { /* private mode: keep in memory only */ } },
};

// ---------- state ----------
const state = {
  items: [],
  saved: storage.get(),
  filter: { discipline: 'All Disciplines', status: 'all', keyword: '' },
  subscriberType: 'individual',
  stages: [...DEFAULTS.individual.stages],
  types: [...DEFAULTS.individual.types],
  detailId: null,
  session: null,          // returning-subscriber session after the 6-digit code
  lookupEmail: '',
};

let toastTimer;
function toast(msg, isError = false) {
  $('toastContainer').innerHTML = `<div class="pointer-events-auto max-w-md px-4 py-3 text-sm text-white ${isError ? 'bg-[#B42318]' : 'bg-navy'}">${esc(msg)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toastContainer').innerHTML = ''; }, isError ? 7000 : 4000);
}

// ---------- normalise API rows to the page's shape ----------
function toCard(o) {
  const disciplines = o.disciplines?.length ? o.disciplines : [ALL_DISCIPLINES];
  return {
    id: o.id, title: o.title, host: o.provider || '', location: o.location || 'See official page',
    disciplines, discipline: disciplines.join(' · '), fundingType: o.opportunity_type,
    careerStages: o.career_stages?.length ? o.career_stages : ['All career stages'],
    deadline: o.deadline, daysLeft: daysLeft(o.deadline), deadlineDate: fmtDate(o.deadline),
    url: safeUrl(o.url), summary: o.description || o.funding_note || '', eligibility: o.eligibility || '',
    fundingNote: o.funding_note || '', publishedAt: o.published_at,
  };
}

// ---------- static form setup ----------
function fillSelect(el, values, { placeholder } = {}) {
  el.innerHTML = (placeholder ? `<option value="">${esc(placeholder)}</option>` : '')
    + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
}
function setupStatic() {
  document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = VERSION; });
  document.querySelectorAll('[data-consent-version]').forEach((el) => { el.textContent = CONSENT_VERSION; });
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });
  fillSelect($('subRegion'), REGIONS, { placeholder: 'Select' });
  fillSelect($('subDiscipline'), DISCIPLINES, { placeholder: 'Select' });
  $('feedDisciplineFilter').innerHTML = `<option value="All Disciplines">All Life Science Disciplines</option>`
    + DISCIPLINES.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
  if (DEMO) show($('demoBanner'));
  // Sign-up stays closed until email sending is configured (SIGNUPS_OPEN in config.js).
  if (!DEMO && SITE.SIGNUPS_OPEN !== true) {
    hide($('studentSubscriptionForm')); hide($('manage')); hide($('alertsIntro')); show($('alertsClosed'));
  }
}

function renderPills() {
  const box = (group, v, on) => `<button type="button" role="checkbox" aria-checked="${on}" data-action="${group}" data-value="${esc(v)}"
    class="flex items-center gap-2 py-1 text-left text-[15px] text-ink">
    <span class="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[3px] border ${on ? 'border-navy bg-navy text-white' : 'border-[#9AA5B4] bg-white'}">${on ? icon('check', 'h-3 w-3', '[stroke-width:3]') : ''}</span>${esc(v)}</button>`;
  $('careerStageCheckboxes').innerHTML = CAREER_STAGES.map((v) => box('stage', v, state.stages.includes(v))).join('');
  $('fundingTypeCheckboxes').innerHTML = OPPORTUNITY_TYPES.map((v) => box('type', v, state.types.includes(v))).join('');
}

// ---------- closing soon ----------
const checkedLine = (o) => `<span class="inline-flex items-center gap-1.5 text-verified">${icon('check', 'h-3.5 w-3.5', 'text-mark [stroke-width:3]')}Checked by a reviewer, ${esc(fmtShort(o.publishedAt))}</span>`;
const daysLabel = (n) => (n === 0 ? 'today' : n === 1 ? 'day' : 'days');

function renderHero() {
  const soon = [...state.items].sort((a, b) => a.deadline.localeCompare(b.deadline)).slice(0, 4);
  $('heroAuditFeedList').innerHTML = soon.length ? soon.map((o) => `
    <li class="border-b border-line">
      <button type="button" data-action="detail" data-id="${esc(o.id)}" class="group grid w-full grid-cols-[4rem_1fr] gap-4 py-4 text-left">
        <span class="text-right leading-none"><span class="num block font-serif text-[2rem] font-semibold ${o.daysLeft <= 7 ? 'text-soon' : 'text-navy'}">${o.daysLeft === 0 ? '0' : o.daysLeft}</span><span class="text-xs text-muted">${daysLabel(o.daysLeft)}</span></span>
        <span><span class="block font-serif text-[17px] font-semibold leading-snug text-navy group-hover:underline">${esc(o.title)}</span>
          <span class="mt-0.5 block text-sm text-muted">${esc([o.host, o.location].filter(Boolean).join(', '))}</span></span>
      </button>
    </li>`).join('')
    : `<li class="py-4 text-sm text-muted">No open opportunities at the moment.</li>`;
  $('openCount').textContent = state.items.length || '';
}

// ---------- feed ----------
function renderStatusPills() {
  document.querySelectorAll('.status-pill').forEach((b) => {
    const on = state.filter.status === b.dataset.status;
    b.classList.toggle('border-navy', on); b.classList.toggle('text-navy', on); b.classList.toggle('font-semibold', on);
    b.classList.toggle('border-transparent', !on); b.classList.toggle('text-muted', !on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function filtered() {
  const { discipline, status, keyword } = state.filter;
  const kw = keyword.trim().toLowerCase();
  return state.items.filter((o) => {
    if (discipline !== 'All Disciplines' && !o.disciplines.includes(discipline) && !o.disciplines.includes(ALL_DISCIPLINES)) return false;
    if (status === 'closing' && o.daysLeft > 7) return false;
    if (status === 'saved' && !state.saved.includes(o.id)) return false;
    if (kw && !`${o.title} ${o.host} ${o.location} ${o.discipline} ${o.fundingType} ${o.summary}`.toLowerCase().includes(kw)) return false;
    return true;
  }).sort((a, b) => a.deadline.localeCompare(b.deadline));
}

function renderChips() {
  const bar = $('activeFilterChipsBar');
  const chips = [];
  if (state.filter.discipline !== 'All Disciplines') chips.push(['discipline', state.filter.discipline]);
  if (state.filter.keyword.trim()) chips.push(['keyword', `“${state.filter.keyword.trim()}”`]);
  if (!chips.length) { hide(bar, 'flex'); bar.innerHTML = ''; return; }
  bar.innerHTML = `<span class="text-muted">Filtered by</span>` + chips.map(([k, label]) => `<button type="button" data-action="clear-filter" data-filter="${k}" aria-label="Remove filter ${esc(label)}" class="inline-flex items-center gap-1 border border-line px-2 py-0.5 text-ink hover:border-navy">${esc(label)}${icon('x', 'h-3 w-3')}</button>`).join('');
  show(bar, 'flex');
}

function renderFeed() {
  $('savedCountPill').textContent = state.saved.length;
  renderStatusPills(); renderChips();
  const rows = filtered();
  $('feedResultsCounter').textContent = state.items.length ? `${rows.length} of ${state.items.length}` : '';
  const list = $('verifiedOpportunityList');
  if (!rows.length) {
    const msg = !state.items.length ? 'There are no open opportunities at the moment. New listings are added each week.'
      : state.filter.status === 'saved' ? 'You have not saved any opportunities on this device.'
      : 'No opportunities match these filters.';
    list.innerHTML = `<li class="py-10 text-muted">${msg}${state.items.length ? ` <button type="button" data-action="reset-filters" class="text-teal underline underline-offset-2">Clear filters</button>` : ''}</li>`;
    return;
  }
  list.innerHTML = rows.map((o) => {
    const saved = state.saved.includes(o.id);
    return `<li class="border-b border-line">
      <article class="grid grid-cols-[3.5rem_1fr_auto] gap-x-4 py-6 sm:grid-cols-[4.5rem_1fr_auto]">
        <div class="text-right leading-none">
          <span class="num block font-serif text-[2.25rem] font-semibold ${o.daysLeft <= 7 ? 'text-soon' : 'text-navy'}">${o.daysLeft}</span>
          <span class="text-xs text-muted">${daysLabel(o.daysLeft)} left</span>
        </div>
        <div class="min-w-0">
          <h3 class="text-[19px] leading-snug"><button type="button" data-action="detail" data-id="${esc(o.id)}" class="text-left hover:underline">${esc(o.title)}</button></h3>
          <p class="mt-1 text-[15px] text-ink">${esc([o.host, o.location].filter(Boolean).join(', '))}</p>
          <p class="mt-1 text-sm text-muted">${esc(o.fundingType)}. ${esc(o.discipline)}. ${esc(o.careerStages.join(', '))}.</p>
          <p class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span class="num text-ink">Deadline ${esc(o.deadlineDate)}</span>${checkedLine(o)}</p>
        </div>
        <button type="button" data-action="bookmark" data-id="${esc(o.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved' : 'Save'}: ${esc(o.title)}" class="-mr-2 self-start p-2 ${saved ? 'text-navy' : 'text-[#9AA5B4] hover:text-navy'}">
          ${icon('bookmark', 'h-5 w-5', saved ? 'filled' : '')}</button>
      </article>
    </li>`;
  }).join('');
}

function setDiscipline(v, { fromForm = false } = {}) {
  state.filter.discipline = !v || v === ALL_DISCIPLINES ? 'All Disciplines' : v;
  $('feedDisciplineFilter').value = state.filter.discipline;
  if (!fromForm && DISCIPLINES.includes(v)) $('subDiscipline').value = v;
  renderFeed();
}

// ---------- bookmarks, copy ----------
function toggleBookmark(id) {
  const had = state.saved.includes(id);
  state.saved = had ? state.saved.filter((x) => x !== id) : [...state.saved, id];
  storage.set(state.saved);
  toast(had ? 'Removed from saved.' : 'Saved on this device.');
  renderFeed();
  if (state.detailId === id) renderDetailSaveButton();
}
async function copyText(text) {
  if (!text) return toast('This link is not available.', true);
  try { await navigator.clipboard.writeText(text); toast('Link copied.'); }
  catch { window.prompt('Copy this link:', text); }
}

// ---------- modals ----------
let lastFocus = null;
function openModal(id) {
  lastFocus = document.activeElement;
  const m = $(id); show(m, 'flex');
  m.querySelector('[data-action="close-modal"]')?.focus();
}
function closeModals() {
  ['opportunityDetailModal', 'privacyModal', 'versionModal'].forEach((id) => hide($(id), 'flex'));
  state.detailId = null;
  lastFocus?.focus?.();
}
function renderDetailSaveButton() {
  const saved = state.saved.includes(state.detailId);
  $('detailModalSaveBtn').innerHTML = `${icon('bookmark', 'h-4 w-4', saved ? 'filled' : '')}<span>${saved ? 'Saved' : 'Save'}</span>`;
}
function openDetail(id) {
  const o = state.items.find((x) => x.id === id); if (!o) return;
  state.detailId = id;
  $('detailModalType').textContent = `${o.fundingType}, ${o.discipline}`;
  $('detailModalTitle').textContent = o.title;
  $('detailModalHost').textContent = o.host;
  $('detailModalDiscipline').textContent = o.discipline;
  $('detailModalDeadline').textContent = `${o.deadlineDate} (${o.daysLeft} ${daysLabel(o.daysLeft)} left)`;
  $('detailModalLocation').textContent = o.location;
  $('detailModalAudit').innerHTML = checkedLine(o);
  $('detailModalSummary').textContent = [o.summary, o.fundingNote && o.fundingNote !== o.summary ? `Funding: ${o.fundingNote}` : ''].filter(Boolean).join(' ');
  $('detailModalEligibility').textContent = o.eligibility ? `Eligibility: ${o.eligibility}` : '';
  $('detailModalTags').textContent = o.careerStages.join(', ');
  $('detailModalUrlText').textContent = o.url || 'Link unavailable';
  const a = $('detailModalApplyLink');
  if (o.url) { a.href = o.url; a.classList.remove('pointer-events-none', 'opacity-50'); }
  else { a.removeAttribute('href'); a.classList.add('pointer-events-none', 'opacity-50'); }
  renderDetailSaveButton();
  openModal('opportunityDetailModal');
}

// ---------- registration ----------
function setSubscriberType(type, { keepChoices = false } = {}) {
  const prev = state.subscriberType;
  const institution = type === 'institution';
  state.subscriberType = type;
  document.querySelectorAll('input[name="subscriberType"]').forEach((r) => { r.checked = r.value === type; });
  $('institutionRow').classList.toggle('hidden', !institution);
  $('subFullNameLabel').textContent = institution ? 'Contact person' : 'Full name';
  const discipline = $('subDiscipline').value;
  fillSelect($('subDiscipline'), institution ? [ALL_DISCIPLINES, ...DISCIPLINES] : DISCIPLINES, { placeholder: 'Select' });
  $('subDiscipline').value = DISCIPLINES.includes(discipline) || institution ? discipline : '';
  // Move to the new starting choices only where the visitor has not changed the old ones.
  if (!keepChoices && prev !== type) {
    for (const key of ['stages', 'types']) {
      const was = DEFAULTS[prev][key];
      if (state[key].length === was.length && was.every((v) => state[key].includes(v))) state[key] = [...DEFAULTS[type][key]];
    }
  }
  renderPills();
}
function formError(msg) {
  const el = $('formError');
  if (!msg) { hide(el); el.textContent = ''; return; }
  el.textContent = msg; show(el); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function readForm() {
  const institution = state.subscriberType === 'institution';
  return {
    subscriber_type: state.subscriberType, institution_name: institution ? $('subInstitution').value.trim() : '',
    full_name: $('subFullName').value.trim(), email: $('subEmail').value.trim().toLowerCase(),
    phone: $('subPhone').value.trim(), whatsapp_opt_in: $('subWhatsapp').checked && Boolean($('subPhone').value.trim()),
    country: $('subCountry').value.trim(), region: $('subRegion').value, discipline: $('subDiscipline').value,
    career_stages: [...state.stages], opportunity_types: [...state.types],
  };
}
function validate(f, { requireConsent }) {
  const institution = f.subscriber_type === 'institution';
  if (institution && f.institution_name.length < 2) return 'Please enter the name of your institution.';
  if (!f.full_name) return institution ? 'Please enter the name of a contact person.' : 'Please enter your full name.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) return 'Please enter a valid email address.';
  if (f.phone && !/^\+?[0-9 ()-]{7,30}$/.test(f.phone)) return 'Phone number format looks wrong. Use digits, spaces and an optional +.';
  if (!f.country) return 'Please enter your country.';
  if (!f.region) return 'Please select your geographic region.';
  if (!f.discipline) return institution ? 'Please select a discipline, or All Life Sciences.' : 'Please select your primary life science discipline.';
  if (!f.career_stages.length) return 'Select at least one career stage.';
  if (!f.opportunity_types.length) return 'Select at least one opportunity type.';
  if (requireConsent && !$('subConsent').checked) return 'Agree to the privacy notice to subscribe.';
  return null;
}

async function onSubmit(e) {
  e.preventDefault();
  formError(null);
  const f = readForm();
  const err = validate(f, { requireConsent: !state.session });
  if (err) return formError(err);
  const btn = $('subscribeSubmit'); btn.disabled = true;
  try {
    if (state.session) {
      if (!DEMO) await API.updateProfile(state.session, f);
      $('subscriptionSuccessTitle').textContent = 'Changes saved';
      $('subscriptionSuccessSummary').textContent = 'They apply from the next alert.';
      toast('Changes saved.');
    } else {
      const res = DEMO ? { message: 'Preview mode: no email was sent.' } : await API.subscribe({ ...f, consent: $('subConsent').checked, website: $('subWebsite').value });
      $('subscriptionSuccessTitle').textContent = 'Confirm your email';
      $('subscriptionSuccessSummary').textContent = `We sent a confirmation link to ${f.email}. Alerts start after you confirm. If it does not arrive, check your spam folder.${DEMO ? ' (Preview: no email was sent.)' : ''}`;
      void res;
    }
    show($('subscriptionSuccessBox'));
    setDiscipline(f.discipline);
  } catch (ex) {
    formError(ex.message);
  } finally { btn.disabled = false; }
}

// ---------- returning subscriber (6-digit code) ----------
function lookupStep(step) {
  ['lookupStepEmail', 'lookupStepCode', 'lookupStepLoaded'].forEach((id) => hide($(id)));
  show($({ email: 'lookupStepEmail', code: 'lookupStepCode', loaded: 'lookupStepLoaded' }[step]));
}
function toggleLookup(forceOpen) {
  const box = $('subscriberLookupBox');
  const open = forceOpen ?? box.classList.contains('hidden');
  box.classList.toggle('hidden', !open);
  $('lookupChevron').classList.toggle('rotate-180', open);
  document.querySelector('[data-action="lookup-toggle"]').setAttribute('aria-expanded', String(open));
}
async function sendCode() {
  const email = $('lookupEmailInput').value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Enter the email address you registered with.', true);
  try {
    if (!DEMO) await API.requestCode(email);
    state.lookupEmail = email;
    lookupStep('code'); $('lookupCodeInput').focus();
    if (DEMO) toast('Preview: use code 123456.');
  } catch (ex) { toast(ex.message, true); }
}
async function verifyCode() {
  const code = $('lookupCodeInput').value.trim();
  if (!/^\d{6}$/.test(code)) return toast('Enter the 6-digit code from your email.', true);
  try {
    const { session, profile } = DEMO
      ? (code === '123456' ? { session: 'demo', profile: { email: state.lookupEmail, full_name: 'Amina Okonkwo', country: 'Nigeria', region: 'West Africa', discipline: 'Microbiology', career_stages: ['Undergraduate', 'Masters'], opportunity_types: ['Research Internship', 'Full Scholarship'], phone: '', whatsapp_opt_in: false } } : (() => { throw new Error('That code is not valid or has expired.'); })())
      : await API.verifyCode(state.lookupEmail, code);
    state.session = session;
    setSubscriberType(profile.subscriber_type === 'institution' ? 'institution' : 'individual', { keepChoices: true });
    $('subInstitution').value = profile.institution_name || '';
    $('subFullName').value = profile.full_name || '';
    $('subEmail').value = profile.email; $('subEmail').readOnly = true;
    $('subPhone').value = profile.phone || ''; $('subWhatsapp').checked = Boolean(profile.whatsapp_opt_in);
    $('subCountry').value = profile.country || ''; $('subRegion').value = profile.region || '';
    $('subDiscipline').value = profile.discipline || '';
    state.stages = profile.career_stages?.length ? [...profile.career_stages] : state.stages;
    state.types = profile.opportunity_types?.length ? [...profile.opportunity_types] : [...OPPORTUNITY_TYPES];
    renderPills(); syncWhatsapp();
    hide($('consentRow'), 'flex');
    $('subscribeSubmitLabel').textContent = 'Save changes';
    lookupStep('loaded'); hide($('subscriptionSuccessBox'));
    setDiscipline(profile.discipline);
    
    // Session lasts 30 minutes server-side; reset the form when it ends.
    setTimeout(() => { if (state.session === session) { endEdit(); toast('Your session ended. Request a new code to edit again.'); } }, 30 * 60 * 1000);
  } catch (ex) { toast(ex.message, true); }
}
function endEdit() {
  state.session = null;
  $('studentSubscriptionForm').reset(); $('subEmail').readOnly = false;
  state.stages = [...DEFAULTS.individual.stages]; state.types = [...DEFAULTS.individual.types];
  setSubscriberType('individual', { keepChoices: true }); syncWhatsapp();
  show($('consentRow'), 'flex');
  $('subscribeSubmitLabel').textContent = 'Subscribe';
  $('lookupCodeInput').value = ''; lookupStep('email');
}
async function deleteData() {
  if (!state.session) return;
  // Two-click confirmation without a blocking browser dialog
  const btn = document.querySelector('[data-action="delete-data"]');
  if (btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.textContent = 'Select again to delete permanently';
    setTimeout(() => { btn.dataset.confirm = ''; btn.textContent = 'Unsubscribe and delete my data'; }, 6000);
    return;
  }
  try {
    const r = DEMO ? { message: 'Preview mode: nothing was deleted.' } : await API.deleteMyData(state.session);
    endEdit(); toggleLookup(false); toast(r.message);
  } catch (ex) { toast(ex.message, true); }
}

function syncWhatsapp() {
  const row = $('whatsappOptInRow');
  if ($('subPhone').value.trim()) show(row, 'flex'); else { hide(row, 'flex'); $('subWhatsapp').checked = false; }
}

// ---------- confirm / unsubscribe links ----------
function handleReturn() {
  const r = API.readReturnState();
  if (!r) return;
  const box = $('returnBanner');
  const banner = (tone, html) => {
    const tones = { ok: 'border-mark', warn: 'border-soon', err: 'border-[#B42318]' };
    box.className = `border-b border-line bg-surface`;
    box.innerHTML = `<div class="mx-auto flex max-w-page flex-wrap items-center gap-3 px-5 py-3 text-[15px]"><span class="border-l-[3px] ${tones[tone]} pl-3">${html}</span></div>`;
  };
  if (r.kind === 'subscription') {
    const msg = {
      confirmed: ['ok', 'Your subscription is confirmed. Alerts are sent on Tuesdays and Fridays at 08:00 WAT.'],
      expired: ['warn', 'This confirmation link has expired. Please subscribe again.'],
      invalid: ['err', 'This confirmation link is not valid. Please subscribe again.'],
      error: ['err', 'The link could not be processed. Try again later or write to contact@afribiolinks.com.'],
    }[r.state] || null;
    if (msg) banner(msg[0], esc(msg[1]));
  } else if (r.kind === 'unsubscribe') {
    banner('warn', 'Unsubscribe from BioMatch? This deletes your details.');
    box.firstElementChild.insertAdjacentHTML('beforeend', `<button type="button" data-action="unsub-confirm" class="btn border border-[#B42318] bg-white py-1.5 text-[#B42318]">Unsubscribe and delete</button>`);
    state.unsubscribe = r.confirm;
  }
  show(box);
  history.replaceState(null, '', location.pathname + location.hash); // clean tokens out of the address bar
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, id, value } = b.dataset;
  switch (action) {
    case 'detail': openDetail(id); break;
    case 'bookmark': toggleBookmark(id); break;
    case 'bookmark-detail': if (state.detailId) toggleBookmark(state.detailId); break;
    case 'copy': copyText(state.items.find((o) => o.id === id)?.url); break;
    case 'copy-detail': copyText(state.items.find((o) => o.id === state.detailId)?.url); break;
    case 'close-modal': closeModals(); break;
    case 'version': openModal('versionModal'); break;
    case 'privacy': openModal('privacyModal'); break;
    case 'status': state.filter.status = b.dataset.status; renderFeed(); break;
    case 'clear-filter':
      if (b.dataset.filter === 'discipline') setDiscipline('All Disciplines');
      if (b.dataset.filter === 'status') { state.filter.status = 'all'; renderFeed(); }
      if (b.dataset.filter === 'keyword') { state.filter.keyword = ''; $('feedKeywordInput').value = ''; renderFeed(); }
      break;
    case 'reset-filters':
      state.filter = { discipline: 'All Disciplines', status: 'all', keyword: '' };
      $('feedKeywordInput').value = ''; $('feedDisciplineFilter').value = 'All Disciplines'; renderFeed(); break;
    case 'stage': case 'type': {
      const key = action === 'stage' ? 'stages' : 'types';
      const list = state[key];
      if (list.includes(value)) { if (list.length > 1) state[key] = list.filter((x) => x !== value); }
      else state[key] = [...list, value];
      renderPills(); break;
    }
    case 'lookup-toggle': toggleLookup(); break;
    case 'send-code': sendCode(); break;
    case 'verify-code': verifyCode(); break;
    case 'lookup-restart': lookupStep('email'); break;
    case 'cancel-edit': endEdit(); toggleLookup(false); break;
    case 'delete-data': deleteData(); break;
    case 'unsub-confirm':
      try {
        const r = DEMO ? { message: 'Preview mode: nothing was deleted.' } : await state.unsubscribe();
        $('returnBanner').innerHTML = `<div class="mx-auto max-w-page px-5 py-3 text-[15px]">${esc(r.message || r.error || 'Done.')}</div>`;
      } catch { toast('Please try again later.', true); }
      break;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModals();
  if (e.key === 'Enter' && e.target.id === 'lookupEmailInput') { e.preventDefault(); sendCode(); }
  if (e.key === 'Enter' && e.target.id === 'lookupCodeInput') { e.preventDefault(); verifyCode(); }
});
['opportunityDetailModal', 'privacyModal', 'versionModal'].forEach((id) => {
  $(id).addEventListener('click', (e) => { if (e.target.id === id) closeModals(); }); // click on backdrop
});
$('studentSubscriptionForm').addEventListener('submit', onSubmit);
document.querySelectorAll('input[name="subscriberType"]').forEach((r) => {
  r.addEventListener('change', () => { formError(null); setSubscriberType(r.value); });
});
$('subDiscipline').addEventListener('change', (e) => setDiscipline(e.target.value, { fromForm: true }));
$('feedDisciplineFilter').addEventListener('change', (e) => setDiscipline(e.target.value));
$('feedKeywordInput').addEventListener('input', (e) => { state.filter.keyword = e.target.value; renderFeed(); });
$('subPhone').addEventListener('input', syncWhatsapp);

// ---------- start ----------
async function load() {
  try {
    const rows = DEMO ? (await import('./demo-data.js')).DEMO_OPPORTUNITIES : await API.fetchOpportunities();
    state.items = rows.filter((o) => o.deadline && daysLeft(o.deadline) >= 0).map(toCard);
    state.saved = state.saved.filter((id) => state.items.some((o) => o.id === id)); // drop expired bookmarks
    storage.set(state.saved);
  } catch {
    $('verifiedOpportunityList').innerHTML = '<li class="py-10 text-muted">Opportunities could not be loaded. Refresh the page to try again.</li>';
    $('heroAuditFeedList').innerHTML = '<li class="py-4 text-sm text-muted">Could not be loaded.</li>';
    return;
  }
  renderHero(); renderFeed();
}

setupStatic(); renderPills(); handleReturn(); renderStatusPills();
$('verifiedOpportunityList').innerHTML = '<li class="py-10 text-muted">Loading…</li>';
load();
if (location.hash === '#manage') { toggleLookup(true); }
