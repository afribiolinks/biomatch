// Afribiolink Team Tracker. The database enforces who may see and change what; this file is only the screen.
import { SUPABASE_URL, SUPABASE_KEY, FIRST_MONDAY, LAST_MONDAY } from './config.js';
import { addDays, lagosToday, mondayOf, clampWeek, weekNumber, weekDays, niceDate, monthRange, counts, progress } from './logic.js';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (s, root = document) => root.querySelector(s);
const main = $('#main');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let me = null;            // my row in members
let view = 'week';        // week | tasks | team | person | all | feedback
let personId = null;      // whose page a lead is looking at
let monday = clampWeek(mondayOf(lagosToday()));
let editing = null;       // task id, or 'new'
let filter = 'open';
let invite = null;        // { id, text } just created
let draw = 0;             // ignores answers that arrive after the screen changed
let data = {};

function toast(text, err = false) {
  const t = $('#toast'); t.textContent = text; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, err ? 7000 : 3000);
}
function friendly(e) {
  const m = e?.message || String(e);
  if (/fetch|network/i.test(m)) return 'No connection. Check your internet and try again.';
  if (e?.code === '23505') return 'That name or email is already on the list.';
  if (e?.code === '42501') return 'You do not have permission to do that.';
  if (e?.code === '23514') return 'Something in the form is not valid. Please check it.';
  return m;
}
const ok = (res) => { if (res.error) throw res.error; return res.data; };

// ---------- signing in ----------
const inviteCode = () => (location.hash.match(/^#join=([0-9a-f]{32})$/) || [])[1];

function showSignIn() {
  me = null; $('#who').hidden = true; $('#tabs').hidden = true;
  const code = inviteCode();
  main.innerHTML = code ? `<form class="box narrow" data-form="join">
      <h2>Create your account</h2>
      <p>Use the email address your invitation was made for, then choose a password.</p>
      <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required>
      <label for="password">Choose a password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="72" required aria-describedby="pwHelp">
      <p class="muted" id="pwHelp">At least 8 characters.</p>
      <p><button class="primary">Create account</button></p>
      <p><button type="button" class="link" data-act="have-account">I already have an account</button></p>
    </form>` : `<form class="box narrow" data-form="signin">
      <h2>Sign in</h2>
      <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required>
      <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
      <p><button class="primary">Sign in</button></p>
      <p class="muted">New here, or forgot your password? Ask your team lead for an invitation link.</p>
    </form>`;
}

async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.code === 'invalid_credentials' ? 'Wrong email or password.' : friendly(error));
}

async function start(session) {
  if (!session) return showSignIn();
  if (me && me.user_id === session.user.id) return;
  try {
    const mine = ok(await sb.from('members').select('*').eq('user_id', session.user.id).maybeSingle());
    if (!mine) { await sb.auth.signOut(); toast('This account is not on the team list. Ask your team lead.', true); return; }
    me = mine; view = 'week'; personId = null;
    $('#whoName').textContent = me.name; $('#who').hidden = false;
    await render();
  } catch (e) {
    main.innerHTML = `<div class="box narrow"><p>${esc(friendly(e))}</p><p><button data-act="retry">Try again</button></p></div>`;
  }
}

// ---------- screens ----------
function tabs() {
  const list = [['week', 'My week'], ['tasks', 'My tasks'], ...(me.is_lead ? [['team', 'Team'], ['all', 'All tasks']] : []), ['feedback', 'Feedback']];
  $('#tabs').hidden = false;
  $('#tabs').innerHTML = list.map(([id, label]) =>
    `<button type="button" data-view="${id}" ${view === id || (id === 'team' && view === 'person') ? 'aria-current="page"' : ''}>${label}</button>`).join('');
}

async function render() {
  if (!me) return;
  const run = ++draw; tabs();
  try {
    const html = await ({ week: () => weekScreen(me), tasks: myTasks, team: teamScreen, person: personScreen, all: allTasks, feedback: feedbackScreen }[view])();
    if (run === draw) main.innerHTML = html;
  } catch (e) {
    if (run === draw) main.innerHTML = `<div class="box"><p>${esc(friendly(e))}</p><p><button data-act="reload">Try again</button></p></div>`;
  }
}

