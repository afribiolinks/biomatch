// Tiny Supabase (PostgREST) client using the service-role key.
// Runs only inside GitHub Actions — never ship this key to a browser.
import { config } from './config.js';

async function call(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: config.supabaseServiceKey,
      // Legacy service_role keys are JWTs ("eyJ…") and also go in Authorization;
      // new secret keys (sb_secret_…) go in the apikey header only.
      ...(String(config.supabaseServiceKey).startsWith('eyJ') ? { Authorization: `Bearer ${config.supabaseServiceKey}` } : {}),
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${method} ${path} -> ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

export const db = {
  select: (table, query = '') => call(`${table}?${query}`),
  insert: (table, rows) =>
    call(table, { method: 'POST', body: rows, headers: { Prefer: 'return=representation' } }),
  upsert: (table, rows, onConflict) =>
    call(`${table}?on_conflict=${onConflict}`, {
      method: 'POST', body: rows,
      headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
    }),
  update: (table, query, patch) =>
    call(`${table}?${query}`, { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } }),
  rpc: (fn, args = {}) => call(`rpc/${fn}`, { method: 'POST', body: args }),
};
