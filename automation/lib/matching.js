// Strict multi-criteria matching: discipline AND career stage AND opportunity type.

export const ALL_DISCIPLINES = 'All Life Sciences';

const norm = (s) => String(s || '').trim().toLowerCase();

export function matches(sub, opp) {
  const subDisciplines = [sub.discipline, ...(sub.extra_disciplines || [])].map(norm);
  const oppDisciplines = (opp.disciplines || []).map(norm);
  // Institutions may follow every discipline ('All Life Sciences').
  const disciplineOk = oppDisciplines.includes(norm(ALL_DISCIPLINES))
    || subDisciplines.includes(norm(ALL_DISCIPLINES))
    || oppDisciplines.some((d) => subDisciplines.includes(d));
  if (!disciplineOk) return false;

  // Subscriber may pick several stages; the opportunity must be open to at least one.
  const stages = (opp.career_stages || []).map(norm);
  const subStages = (sub.career_stages || []).map(norm);
  if (stages.length && !stages.some((s) => subStages.includes(s))) return false;

  const types = (sub.opportunity_types || []).map(norm);
  if (types.length && !types.includes(norm(opp.opportunity_type))) return false;

  return true;
}

// Items for one subscriber's digest: matching, live, published since their last digest
// (up to the run cutoff), soonest deadline first.
export function selectForSubscriber(sub, opps, { cutoff, today, max = 12 }) {
  const since = sub.last_digest_sent_at ? new Date(sub.last_digest_sent_at) : null;
  const cut = new Date(cutoff);
  return opps
    .filter((o) => o.deadline && o.deadline >= today)
    .filter((o) => {
      const p = new Date(o.published_at);
      return p <= cut && (!since || p > since);
    })
    .filter((o) => matches(sub, o))
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, max);
}

export const daysLeft = (deadline, today) =>
  Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000);

// Most recent scheduled slot (Tue/Fri 07:00 UTC = 08:00 WAT) at or before `now`.
// The workflow starts ~15 min early (GitHub delays top-of-hour jobs), so a slot up to
// 60 minutes in the future counts; digest.js then waits until 07:00 before sending.
export function currentSlot(now = new Date(), earlyToleranceMs = 60 * 60 * 1000) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 7, 0, 0));
  for (let i = 0; i < 8; i++) {
    const day = d.getUTCDay(); // 2 = Tue, 5 = Fri
    if ((day === 2 || day === 5) && d.getTime() <= now.getTime() + earlyToleranceMs) return d;
    d.setUTCDate(d.getUTCDate() - 1);
  }
  throw new Error('No slot found');
}