const weekNav = () => `<div class="weeknav">
  <button data-act="week" data-step="-7" aria-label="Previous week" ${monday <= FIRST_MONDAY ? 'disabled' : ''}>‹</button>
  <div><b>Week ${weekNumber(monday)}</b><span class="muted">${niceDate(monday)} to ${niceDate(addDays(monday, 4))}</span></div>
  <button data-act="week" data-step="7" aria-label="Next week" ${monday >= LAST_MONDAY ? 'disabled' : ''}>›</button></div>`;

const bar = (p, label) => p === null ? `<div class="muted">${label}: nothing due</div>` :
  `<div>${label}: <b>${Math.round(p * 100)}%</b></div><div class="bar ${p > 0.9999 ? 'full' : ''}"><i style="width:${Math.round(p * 100)}%"></i></div>`;

const byPosition = (a, b) => a.position - b.position || a.title.localeCompare(b.title);

async function weekScreen(person) {
  const month = monthRange(monday), end = addDays(monday, 4);
  const from = month.from < monday ? month.from : monday, to = month.to > end ? month.to : end;
  const acts = ok(await sb.from('activities').select('*').eq('member_id', person.id)).sort(byPosition);
  const ticks = acts.length ? ok(await sb.from('ticks').select('activity_id,day').in('activity_id', acts.map((a) => a.id)).gte('day', from).lte('day', to)) : [];
  data = { person, acts, ticks: new Set(ticks.map((t) => t.activity_id + t.day)) };
  return weekHtml();
}

const tally = (id, from, to) => { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (data.ticks.has(id + d)) n++; return n; };

function weekHtml() {
  const { person, acts } = data, mine = person.id === me.id, today = lagosToday();
  const end = addDays(monday, 4), month = monthRange(monday);
  const inWeek = (id) => tally(id, monday, end), inMonth = (id) => tally(id, month.from, month.to);
  const p = progress(acts, inWeek, inMonth, monday);
  const monthName = niceDate(monday, { month: 'long' });
  const card = (a) => {
    const n = a.frequency === 'Monthly' ? inMonth(a.id) : inWeek(a.id), done = n >= a.target;
    return `<div class="act ${done ? 'done' : ''}"><div class="top"><span>${esc(a.title)}</span><span class="count">${done ? 'Done' : `${n} of ${a.target}`}</span></div>
      <div class="days">${weekDays(monday).map((d) => {
        const on = data.ticks.has(a.id + d);
        const closed = !mine || d > today || (a.starts_on && d < a.starts_on) || (a.ends_on && d > a.ends_on);
        return `<button data-act="tick" data-id="${a.id}" data-day="${d}" aria-pressed="${on}" ${closed ? 'disabled' : ''}
          aria-label="${esc(a.title)}, ${niceDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}">${niceDate(d, { weekday: 'short' })}<br>${on ? '✓' : niceDate(d, { day: 'numeric' })}</button>`;
      }).join('')}</div></div>`;
  };
  const group = (title, list) => list.length ? `<h3>${title}</h3>${list.map(card).join('')}` : '';
  const live = (f) => acts.filter((a) => a.frequency === f && (f === 'Monthly' ? counts(a, month.from, month.to) : counts(a, monday, end)));
  const waiting = acts.filter((a) => a.waiting_for);
  return `${mine ? `<h2>Hello ${esc(person.name)}</h2>` : ''}${weekNav()}
    <div class="box">${bar(p.week, 'This week')}<div style="height:8px"></div>${bar(p.month, monthName)}</div>
    ${mine && monday > today ? `<p class="muted">You can tick from ${niceDate(monday, { weekday: 'long', day: 'numeric', month: 'long' })}.</p>` : mine ? '<p class="muted">Tap the day you did it. Tap again to undo.</p>' : ''}
    ${acts.length ? '' : '<div class="box muted">No activities yet.</div>'}
    ${group('Every working day', live('Daily'))}${group('Any day this week', live('Weekly'))}${group(`Any day in ${monthName}`, live('Monthly'))}
    ${waiting.length ? `<h3>Not started yet</h3>${waiting.map((a) => `<div class="act"><div class="top"><span>${esc(a.title)}</span><span class="pill wait">${esc(a.waiting_for)}</span></div></div>`).join('')}` : ''}`;
}

const TASK_COLS = '*, task_owners(member_id), task_notes(id,author,body,created_at)';
const byDue = (a, b) => (a.due_on || '9999') < (b.due_on || '9999') ? -1 : (a.due_on || '9999') > (b.due_on || '9999') ? 1 : a.title.localeCompare(b.title);

