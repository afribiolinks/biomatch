// POST /functions/v1/subscribe — enrol with explicit consent; sends a confirmation link.
// Double opt-in stops people signing up someone else's address and protects the email allowance.
import { socialFooterText } from "../_shared/social.ts";
import { cfg, db, emailShell, esc, json, cors, randomToken, recentEmails, sendEmail, sha256 } from "../_shared/core.ts";
import { ALL_DISCIPLINES, CAREER_STAGES, DISCIPLINES, OPPORTUNITY_TYPES, REGIONS, SUBSCRIBER_TYPES } from "../_shared/taxonomy.ts";

const GENERIC = { ok: true, message: "Check your inbox for a confirmation link to activate your BioMatch alerts." };
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json(req, { error: "Invalid request" }, 400); }

  if (str(b.website, 200)) return json(req, GENERIC); // honeypot field: bots fill it, people don't

  const email = str(b.email, 254).toLowerCase();
  const subscriberType = str(b.subscriber_type, 20) || "individual"; // absent on pages cached before institutions were added
  const isInstitution = subscriberType === "institution";
  const institutionName = isInstitution ? str(b.institution_name, 160).replace(/\s+/g, " ") : "";
  const discipline = str(b.discipline, 80);
  const careerStages = Array.isArray(b.career_stages) ? [...new Set(b.career_stages.map((t) => str(t, 40)))] : [];
  const region = str(b.region, 40);
  const types = Array.isArray(b.opportunity_types) ? b.opportunity_types.map((t) => str(t, 40)) : [];
  const extra = Array.isArray(b.extra_disciplines) ? b.extra_disciplines.map((t) => str(t, 80)) : [];
  const phone = str(b.phone, 30);

  const errors: string[] = [];
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push("A valid email address is required");
  if (!SUBSCRIBER_TYPES.includes(subscriberType)) errors.push("Choose who the alerts are for");
  if (isInstitution && institutionName.length < 2) errors.push("Enter the name of your institution");
  if (!DISCIPLINES.includes(discipline) && !(isInstitution && discipline === ALL_DISCIPLINES)) errors.push("Choose your primary discipline");
  if (!careerStages.length || careerStages.some((s) => !CAREER_STAGES.includes(s))) errors.push("Choose at least one career stage");
  if (region && !REGIONS.includes(region)) errors.push("Choose your region");
  if (types.some((t) => !OPPORTUNITY_TYPES.includes(t))) errors.push("Unknown opportunity type");
  if (extra.some((d) => !DISCIPLINES.includes(d))) errors.push("Unknown additional discipline");
  if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) errors.push("Phone number format looks wrong");
  if (b.consent !== true || str(b.consent_version, 40) !== cfg.consentVersion) {
    errors.push("Please read and accept the Privacy & Data-Use Notice");
  }
  if (errors.length) return json(req, { error: errors.join(". ") }, 422);

  try {
    const [existing] = await db(`subscribers?select=id,status&email_lower=eq.${encodeURIComponent(email)}`);
    // Do not reveal whether an address is already subscribed.
    if (existing?.status === "active") return json(req, GENERIC);

    const token = randomToken();
    const row = {
      subscriber_type: subscriberType, institution_name: institutionName || null,
      email, full_name: str(b.full_name, 120) || null, country: str(b.country, 80) || null, region: region || null,
      discipline, extra_disciplines: extra.slice(0, 3), career_stages: careerStages,
      opportunity_types: types, phone: phone || null, whatsapp_opt_in: phone ? b.whatsapp_opt_in === true : false,
      consent_version: cfg.consentVersion, consent_at: new Date().toISOString(),
      status: "pending", confirm_token_hash: await sha256(token),
      confirm_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    };

    let id: string;
    if (existing) {
      if (await recentEmails(existing.id, "confirm", 24) >= 3) return json(req, GENERIC);
      await db(`subscribers?id=eq.${existing.id}`, { method: "PATCH", body: row });
      id = existing.id;
    } else {
      [{ id }] = await db("subscribers", { method: "POST", body: [row] });
    }

    // The institution's name is left out of this email: it goes to an unconfirmed address,
    // so free text typed by whoever filled in the form must not appear in it.
    const link = `${cfg.functionsUrl}/confirm?id=${id}&t=${token}`;
    await sendEmail({
      to: email, kind: "confirm", subscriberId: id,
      subject: "Confirm your BioMatch opportunity alerts",
      html: emailShell(`<p>Hello${row.full_name ? ` ${esc(row.full_name.split(" ")[0])}` : ""},</p>
<p>Please confirm you want ${isInstitution ? "your institution to receive " : ""}verified <b>${esc(discipline)}</b> opportunities for <b>${esc(careerStages.join(", "))}</b> applicants, sent on Tuesdays and Fridays.</p>
<p><a href="${esc(link)}" style="display:inline-block;padding:10px 16px;background:#0A2563;color:#fff;text-decoration:none;border-radius:4px">Confirm my subscription</a></p>
<p style="font-size:13px;color:#5b6b63">This link expires in 48 hours.</p>`),
      text: `Confirm your BioMatch alerts (${discipline}, ${careerStages.join(", ")}): ${link}\nThis link expires in 48 hours.\n\n${socialFooterText()}`,
    });
    return json(req, GENERIC);
  } catch (e) {
    console.error(e);
    return json(req, { error: "We could not complete your registration right now. Please try again later." }, 500);
  }
});
