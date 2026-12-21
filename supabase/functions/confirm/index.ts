// GET /functions/v1/confirm?id=…&t=… — activates a subscription, then returns to the site.
import { cfg, db, redirect, sha256, timingSafeEqual } from "../_shared/core.ts";

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const id = url.searchParams.get("id") ?? "";
  const token = url.searchParams.get("t") ?? "";
  const back = (state: string) => redirect(`${cfg.siteUrl}?subscription=${state}`);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !token) return back("invalid");

  try {
    const [sub] = await db(`subscribers?select=id,status,confirm_token_hash,confirm_expires_at&id=eq.${id}`);
    if (!sub) return back("invalid");
    if (sub.status === "active") return back("confirmed");
    if (!sub.confirm_token_hash || new Date(sub.confirm_expires_at) < new Date()) return back("expired");
    if (!timingSafeEqual(await sha256(token), sub.confirm_token_hash)) return back("invalid");

    await db(`subscribers?id=eq.${id}`, {
      method: "PATCH",
      body: { status: "active", confirmed_at: new Date().toISOString(), confirm_token_hash: null, confirm_expires_at: null },
    });
    return back("confirmed");
  } catch (e) {
    console.error(e);
    return back("error");
  }
});