function duePill(t) {
  if (t.status === 'Completed') return '<span class="pill ok">Completed</span>';
  if (!t.due_on) return `<span class="pill">${esc(t.due_note || 'No date')}</span>`;
  const left = Math.round((Date.parse(t.due_on) - Date.parse(lagosToday())) / 864e5);
  return left < 0 ? `<span class="pill late">Overdue, was due ${niceDate(t.due_on)}</span>`
    : `<span class="pill ${left <= 7 ? 'wait' : ''}">Due ${niceDate(t.due_on)}</span>`;
}

function taskCard(t, manage) {
  const owners = manage ? t.task_owners.map((o) => data.names.get(o.member_id)).filter(Boolean).sort() : [];
  const notes = [...t.task_notes].sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  return `<div class="box" id="task-${t.id}"><b>${esc(t.title)}</b>
    <div class="row" style="margin:6px 0">${duePill(t)}${t.priority === 'High' && t.status !== 'Completed' ? '<span class="pill">High priority</span>' : ''}${t.confirmed ? '' : '<span class="pill wait">Suggested</span>'}
      ${manage ? `<span class="muted">${owners.length ? esc(owners.join(', ')) : 'Nobody assigned'}</span>` : ''}</div>
    ${t.details ? `<p>${esc(t.details)}</p>` : ''}
    <details ${data.open === t.id ? 'open' : ''}><summary>${esc(t.status)}${t.status === 'In Progress' ? `, ${t.progress}%` : ''} · ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}</summary>
      <form data-form="status" data-id="${t.id}"><div class="two">
        <div><label for="s-${t.id}">Status</label><select id="s-${t.id}" name="status">${['Not Started', 'In Progress', 'Completed'].map((s) => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div><label for="p-${t.id}">How far (%)</label><input id="p-${t.id}" name="progress" type="number" min="0" max="100" step="5" value="${t.progress}"></div></div>
        <label for="n-${t.id}">Add a note (optional)</label><textarea id="n-${t.id}" name="note" rows="2" maxlength="1000"></textarea>
        <p class="row"><button class="primary">Save</button>${manage ? `<button type="button" data-act="edit" data-id="${t.id}">Edit or assign</button>` : ''}</p></form>
      ${notes.map((n) => `<div class="note">${esc(n.body)}<div class="muted">${esc(n.author)}, ${niceDate(lagosToday(new Date(n.created_at)))}</div></div>`).join('')}
    </details></div>`;
}

async function myTasks() {
  const list = ok(await sb.from('tasks').select(TASK_COLS)).filter((t) => t.confirmed && t.task_owners.some((o) => o.member_id === me.id)).sort(byDue);
  data = { open: data.open };
  const open = list.filter((t) => t.status !== 'Completed'), done = list.filter((t) => t.status === 'Completed');
  return `<h2>My tasks</h2>${open.map((t) => taskCard(t)).join('') || '<div class="box muted">You have no open tasks with a deadline. Your regular activities are under My week.</div>'}
    ${done.length ? `<h3>Completed</h3>${done.map((t) => taskCard(t)).join('')}` : ''}`;
}

async function teamScreen() {
  const month = monthRange(monday);
  const [members, acts, wk, mo] = (await Promise.all([
    sb.from('members').select('*').order('name'), sb.from('activities').select('*').limit(1000),
    sb.rpc('tick_counts', { p_from: monday, p_to: addDays(monday, 4) }), sb.rpc('tick_counts', { p_from: month.from, p_to: month.to }),
  ])).map(ok);
  const w = new Map(wk.map((r) => [r.activity_id, Number(r.n)])), m = new Map(mo.map((r) => [r.activity_id, Number(r.n)]));
  const row = (x) => {
    const p = progress(acts.filter((a) => a.member_id === x.id), (id) => w.get(id), (id) => m.get(id), monday);
    return `<button class="person" data-act="person" data-id="${x.id}"><b>${esc(x.name)}</b>
      <span class="muted">${esc(x.role_title)}${x.user_id ? '' : `${x.role_title ? ' · ' : ''}no account yet`}</span>
      <span class="bars">${bar(p.week, 'Week')}${p.month === null ? '' : `<span class="muted">Month: ${Math.round(p.month * 100)}%</span>`}</span></button>`;
  };
  const off = members.filter((x) => !x.active);
  return `<h2>Team</h2>${weekNav()}${members.filter((x) => x.active).map(row).join('')}
    <details class="box"><summary>Add a person</summary>${personForm({})}</details>
    ${off.length ? `<details><summary>No longer active (${off.length})</summary>${off.map(row).join('')}</details>` : ''}`;
}

