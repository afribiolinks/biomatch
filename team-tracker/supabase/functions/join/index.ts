// Turns a one-time invitation into an account, or sets a new password for someone re-invited.
// Only people on the team list, holding their own invitation, can get in.
import { createClient } from 'npm:@supabase/supabase-js@2';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const BAD_INVITE = 'This invitation does not match that email address, or it has expired. Ask your team lead for a new link.';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { error: 'Not allowed.' });
  try {
    const input = await req.json().catch(() => ({}));
    const email = String(input.email ?? '').trim().toLowerCase();
    const code = String(input.code ?? '').trim();
    const password = String(input.password ?? '');
    if (!/^[0-9a-f]{32}$/.test(code) || !email) return reply(400, { error: BAD_INVITE });
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      return reply(400, { error: 'Choose a password of 8 to 72 characters.' });
    }

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: found, error } = await db.rpc('check_invite', { p_code: code, p_email: email });
    if (error) throw error;
    if (!found?.length) return reply(400, { error: BAD_INVITE });

    let userId: string | null = found[0].user_id;
    const account = { email, password, email_confirm: true };
    const saved = userId ? await db.auth.admin.updateUserById(userId, account) : await db.auth.admin.createUser(account);
    if (saved.error) {
      if (saved.error.code === 'weak_password') return reply(400, { error: 'Choose a stronger password.' });
      throw saved.error;
    }
    userId = saved.data.user!.id;

    const done = await db.rpc('finish_invite', { p_code: code, p_email: email, p_user: userId });
    if (done.error) throw done.error;
    if (!done.data) return reply(400, { error: BAD_INVITE });
    return reply(200, { ok: true });
  } catch (e) {
    console.error('join failed:', (e as Error)?.message ?? 'unknown');
    return reply(500, { error: 'Something went wrong. Please try again in a minute.' });
  }
});
