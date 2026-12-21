// Shared helpers for BioMatch Edge Functions (Deno).
import { socialFooterHtml } from "./social.ts";
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase automatically.

const env = (k: string, d = "") => Deno.env.get(k) ?? d;

export const cfg = {
  supabaseUrl: env("SUPABASE_URL"),
  serviceKey: env("SUPABASE_SERVICE_ROLE_KEY"),
  brevoKey: env("BREVO_API_KEY"),
  sender: env("SENDER_EMAIL", "contact@afribiolinks.com"),
  senderName: env("SENDER_NAME", "BioMatch · Afribiolink Scientific"),
  secret: env("BIOMATCH_TOKEN_SECRET"),
  siteUrl: env("SITE_URL", "https://afribiolinks.github.io/biomatch/"),
  functionsUrl: env("FUNCTIONS_URL", `${env("SUPABASE_URL")}/functions/v1`),
  allowedOrigins: env("ALLOWED_ORIGINS", "https://afribiolinks.github.io,https://afribiolinks.com").split(",").map((s) => s.trim()),
  hardDailyCap: Number(env("HARD_DAILY_EMAIL_CAP", "295")),
  consentVersion: env("CONSENT_VERSION", "CONSENT-ABL-2027-V1"),
};

// ---------- HTTP ----------
export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = cfg.allowedOrigins.includes(origin) ? origin : cfg.allowedOrigins[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
}
export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
export const redirect = (to: string) => new Response(null, { status: 302, headers: { Location: to } });

// ---------- Database (PostgREST, service role) ----------
export async function db(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}) {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers: {
      apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}`,
      "Content-Type": "application/json", Prefer: init.prefer ?? "return=representation",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`db ${path} ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

// ---------- Crypto ----------
const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function hmac(message: string): Promise<string> {
  // Never sign with an empty or short key: unsubscribe links and sessions would be forgeable.
  if (!cfg.secret || cfg.secret.length < 32) throw new Error("BIOMATCH_TOKEN_SECRET is missing or too short");
  const key = await crypto.subtle.importKey("raw", enc.encode(cfg.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}
export async function sha256(s: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
export function sixDigitCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

// Same algorithm as automation/lib/emails.js -> unsubscribeToken()
export const unsubscribeToken = (id: string) => hmac(`unsubscribe:${id}`);

// Short-lived token proving the holder passed the 6-digit code check.
export async function makeSession(id: string, minutes = 30): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + minutes * 60;
  return `${id}.${exp}.${await hmac(`manage:${id}:${exp}`)}`;
}
export async function readSession(token: string): Promise<string | null> {
  const [id, exp, sig] = String(token || "").split(".");
  if (!id || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  return timingSafeEqual(sig, await hmac(`manage:${id}:${exp}`)) ? id : null;
}

// ---------- Email ----------
export const esc = (s: unknown) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export async function sendEmail(opts: { to: string; subject: string; html: string; text: string; kind: "confirm" | "code"; subscriberId?: string }) {
  const sentToday = await db("rpc/emails_sent_today", { method: "POST", body: {} });
  if (Number(sentToday) >= cfg.hardDailyCap) throw new Error("Daily email limit reached, please try again tomorrow");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": cfg.brevoKey, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { email: cfg.sender, name: cfg.senderName }, to: [{ email: opts.to }],
      subject: opts.subject, htmlContent: opts.html, textContent: opts.text,
    }),
  });
  const body = await res.json().catch(() => ({}));
  await db("email_log", { method: "POST", body: [{ kind: opts.kind, subscriber_id: opts.subscriberId ?? null, ok: res.ok, provider_id: body.messageId ?? null }], prefer: "return=minimal" });
  if (!res.ok) throw new Error(`Email failed (${res.status})`);
}

export const emailShell = (inner: string) => `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1d2a24">
<div style="max-width:560px;margin:16px auto;background:#fff;border-radius:8px;padding:24px">
<div style="font-size:20px;font-weight:bold;color:#0A2563">BioMatch</div>
<div style="font-size:12px;color:#5b6b63;margin-bottom:16px">Afribiolink Academy · Afribiolink Scientific Limited</div>
${inner}
<p style="font-size:12px;color:#5A6577;margin-top:24px">If you did not request this, you can ignore this email.<br>Afribiolink Academy, a service of Afribiolink Scientific Limited, afribiolinks.com, contact@afribiolinks.com</p>
${socialFooterHtml()}
</div></body></html>`;

// Count recent emails of one kind to a subscriber (simple per-address rate limit).
export async function recentEmails(subscriberId: string, kind: string, hours: number): Promise<number> {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const rows = await db(`email_log?select=id&subscriber_id=eq.${subscriberId}&kind=eq.${kind}&sent_at=gte.${encodeURIComponent(since)}`);
  return rows.length;
}