const personForm = (x) => `<form data-form="person" data-id="${x.id || ''}">
  <div class="two"><div><label for="f-name">Name</label><input id="f-name" name="name" required maxlength="80" value="${esc(x.name)}"></div>
  <div><label for="f-email">Email</label><input id="f-email" name="email" type="email" required value="${esc(x.email)}"></div>
  <div><label for="f-role">Role</label><input id="f-role" name="role_title" maxlength="120" value="${esc(x.role_title)}"></div>
  <div><label for="f-group">Group</label><input id="f-group" name="group_name" maxlength="80" value="${esc(x.group_name)}"></div></div>
  <label class="row"><input type="checkbox" name="is_lead" ${x.is_lead ? 'checked' : ''} ${x.id === me.id ? 'disabled' : ''}> Lead: sees the whole team and assigns work</label>
  <p><button class="primary">Save</button></p></form>`;

async function personScreen() {
  const x = ok(await sb.from('members').select('*').eq('id', personId).single());
  const week = await weekScreen(x);
  const inv = invite?.id === x.id ? `<div class="box invite"><b>Send this to ${esc(x.name)} privately</b>
      <p class="muted">The link works once, only with ${esc(x.email)}, for 14 days.</p>
      <textarea id="inviteText" rows="6" readonly>${esc(invite.text)}</textarea><p><button class="primary" data-act="copy">Copy message</button></p></div>` : '';
  return `<p><button class="link" data-act="back">Back to the team</button></p><h2>${esc(x.name)}</h2>
    <p class="muted">${esc([x.role_title, x.email].filter(Boolean).join(' · '))}</p>
    ${x.active ? `<p><button data-act="invite">${x.user_id ? 'Send a new password link' : 'Invite to the app'}</button></p>` : ''}${inv}
    ${week}
    <h3>Change activities</h3>
    <details class="box"><summary>Add an activity</summary><form data-form="activity">
      <label for="a-title">Activity</label><input id="a-title" name="title" required maxlength="200">
      <div class="two"><div><label for="a-freq">How often</label><select id="a-freq" name="frequency"><option>Weekly</option><option>Daily</option><option>Monthly</option></select></div>
      <div><label for="a-target">How many days it should be ticked</label><input id="a-target" name="target" type="number" min="1" max="31" value="1" required></div></div>
      <p class="muted">For a daily activity, use 5: every working day of the week.</p><p><button class="primary">Add</button></p></form></details>
    <details class="box"><summary>Stop or start an activity</summary>${data.acts.filter((a) => !a.ends_on || a.ends_on >= lagosToday()).map((a) => `<div class="row" style="margin:8px 0"><span class="grow">${esc(a.title)}</span>
      ${a.waiting_for ? `<button data-act="begin" data-id="${a.id}">Start now</button>` : a.ends_on ? `<span class="muted">Ends ${niceDate(a.ends_on)}</span>` : `<button data-act="stop" data-id="${a.id}">Stop</button>`}</div>`).join('') || '<p class="muted">Nothing to change.</p>'}</details>
    <details class="box"><summary>Edit details</summary>${personForm(x)}
      ${x.id === me.id ? '' : `<p><button data-act="active" data-on="${!x.active}">${x.active ? 'Remove access' : 'Give access again'}</button></p>`}</details>`;
}

async function allTasks() {
  const [tasks, members] = (await Promise.all([sb.from('tasks').select(TASK_COLS).limit(1000), sb.from('members').select('id,name,active').order('name')])).map(ok);
  data = { open: data.open, tasks, members, names: new Map(members.map((m) => [m.id, m.name])) };
  if (editing) return taskForm(editing === 'new' ? { task_owners: [], priority: 'Medium', confirmed: true } : tasks.find((t) => t.id === editing));
  const tests = {
    open: ['Open', (t) => t.confirmed && t.status !== 'Completed'], late: ['Overdue', (t) => t.confirmed && t.status !== 'Completed' && t.due_on && t.due_on < lagosToday()],
    nobody: ['Nobody assigned', (t) => t.status !== 'Completed' && !t.task_owners.length], suggested: ['Suggested', (t) => !t.confirmed], done: ['Completed', (t) => t.status === 'Completed'],
  };
  const list = tasks.filter(tests[filter][1]).sort(byDue);
  return `<div class="row"><h2 class="grow">All tasks</h2><button class="primary" data-act="new-task">New task</button></div>
    <label for="filter">Show</label><select id="filter" style="margin-bottom:12px">${Object.entries(tests).map(([k, [l, f]]) => `<option value="${k}" ${k === filter ? 'selected' : ''}>${l} (${tasks.filter(f).length})</option>`).join('')}</select>
    ${list.map((t) => taskCard(t, true)).join('') || '<div class="box muted">Nothing here.</div>'}`;
}

