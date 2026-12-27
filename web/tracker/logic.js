// Dates and progress. Same rules as the 2027 Google tracker:
// a month is made of the weeks that start in it, and progress is the average over activities.
import { FIRST_MONDAY, LAST_MONDAY } from './config.js';

export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const lagosToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const mondayOf = (iso) => addDays(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
export const clampWeek = (monday) => monday < FIRST_MONDAY ? FIRST_MONDAY : monday > LAST_MONDAY ? LAST_MONDAY : monday;
export const weekNumber = (monday) => Math.round((Date.parse(monday) - Date.parse(FIRST_MONDAY)) / 6048e5) + 1;
export const weekDays = (monday) => [0, 1, 2, 3, 4].map((n) => addDays(monday, n));
export const niceDate = (iso, opts = { day: 'numeric', month: 'short' }) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });

// First and last day of the month that a week belongs to.
export function monthRange(monday) {
  const month = monday.slice(0, 7);
  let first = monday, last = monday;
  while (addDays(first, -7).slice(0, 7) === month) first = addDays(first, -7);
  while (addDays(last, 7).slice(0, 7) === month) last = addDays(last, 7);
  return { from: first < FIRST_MONDAY ? FIRST_MONDAY : first, to: addDays(last, 4) };
}

// Does this activity count in a period? "Waiting for" means it has not started yet.
export const counts = (a, from, to) => !a.waiting_for && (!a.starts_on || a.starts_on <= to) && (!a.ends_on || a.ends_on >= from);
export const share = (n, target) => Math.min(1, (n || 0) / target);

// Averages over a person's activities; null when nothing is due.
export function progress(activities, weekCount, monthCount, monday) {
  const month = monthRange(monday);
  const avg = (list) => list.length ? list.reduce((s, x) => s + x, 0) / list.length : null;
  return {
    week: avg(activities.filter((a) => a.frequency !== 'Monthly' && counts(a, monday, addDays(monday, 4))).map((a) => share(weekCount(a.id), a.target))),
    month: avg(activities.filter((a) => a.frequency === 'Monthly' && counts(a, month.from, month.to)).map((a) => share(monthCount(a.id), a.target))),
  };
}
