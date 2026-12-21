// Unsubscribe = permanent deletion of the subscriber record (NDPR / GDPR).
//   GET  ?id&t  -> redirect to the site, which shows a "Confirm unsubscribe" button
//                 (email security scanners pre-open links; a GET must never delete).
//   POST ?id&t  -> delete. Used by that button and by the inbox "Unsubscribe" button
//                 (RFC 8058 one-click: body "List-Unsubscribe=One-Click").
import { cfg, cors, db, json, redirect, timingSafeEqual, unsubscribeToken } from "../_shared/core.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const url = new URL(req.url);
  let id = url.searchParams.get("id") ?? "";
  let t = url.searchParams.get("t") ?? "";

  if (req.method === "GET") {
    return redirect(`${cfg.siteUrl}?unsubscribe=1&id=${encodeURIComponent(id)}&t=${encodeURIComponent(t)}`);
  }
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const b = await req.json().catch(() => ({}));
    id = b.id ?? id; t = b.t ?? t;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id) || !t || !timingSafeEqual(t, await unsubscribeToken(id))) {
    return json(req, { error: "This unsubscribe link is not valid." }, 400);
  }
  try {
    await db(`subscribers?id=eq.${id}`, { method: "DELETE", prefer: "return=minimal" });
    return json(req, { ok: true, message: "You have been unsubscribed and your data has been deleted." });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Please try again later." }, 500);
  }
});