function taskForm(t) {
  const has = new Set(t.task_owners.map((o) => o.member_id));
  return `<h2>${t.id ? 'Edit task' : 'New task'}</h2><form class="box" data-form="task" data-id="${t.id || ''}">
    <label for="t-title">Task</label><input id="t-title" name="title" required maxlength="200" value="${esc(t.title)}">
    <label for="t-details">Details</label><textarea id="t-details" name="details" rows="3" maxlength="2000">${esc(t.details)}</textarea>
    <div class="two"><div><label for="t-due">Deadline</label><input id="t-due" name="due_on" type="date" value="${esc(t.due_on)}"></div>
    <div><label for="t-pri">Priority</label><select id="t-pri" name="priority">${['High', 'Medium', 'Low'].map((p) => `<option ${p === t.priority ? 'selected' : ''}>${p}</option>`).join('')}</select></div></div>
    <label>Who does it</label><div class="checks">${data.members.filter((m) => m.active || has.has(m.id)).map((m) => `<label><input type="checkbox" name="owner" value="${m.id}" ${has.has(m.id) ? 'checked' : ''}>${esc(m.name)}</label>`).join('')}</div>
    <label class="row"><input type="checkbox" name="confirmed" ${t.confirmed ? 'checked' : ''}> Confirmed: the people above can see it</label>
    <p class="row"><button class="primary">Save</button><button type="button" data-act="cancel-edit">Cancel</button></p></form>`;
}

async function feedbackScreen() {
  const list = ok(await sb.from('feedback').select('*').order('created_at', { ascending: false }).limit(200));
  return `<h2>Feedback on this app</h2><form class="box" data-form="feedback">
    <label for="ease">How easy is it to use?</label><select id="ease" name="ease"><option value="">Choose</option><option value="5">Very easy</option><option value="4">Easy</option><option value="3">Okay</option><option value="2">Hard</option><option value="1">Very hard</option></select>
    <label for="fb">What was confusing, missing or helpful?</label><textarea id="fb" name="body" rows="4" maxlength="2000" required></textarea>
    <p><button class="primary">Send</button></p></form>
    ${list.length ? `<h3>${me.is_lead ? 'From the team' : 'What you sent'}</h3>` : ''}
    ${list.map((f) => `<div class="box"><div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(f.body)}</div><div class="muted">${esc(f.author)}, ${niceDate(lagosToday(new Date(f.created_at)))}${f.ease ? `, ease ${f.ease} of 5` : ''}</div></div>`).join('')}`;
}

// ---------- actions ----------
const actions = {
  week: (b) => { monday = clampWeek(addDays(monday, Number(b.dataset.step))); return render(); },
  retry: async () => start((await sb.auth.getSession()).data.session),
  reload: render,
  'have-account': () => { history.replaceState(null, '', location.pathname); showSignIn(); },
  person: (b) => { personId = b.dataset.id; view = 'person'; invite = null; scrollTo(0, 0); return render(); },
  back: () => { view = 'team'; invite = null; return render(); },
  edit: (b) => { editing = b.dataset.id; scrollTo(0, 0); return render(); },
  'new-task': () => { editing = 'new'; return render(); },
  'cancel-edit': () => { editing = null; return render(); },
  async tick(b) {
    const { id, day } = b.dataset, key = id + day, on = !data.ticks.has(key), run = draw;
    const flip = (v) => { v ? data.ticks.add(key) : data.ticks.delete(key); if (run === draw) { main.innerHTML = weekHtml(); $(`[data-id="${id}"][data-day="${day}"]`)?.focus(); } };
    flip(on);
    const res = on ? await sb.from('ticks').insert({ activity_id: id, day }) : await sb.from('ticks').delete().eq('activity_id', id).eq('day', day);
    if (res.error && res.error.code !== '23505') { flip(!on); throw res.error; }
  },
  async invite() {
    const code = ok(await sb.rpc('create_invite', { p_member: personId })), x = data.person;
    const url = `${location.origin}${location.pathname}#join=${code}`;
    invite = { id: personId, text: `Hi ${x.name}, here is your link for the Afribiolink Team Tracker:\n\n${url}\n\nOpen it, enter ${x.email} and choose a password. Please don't share this link.` };
    await render(); $('#inviteText')?.scrollIntoView({ block: 'center' });
  },
  async copy() {
    const t = $('#inviteText'); t.select();
    try { await navigator.clipboard.writeText(t.value); toast('Copied'); } catch { toast('Press and hold the text to copy it.'); }
  },
  async stop(b) { ok(await sb.from('activities').update({ ends_on: lagosToday() }).eq('id', b.dataset.id)); toast('It stops after today. Past ticks are kept.'); return render(); },
  async begin(b) { ok(await sb.from('activities').update({ waiting_for: null, starts_on: lagosToday() }).eq('id', b.dataset.id)); toast('Started'); return render(); },
  async active(b) { ok(await sb.from('members').update({ active: b.dataset.on === 'true' }).eq('id', personId)); toast('Saved'); return render(); },
};

