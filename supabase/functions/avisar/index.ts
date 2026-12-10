// avisar: phone notices for the Consola's team (invitations, mentions, messages).
// Only signed-in team members may call it. The notice keys (VAPID) are created by this function the first
// time it runs and kept in a private storage bucket that only the service role can read — no secret is typed anywhere.
//   { op:"key" }                              -> { key }            public key a browser needs to subscribe
//   { op:"send", to:[teamId], title, body, hilo } -> { sent, gone } sends to every device those people switched on
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = "https://iodljeikkzwiozbslmku.supabase.co";
const SB_PUBLISHABLE = "sb_publishable_s8HXMYPEyrjMnexrhRA0JA_vldoiYk3";
const BUCKET = "blu-secrets";
const FILE = "vapid.json";
const cors = {
  "Access-Control-Allow-Origin": "https://consola.agenciablu.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Any = any;
const admin = () => createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });

let cached: { publicKey: string; privateKey: string } | null = null;
async function keys(db: Any) {
  if (cached) return cached;
  const read = async () => {
    const r = await db.storage.from(BUCKET).download(FILE);
    if (r.error || !r.data) return null;
    try { const k = JSON.parse(await r.data.text()); return k && k.publicKey && k.privateKey ? k : null; } catch { return null; }
  };
  let k = await read();
  if (!k) {
    await db.storage.createBucket(BUCKET, { public: false }).catch(() => {});
    const fresh = webpush.generateVAPIDKeys();
    const up = await db.storage.from(BUCKET).upload(FILE, new Blob([JSON.stringify(fresh)], { type: "application/json" }), { upsert: false });
    k = up.error ? await read() : fresh; // if another call created it first, use that one
    if (!k) throw new Error("no se pudieron crear las llaves de avisos");
  }
  cached = k;
  return k;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") || "";
  const caller = createClient(SB_URL, SB_PUBLISHABLE, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const team = await caller.rpc("is_team");
  if (team.error || team.data !== true) return json({ error: "solo el equipo" }, 403);

  let body: Any = {};
  try { body = await req.json(); } catch { return json({ error: "json" }, 400); }
  const db = admin();
  try {
    const k = await keys(db);
    if (body.op === "key") return json({ key: k.publicKey });
    if (body.op !== "send") return json({ error: "op" }, 400);

    const to: string[] = Array.isArray(body.to) ? body.to.filter((x: Any) => typeof x === "string").slice(0, 40) : [];
    if (!to.length) return json({ sent: 0, gone: 0 });
    const payload = JSON.stringify({
      title: String(body.title || "Consola Operativa").slice(0, 80),
      body: String(body.body || "").slice(0, 180),
      hilo: String(body.hilo || "").slice(0, 80),
    });
    const rows = await db.from("records").select("id,data").eq("col", "push_subs");
    if (rows.error) throw rows.error;
    webpush.setVapidDetails("mailto:admin@agenciablu.com", k.publicKey, k.privateKey);
    let sent = 0, gone = 0;
    await Promise.all((rows.data || []).filter((r: Any) => r.data && to.includes(r.data.uid) && r.data.sub && r.data.sub.endpoint).map(async (r: Any) => {
      try { await webpush.sendNotification(r.data.sub, payload, { TTL: 3600, urgency: "high" }); sent++; }
      catch (e) {
        const code = (e as Any)?.statusCode;
        if (code === 404 || code === 410) { gone++; await db.from("records").delete().eq("col", "push_subs").eq("id", r.id); }
      }
    }));
    return json({ sent, gone });
  } catch (e) {
    return json({ error: String((e as Any)?.message || e).slice(0, 200) }, 500);
  }
});
