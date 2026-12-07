// orden-agent: private Claude relay for the "Order of the Day" page.
// Model: Claude Haiku 5.5 (the cheapest Claude model). Only the page owner's login may call it.
// The Anthropic key lives in the ANTHROPIC_API_KEY secret and never reaches the browser.
// The page speaks the OpenAI-style chat format (messages / tools / tool_calls); this function
// translates that to Anthropic's Messages API and back, so the page needs no other change.
const MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 2048;
const OWNER = "56eb6e8d-1f70-4e61-a780-b616e015bc8c";
const SB_URL = "https://iodljeikkzwiozbslmku.supabase.co";
const SB_PUBLISHABLE = "sb_publishable_s8HXMYPEyrjMnexrhRA0JA_vldoiYk3";
const cors = {
  "Access-Control-Allow-Origin": "https://consola.agenciablu.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Any = any;

const asText = (c: Any): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((p: Any) => (p && p.text) || "").join("") : c == null ? "" : String(c);

export function toAnthropic(body: Any) {
  const src: Any[] = Array.isArray(body.messages) ? body.messages : [];
  const system: string[] = [];
  const out: Any[] = [];
  const push = (role: "user" | "assistant", blocks: Any[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of src) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "system") { const t = asText(m.content); if (t) system.push(t); continue; }
    if (m.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: String(m.tool_call_id || ""), content: asText(m.content) || "ok" }]);
      continue;
    }
    if (m.role === "assistant") {
      const blocks: Any[] = [];
      const t = asText(m.content);
      if (t.trim()) blocks.push({ type: "text", text: t });
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        let input: Any = {};
        try { input = JSON.parse((c.function && c.function.arguments) || "{}"); } catch { input = {}; }
        if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
        blocks.push({ type: "tool_use", id: String(c.id), name: String(c.function && c.function.name), input });
      }
      push("assistant", blocks);
      continue;
    }
    const t = asText(m.content);
    if (t.trim()) push("user", [{ type: "text", text: t }]);
  }
  if (!out.length || out[0].role !== "user") out.unshift({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  const req: Any = { model: MODEL, max_tokens: MAX_TOKENS, messages: out };
  if (system.length) req.system = system.join("\n\n");
  const tools: Any[] = Array.isArray(body.tools) ? body.tools : [];
  if (tools.length) {
    req.tools = tools.map((t: Any) => {
      const f = t.function || t;
      return { name: f.name, description: f.description || "", input_schema: f.parameters || { type: "object", properties: {} } };
    });
  }
  return req;
}

export function fromAnthropic(r: Any) {
  const blocks: Any[] = Array.isArray(r && r.content) ? r.content : [];
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
  const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({
    id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input || {}) },
  }));
  const message: Any = { role: "assistant", content: text || null };
  if (calls.length) message.tool_calls = calls;
  return { model: r && r.model, choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop" }], usage: r && r.usage };
}

if (typeof Deno !== "undefined") Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const auth = req.headers.get("Authorization") || "";
    if (!/^Bearer\s+\S+/i.test(auth)) return json({ error: "forbidden" }, 403);
    const who = await fetch(SB_URL + "/auth/v1/user", { headers: { Authorization: auth, apikey: SB_PUBLISHABLE } });
    if (!who.ok) return json({ error: "forbidden" }, 403);
    const user = await who.json();
    if (!user || user.id !== OWNER) return json({ error: "forbidden" }, 403);

    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "no_key" }, 503);

    const payload = toAnthropic(await req.json());
    const up = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const raw = await up.text();
    if (!up.ok) {
      let msg = raw.slice(0, 500);
      try { msg = JSON.parse(raw).error.message || msg; } catch { /* keep raw */ }
      if (up.status === 401 || up.status === 403) return json({ error: "bad_key", message: msg }, 401);
      if (/credit balance/i.test(msg)) return json({ error: "no_balance", message: msg }, 402);
      if (up.status === 429 || up.status === 529) return json({ error: "rate_limited", message: msg }, 429);
      return json({ error: "upstream", status: up.status, message: msg }, 502);
    }
    return json(fromAnthropic(JSON.parse(raw)));
  } catch (e) {
    return json({ error: "server", message: String((e as Error)?.message || e) }, 500);
  }
});