const forms = {
  async signin(f) { await signIn(f.get('email').trim(), f.get('password')); },
  async join(f) {
    const email = f.get('email').trim(), password = f.get('password');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY }, body: JSON.stringify({ email, password, code: inviteCode() }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
    history.replaceState(null, '', location.pathname);
    await signIn(email, password); toast('Your account is ready');
  },
  async status(f, el) {
    const id = el.dataset.id, note = f.get('note').trim(); data.open = id;
    ok(await sb.rpc('update_my_task', { p_task: id, p_status: f.get('status'), p_progress: Math.min(100, Math.max(0, Math.round(Number(f.get('progress')) || 0))) }));
    if (note) ok(await sb.from('task_notes').insert({ task_id: id, body: note }));
    toast('Saved'); await render();
  },
  async person(f, el) {
    const id = el.dataset.id;
    const row = { name: f.get('name').trim(), email: f.get('email').trim().toLowerCase(), role_title: f.get('role_title').trim(), group_name: f.get('group_name').trim() };
    if (id !== me.id) row.is_lead = f.get('is_lead') === 'on';
    ok(id ? await sb.from('members').update(row).eq('id', id) : await sb.from('members').insert(row));
    toast('Saved'); await render();
  },
  async activity(f) {
    ok(await sb.from('activities').insert({ member_id: personId, title: f.get('title').trim(), frequency: f.get('frequency'), target: Number(f.get('target')), starts_on: lagosToday() }));
    toast('Added'); await render();
  },
  async task(f, el) {
    const row = { title: f.get('title').trim(), details: f.get('details').trim(), due_on: f.get('due_on') || null, priority: f.get('priority'), confirmed: f.get('confirmed') === 'on' };
    let id = el.dataset.id;
    if (id) ok(await sb.from('tasks').update(row).eq('id', id)); else id = ok(await sb.from('tasks').insert(row).select('id').single()).id;
    const before = new Set((data.tasks.find((t) => t.id === id)?.task_owners || []).map((o) => o.member_id)), after = new Set(f.getAll('owner'));
    const add = [...after].filter((x) => !before.has(x)), drop = [...before].filter((x) => !after.has(x));
    if (add.length) ok(await sb.from('task_owners').insert(add.map((member_id) => ({ task_id: id, member_id }))));
    if (drop.length) ok(await sb.from('task_owners').delete().eq('task_id', id).in('member_id', drop));
    editing = null; toast('Saved'); await render();
  },
  async feedback(f) {
    ok(await sb.from('feedback').insert({ body: f.get('body').trim(), ease: Number(f.get('ease')) || null }));
    toast('Thank you'); await render();
  },
};

main.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  try { await actions[b.dataset.act](b); } catch (err) { toast(friendly(err), true); }
});
main.addEventListener('submit', async (e) => {
  e.preventDefault();
  const el = e.target, btn = $('button.primary', el); btn.disabled = true;
  try { await forms[el.dataset.form](new FormData(el), el); } catch (err) { toast(friendly(err), true); } finally { btn.disabled = false; }
});
main.addEventListener('change', (e) => { if (e.target.id === 'filter') { filter = e.target.value; render(); } });
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) { view = b.dataset.view; editing = null; invite = null; data = {}; render(); } });
$('#signOut').addEventListener('click', () => sb.auth.signOut({ scope: 'local' }));
addEventListener('hashchange', () => { if (!me) showSignIn(); });

// The library must not be called again from inside this callback, so the work waits one tick.
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
  setTimeout(() => start(session), 0);
});
