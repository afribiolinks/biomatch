// BioMatch public API for the student-facing page (your existing v0.21 index.html).
// Import with: <script type="module"> import * as BioMatch from './biomatch-api.js'; </script>
// See docs/INTEGRATION.md for how to wire each function to the existing forms.
import { SUPABASE_URL, SUPABASE_ANON_KEY, FUNCTIONS_URL } from './config.js';
import { CONSENT_VERSION } from './shared/taxonomy.js';

// New-style publishable keys (sb_publishable_…) go in the apikey header only;
// legacy anon keys (JWTs, starting "eyJ") are also sent as a bearer token.
const headers = {
  apikey: SUPABASE_ANON_KEY,
  ...(SUPABASE_ANON_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}),
  'Content-Type': 'application/json',
};

async function fn(name, body) {
  const res = await fetch(`${FUNCTIONS_URL}/${name}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

/** Live, verified, non-expired opportunities (soonest deadline first). */
export async function fetchOpportunities() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/public_opportunities?select=*&order=deadline.asc`, { headers });
  if (!res.ok) throw new Error('Could not load opportunities');
  return res.json(); // [{ id, title, provider, url, deadline, days_left, disciplines, career_stages, opportunity_type, ... }]
}

/**
 * Enrol. `consent` must be the real state of the consent checkbox.
 * Leave `website` as the value of a hidden honeypot input (empty for real people).
 */
export const subscribe = (form) => fn('subscribe', { ...form, consent_version: CONSENT_VERSION });

// Returning subscribers: 6-digit code flow
export const requestCode = (email) => fn('manage', { action: 'request_code', email });
export const verifyCode = (email, code) => fn('manage', { action: 'verify_code', email, code }); // -> { session, profile }
export const updateProfile = (session, profile) => fn('manage', { action: 'update_profile', session, profile });
export const deleteMyData = (session) => fn('manage', { action: 'delete', session });

/** Call once on page load. Returns what to show after a confirm/unsubscribe link. */
export function readReturnState(loc = window.location) {
  const p = new URLSearchParams(loc.search);
  if (p.get('subscription')) {
    return { kind: 'subscription', state: p.get('subscription') }; // confirmed | expired | invalid | error
  }
  if (p.get('unsubscribe') === '1') {
    const id = p.get('id'); const t = p.get('t');
    return {
      kind: 'unsubscribe',
      // Show a "Confirm unsubscribe" button that calls this:
      confirm: () => fetch(`${FUNCTIONS_URL}/unsubscribe`, { method: 'POST', headers, body: JSON.stringify({ id, t }) })
        .then((r) => r.json()),
    };
  }
  return null;
}
