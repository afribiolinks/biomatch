// POST /functions/v1/manage — returning subscribers prove ownership with a 6-digit email code.
//   { action: "request_code", email }              -> emails a code (always answers the same way)
//   { action: "verify_code", email, code }         -> { session, profile }
//   { action: "update_profile", session, profile } -> saves preferences
//   { action: "delete", session }                  -> deletes all data
import { socialFooterText } from "../_shared/social.ts";
import { cfg, cors, db, emailShell, json, makeSession, readSession, recentEmails, sendEmail, sha256, sixDigitCode, timingSafeEqual } from "../_shared/core.ts";
import { ALL_DISCIPLINES, CAREER_STAGES, DISCIPLINES, OPPORTUNITY_TYPES, REGIONS, SUBSCRIBER_TYPES } from "../_shared/taxonomy.ts";

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const PROFILE_FIELDS = "id,email,subscriber_type,institution_name,full_name,country,region,discipline,extra_disciplines,career_stages,opportunity_types,phone,whatsapp_opt_in,consent_version,consent_at";
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const codeHash = (subId: string, code: string) => sha256(`${cfg.secret}:${subId}:${code}`);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  const b = await req.json().catch(() => ({} as Record<string, unknown>));

  try {
    switch (b.action) {
      case "request_code": {
        const generic = { ok: true, message: "If this email is subscribed, a 6-digit code is on its way." };
        const email = str(b.email, 254).toLowerCase();
        const [sub] = await db(`subscribers?select=id,email&status=eq.active&email_lower=eq.${encodeURIComponent(email)}`);
        if (!sub) return json(req, generic);
        if (await recentEmails(sub.id, "code", 1) >= 3) return json(req, generic);

        const code = sixDigitCode();
        await db("verification_codes", { method: "POST", prefer: "return=minimal", body: [{
          subscriber_id: sub.id, code_hash: await codeHash(sub.id, code),
          expires_at: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
        }] });
        await sendEmail({
          to: sub.email, kind: "code", subscriberId: sub.id,
          subject: `${code} is your BioMatch verification code`,
          html: emailShell(`<p>Your BioMatch verification code is:</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:bold;color:#0A2563">${code}</p>
<p style="font-size:13px;color:#5b6b63">It expires in ${CODE_MINUTES} minutes. Never share it with anyone — the Afribiolink team will never ask for it.</p>`),
          text: `Your BioMatch verification code is ${code}. It expires in ${CODE_MINUTES} minutes.\n\n${socialFooterText()}`,
        });
        return json(req, generic);
      }

      case "verify_code": {
        const email = str(b.email, 254).toLowerCase();
        const code = str(b.code, 6);
        const fail = json(req, { error: "That code is not valid or has expired." }, 400);
        if (!/^\d{6}$/.test(code)) return fail;
        const [sub] = await db(`subscribers?select=${PROFILE_FIELDS}&status=eq.active&email_lower=eq.${encodeURIComponent(email)}`);
        if (!sub) return fail;
        const [vc] = await db(`verification_codes?subscriber_id=eq.${sub.id}&used_at=is.null&order=created_at.desc&limit=1`);
        if (!vc || new Date(vc.expires_at) < new Date() || vc.attempts >= MAX_ATTEMPTS) return fail;

        if (!timingSafeEqual(await codeHash(sub.id, code), vc.code_hash)) {
          await db(`verification_codes?id=eq.${vc.id}`, { method: "PATCH", body: { attempts: vc.attempts + 1 }, prefer: "return=minimal" });
          return fail;
        }
        await db(`verification_codes?id=eq.${vc.id}`, { method: "PATCH", body: { used_at: new Date().toISOString() }, prefer: "return=minimal" });
        return json(req, { ok: true, session: await makeSession(sub.id), profile: sub });
      }

      case "update_profile": {
        const id = await readSession(str(b.session, 300));
        if (!id) return json(req, { error: "Your session expired. Request a new code." }, 401);
        const p = (b.profile ?? {}) as Record<string, unknown>;
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        const isInstitution = p.subscriber_type === "institution";
        if (p.subscriber_type !== undefined) {
          if (!SUBSCRIBER_TYPES.includes(str(p.subscriber_type, 20))) return json(req, { error: "Unknown subscriber type" }, 422);
          const name = isInstitution ? str(p.institution_name, 160).replace(/\s+/g, " ") : "";
          if (isInstitution && name.length < 2) return json(req, { error: "Enter the name of your institution" }, 422);
          patch.subscriber_type = p.subscriber_type;
          patch.institution_name = name || null;
        }
        if (p.full_name !== undefined) patch.full_name = str(p.full_name, 120) || null;
        if (p.country !== undefined) patch.country = str(p.country, 80) || null;
        if (p.discipline !== undefined) {
          const d = str(p.discipline, 80);
          if (!DISCIPLINES.includes(d) && !(isInstitution && d === ALL_DISCIPLINES)) return json(req, { error: "Unknown discipline" }, 422);
          patch.discipline = d;
        }
        if (p.extra_disciplines !== undefined) {
          const x = Array.isArray(p.extra_disciplines) ? p.extra_disciplines.map((d) => str(d, 80)) : [];
          if (x.some((d) => !DISCIPLINES.includes(d))) return json(req, { error: "Unknown discipline" }, 422);
          patch.extra_disciplines = x.slice(0, 3);
        }
        if (p.career_stages !== undefined) {
          const st = Array.isArray(p.career_stages) ? [...new Set(p.career_stages.map((d) => str(d, 40)))] : [];
          if (!st.length || st.some((d) => !CAREER_STAGES.includes(d))) return json(req, { error: "Choose at least one career stage" }, 422);
          patch.career_stages = st;
        }
        if (p.region !== undefined) {
          const rg = str(p.region, 40);
          if (rg && !REGIONS.includes(rg)) return json(req, { error: "Unknown region" }, 422);
          patch.region = rg || null;
        }
        if (p.opportunity_types !== undefined) {
          const t = Array.isArray(p.opportunity_types) ? p.opportunity_types.map((d) => str(d, 40)) : [];
          if (t.some((d) => !OPPORTUNITY_TYPES.includes(d))) return json(req, { error: "Unknown opportunity type" }, 422);
          patch.opportunity_types = t;
        }
        if (p.phone !== undefined) {
          const ph = str(p.phone, 30);
          if (ph && !/^\+?[0-9 ()-]{7,30}$/.test(ph)) return json(req, { error: "Phone number format looks wrong" }, 422);
          patch.phone = ph || null;
          if (!ph) patch.whatsapp_opt_in = false;
        }
        if (p.whatsapp_opt_in !== undefined) patch.whatsapp_opt_in = p.whatsapp_opt_in === true;
        const [saved] = await db(`subscribers?id=eq.${id}&select=${PROFILE_FIELDS}`, { method: "PATCH", body: patch });
        return json(req, { ok: true, profile: saved });
      }

      case "delete": {
        const id = await readSession(str(b.session, 300));
        if (!id) return json(req, { error: "Your session expired. Request a new code." }, 401);
        await db(`subscribers?id=eq.${id}`, { method: "DELETE", prefer: "return=minimal" });
        return json(req, { ok: true, message: "Your BioMatch data has been deleted." });
      }

      default:
        return json(req, { error: "Unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again later." }, 500);
  }
});
