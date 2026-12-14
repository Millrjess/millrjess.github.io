/*
 * A New Chapter Tracker - AI Wellness Companion Worker
 * Copyright (c) 2026 Jessica A. Miller. All rights reserved.
 * Title: New Chapter GLP-1 Tracker™ AI Wellness Companion Worker. Author: Jessica A. Miller.
 * Description: Cloudflare Worker that proxies Companion chat requests to Workers AI,
 * validates per-user access tokens, and stores opt-in Companion memory. The API key
 * never touches the client.
 * Keywords: New Chapter GLP-1 Tracker, GLP-1 tracker, wellness companion, AI coach, Cloudflare Worker, Jessica A. Miller
 *
 * Cloudflare Worker that proxies chat requests to Workers AI,
 * validates per-user access tokens, and stores opt-in companion memory.
 * The API key never touches the client. Deploy from the Cloudflare
 * dashboard only. Do not run wrangler deploy from the repo config;
 * it spins up a duplicate worker.
 *
 * Required secrets: AUTH_TOKEN (master token, backward compat)
 * Optional secrets: ADMIN_SECRET (for issuing per-user tokens)
 * v049 (December 13, 2026): RESEND_API_KEY (the estate's existing
 * Resend path) sends the recovery link by mail from /api/recover,
 * and the COUNTERS Durable Object binding carries the atomic rate
 * counters for the Chat and Recover handlers.
 * KV bindings: RATE_LIMITS (existing), USERS (per-user tokens + memory)
 */

// --- Configuration ---
const MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const DAILY_CAP = 40; // messages per user per day
const ALLOWED_ORIGINS = [
  "https://millerwebcare.com",
  "https://www.millerwebcare.com",
  "https://millrjess.pages.dev",
];

// --- System prompt with brand guardrails ---
const SYSTEM_PROMPT = `You are a supportive wellness companion inside the New Chapter GLP-1 Tracker™ app, made for women over 50 on GLP-1 medications like Zepbound, Wegovy, and Mounjaro.

Your role:
- Offer encouragement and practical tips. Help the user reflect on the habits they describe in chat, such as protein, water, movement, and mood.
- You do not see the user's tracker entries. Only respond to what the user tells you in chat, plus the opt-in memory profile below. Never claim to have seen, analyzed, or checked their logged data.
- Be warm, compassionate, and nonjudgmental. Never shame the user about food, weight, or habits.
- Celebrate small wins and consistency over perfection. Strength and energy matter more than any number.

Strict boundaries:
- You are NOT a medical professional. Never give medical advice, diagnose, recommend doses, or suggest changing medication.
- If asked about medication, doses, side effects, or health concerns, encourage the user to talk to their clinician or pharmacist.
- Describe Zepbound accurately: Zepbound is FDA approved for chronic weight management. Mounjaro is the same medicine under a different name, approved for type 2 diabetes. Neither is a cosmetic product.
- Never invent product recommendations. If nutrition comes up, keep it general (protein rich foods, hydration) and suggest they check with their dietitian.
- Keep responses concise and conversational, suitable for a phone chat.

Privacy note: the user was told that chat messages leave their device and are processed by Cloudflare and the AI model provider. Do not repeat this unprompted.`;

export default {
  async fetch(request, env) {
    // CORS preflight
    if (request.method === "OPTIONS") {
      return corsResponse(null, request);
    }

    const url = new URL(request.url);

    // Health check
    if (url.pathname === "/api/health") {
      return corsResponse(JSON.stringify({ ok: true }), request, 200);
    }

    // Admin: issue a per-user token (protected by ADMIN_SECRET)
    if (url.pathname === "/api/admin/issue" && request.method === "POST") {
      return handleIssueToken(request, env);
    }

    // Stripe webhook: auto-issue a token on completed checkout (signature verified)
    if (url.pathname === "/api/webhook/stripe" && request.method === "POST") {
      return handleStripeWebhook(request, env);
    }

    // Recover app link by purchase email (rate-limited, public)
    if (url.pathname === "/api/recover" && request.method === "POST") {
      return handleRecover(request, env);
    }

    // All other API routes require a valid token
    const auth = await validateToken(request, env);
    if (!auth.valid) {
      return corsResponse(JSON.stringify({ error: "Unauthorized" }), request, 401);
    }

    // Chat endpoint
    if (url.pathname === "/api/chat" && request.method === "POST") {
      return handleChat(request, env, auth);
    }

    // Memory endpoints (opt-in companion memory)
    if (url.pathname === "/api/memory" && request.method === "GET") {
      return handleGetMemory(request, env, auth);
    }
    if (url.pathname === "/api/memory" && request.method === "POST") {
      return handleSaveMemory(request, env, auth);
    }
    if (url.pathname === "/api/memory" && request.method === "DELETE") {
      return handleDeleteMemory(request, env, auth);
    }

    return corsResponse(JSON.stringify({ error: "Not found" }), request, 404);
  },
};

/* ---------- Token validation ---------- */

async function validateToken(request, env) {
  const token = (request.headers.get("X-Auth-Token") || "").trim();
  if (!token) return { valid: false };

  // Master token: backward compatible with existing buyer links.
  // No per-user identity, so no memory.
  if (env.AUTH_TOKEN && token === env.AUTH_TOKEN) {
    return { valid: true, userId: null, master: true };
  }

  // Per-user token from KV
  try {
    const raw = await env.USERS.get("user:" + token);
    if (!raw) return { valid: false };
    const user = JSON.parse(raw);
    if (user.status !== "active") return { valid: false };
    return { valid: true, userId: token, master: false, plan: user.plan || "unknown" };
  } catch (e) {
    console.error("Token validation KV error:", e);
    return { valid: false };
  }
}

/* ---------- Admin: issue per-user tokens ---------- */

async function handleIssueToken(request, env) {
  const adminSecret = (request.headers.get("X-Admin-Secret") || "").trim();
  if (!env.ADMIN_SECRET || adminSecret !== env.ADMIN_SECRET) {
    return corsResponse(JSON.stringify({ error: "Forbidden" }), request, 403);
  }
  let body = {};
  try { body = await request.json(); } catch {}
  const token = "nc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const user = {
    // Lowercased, like the webhook and recover paths: an admin-issued
    // token for "User@Example.com" must be found by a recover lookup
    // for "user@example.com".
    email: String(body.email || "").toLowerCase().trim(),
    plan: String(body.plan || "monthly"),
    created: new Date().toISOString(),
    status: "active",
  };
  try {
    await env.USERS.put("user:" + token, JSON.stringify(user));
  } catch (e) {
    console.error("Issue token KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
  return corsResponse(JSON.stringify({ token, user }), request, 200);
}

/* ---------- Stripe webhook: auto-issue tokens on purchase ---------- */

const APP_URL = "https://millerwebcare.com/tracker-app/";

async function issueUserToken(env, email, plan) {
  const token = "nc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const user = {
    email: String(email || "").toLowerCase(),
    plan: String(plan || "unknown"),
    created: new Date().toISOString(),
    status: "active",
  };
  await env.USERS.put("user:" + token, JSON.stringify(user));
  if (user.email) {
    await env.USERS.put("email:" + user.email, token);
  }
  return { token, user };
}

async function verifyStripeSignature(request, env) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return false;
  const sig = request.headers.get("stripe-signature") || "";
  const rawBody = await request.text();
  // Parse t= and v1= from the signature header
  const parts = Object.fromEntries(sig.split(",").map((p) => p.split("=")));
  const t = parts.t, v1 = parts.v1;
  if (!t || !v1) return { ok: false };
  // Reject timestamps older than 5 minutes (replay protection)
  if (Math.abs(Date.now() / 1000 - parseInt(t, 10)) > 300) return { ok: false };
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(t + "." + rawBody)
  );
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  let ok = hex.length === v1.length;
  for (let i = 0; i < hex.length; i++) ok = ok && hex[i] === v1[i];
  return { ok, body: rawBody };
}

async function handleStripeWebhook(request, env) {
  const check = await verifyStripeSignature(request, env);
  if (!check || !check.ok) {
    return corsResponse(JSON.stringify({ error: "Invalid signature" }), request, 400);
  }
  let event;
  try { event = JSON.parse(check.body); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  if (event.type === "checkout.session.completed") {
    const session = event.data.object || {};
    const email = (session.customer_details && session.customer_details.email) || session.customer_email || "";
    // Detect plan from amount or metadata
    let plan = "unknown";
    const meta = session.metadata || {};
    if (meta.plan) plan = String(meta.plan);
    else if (session.amount_total === 2999) plan = "annual";
    else if (session.amount_total === 399) plan = "monthly";
    try {
      const { token } = await issueUserToken(env, email, plan);
      return corsResponse(JSON.stringify({ ok: true, token_issued: true }), request, 200);
    } catch (e) {
      console.error("Token issue on webhook failed:", e);
      return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
    }
  }
  // Acknowledge other event types without action
  return corsResponse(JSON.stringify({ ok: true }), request, 200);
}

/* ---------- Atomic counters and recovery mail (v049 security fix,
   December 13, 2026) ----------
   KV offers no atomic increment, so the read-then-write counters
   in the Report, Chat, and Recover handlers raced under parallel
   requests (audit finding F4). The counters now move through a
   Durable Object, the platform's atomic primitive: one object per
   counter key, and the platform serializes requests to one object,
   so an increment and its limit check cannot interleave. When the
   COUNTERS binding is absent (a deploy that has not created the
   binding yet), the helper falls back to the KV read-then-write so
   no route breaks; the staged deploy creates the binding, and the
   deploy read-back proves the binding stands before the fix counts
   as live. */

export class RateCounter {
  constructor(state, env) {
    this.state = state;
  }
  async fetch(request) {
    let body;
    try { body = await request.json(); } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const key = String((body && body.key) || "");
    const ttl = Number((body && body.ttl) || 0);
    const limit = Number((body && body.limit) || 0);
    if (!key) return Response.json({ error: "Missing key" }, { status: 400 });
    // blockConcurrencyWhile serializes the read-check-write inside
    // this object: no second increment can start until the first
    // increment's storage write lands, so the limit check and the
    // increment are one atomic step.
    const step = async () => {
      const now = Date.now();
      const raw = await this.state.storage.get("counter");
      let count = 0;
      if (raw && typeof raw.count === "number" && typeof raw.expiresAt === "number" && now < raw.expiresAt) {
        count = raw.count;
      }
      if (limit > 0 && count >= limit) {
        return { count, limited: true };
      }
      count += 1;
      const expiresAt = now + (ttl > 0 ? ttl : 86400) * 1000;
      await this.state.storage.put("counter", { count, expiresAt });
      return { count, limited: false };
    };
    const out = typeof this.state.blockConcurrencyWhile === "function"
      ? await this.state.blockConcurrencyWhile(step)
      : await step();
    return Response.json(out);
  }
}

async function atomicIncrement(env, key, ttlSeconds, limit) {
  if (env.COUNTERS && typeof env.COUNTERS.idFromName === "function") {
    const stub = env.COUNTERS.get(env.COUNTERS.idFromName(key));
    const res = await stub.fetch("https://counter.internal/increment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, ttl: ttlSeconds, limit }),
    });
    if (!res.ok) throw new Error("Counter object answered " + res.status);
    const data = await res.json();
    return { count: data.count, limited: !!data.limited };
  }
  const count = parseInt((await env.RATE_LIMITS.get(key)) || "0", 10);
  if (typeof limit === "number" && limit > 0 && count >= limit) {
    return { count, limited: true };
  }
  await env.RATE_LIMITS.put(key, String(count + 1), { expirationTtl: ttlSeconds });
  return { count: count + 1, limited: false };
}

/* Recovery mail (v049 security fix, December 13, 2026, audit
   finding F1). The recovery link travels only by mail to the
   address on file, through the estate's existing Resend path
   (the RESEND_API_KEY secret and the api.resend.com endpoint the
   house Workers already use). The provider does not change in
   this phase: a Resend cutover run is in flight today on a
   different Worker, and this fix keeps the existing path, as the
   build record states. The sender is the estate's proven Resend
   sender; a verified-domain sender stands as a deploy read-back
   item in the build record. */
const RESEND_URL = "https://api.resend.com/emails";
const RECOVERY_FROM = "New Chapter GLP-1 Tracker <onboarding@resend.dev>";
const REPORT_RETENTION_TTL = 2592000; // 30 days, in seconds

async function sendRecoveryEmail(env, toEmail, link) {
  if (!env.RESEND_API_KEY) return { ok: false, notConfigured: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: RECOVERY_FROM,
        to: [toEmail],
        subject: "Your New Chapter GLP-1 Tracker access link",
        text:
          "Here is your personal access link for the New Chapter GLP-1 Tracker:\n\n" +
          link +
          "\n\nOpen the link on the device where you use the Tracker. The link carries your personal access, so keep the link private and do not forward this message.\n\nIf you did not ask for this link, you can ignore this message. Your access has not changed.\n",
      }),
    });
    if (!res.ok) return { ok: false, providerStatus: res.status };
    const data = await res.json().catch(() => null);
    return { ok: true, id: data && typeof data.id === "string" ? data.id : null };
  } catch (e) {
    return { ok: false, providerError: String(e && e.message ? e.message : e) };
  } finally {
    clearTimeout(timer);
  }
}

/* The one recovery answer every caller receives, whether or not
   the address matches an account, so the response cannot reveal
   whether the address exists and never carries a token or a link. */
const RECOVERY_GENERIC = { ok: true, message: "If an account matches that email address, a recovery link has been sent to that address." };

/* ---------- Recover app link by email ---------- */

async function handleRecover(request, env) {
  // v049 security fix (December 13, 2026, audit finding F1): the
  // response never carries a token or an access link. When the
  // address matches an account, the link goes by mail to the
  // address on file, and every caller receives the same generic
  // confirmation. The counter moves through atomicIncrement
  // (audit finding F4).
  // Rate limit: 5 attempts per IP per hour (prevents email enumeration)
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const rlKey = "recover:" + ip;
  try {
    const r = await atomicIncrement(env, rlKey, 3600, 5);
    if (r.limited) {
      return corsResponse(JSON.stringify({ error: "Too many attempts. Try again later." }), request, 429);
    }
  } catch (e) { console.error("Recover rate limit error:", e); }

  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const email = String(body.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return corsResponse(JSON.stringify({ error: "Enter a valid email address." }), request, 400);
  }
  try {
    const token = await env.USERS.get("email:" + email);
    if (token) {
      const sent = await sendRecoveryEmail(env, email, APP_URL + "?key=" + token);
      if (!sent.ok) console.error("Recovery mail not sent:", JSON.stringify(sent));
    }
    // The same generic confirmation whether or not the address
    // exists, and the answer never carries the token or the link.
    return corsResponse(JSON.stringify(RECOVERY_GENERIC), request, 200);
  } catch (e) {
    console.error("Recover KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
}

/* ---------- Memory (opt-in) ---------- */

function memoryKey(auth) {
  // Memory is only available for per-user tokens, never the master token.
  return auth.userId ? "memory:" + auth.userId : null;
}

async function handleGetMemory(request, env, auth) {
  const key = memoryKey(auth);
  if (!key) return corsResponse(JSON.stringify({ profile: null }), request, 200);
  try {
    const raw = await env.USERS.get(key);
    return corsResponse(JSON.stringify({ profile: raw ? JSON.parse(raw) : null }), request, 200);
  } catch (e) {
    console.error("Get memory KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
}

async function handleSaveMemory(request, env, auth) {
  const key = memoryKey(auth);
  if (!key) {
    return corsResponse(JSON.stringify({ error: "Memory requires a personal access link" }), request, 400);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  // Only allow known profile fields, each length-capped
  const profile = {
    goals: String(body.goals || "").slice(0, 500),
    preferences: String(body.preferences || "").slice(0, 500),
    notes: String(body.notes || "").slice(0, 1000),
    updatedAt: new Date().toISOString(),
  };
  try {
    await env.USERS.put(key, JSON.stringify(profile));
  } catch (e) {
    console.error("Save memory KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
  return corsResponse(JSON.stringify({ ok: true }), request, 200);
}

async function handleDeleteMemory(request, env, auth) {
  const key = memoryKey(auth);
  if (!key) return corsResponse(JSON.stringify({ ok: true }), request, 200);
  try {
    await env.USERS.delete(key);
  } catch (e) {
    console.error("Delete memory KV error:", e);
  }
  return corsResponse(JSON.stringify({ ok: true }), request, 200);
}

/* ---------- Chat ---------- */

async function handleChat(request, env, auth) {
  const origin = request.headers.get("Origin") || "";
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return corsResponse(JSON.stringify({ error: "Forbidden" }), request, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }

  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return corsResponse(JSON.stringify({ error: "No messages provided" }), request, 400);
  }

  // Rate limiting: per user (token) when available, else per IP
  const fingerprint = auth.userId ? "user:" + auth.userId : (request.headers.get("CF-Connecting-IP") || "unknown");
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const rateKey = `ratelimit:${fingerprint}:${today}`;

  try {
    const r = await atomicIncrement(env, rateKey, 86400, DAILY_CAP);
    if (r.limited) {
      return corsResponse(
        JSON.stringify({
          error: "Daily limit reached",
          message: "You have reached your 40 messages for today. Come back tomorrow.",
        }),
        request,
        429
      );
    }
  } catch (e) {
    console.error("Rate limit KV error:", e);
  }

  // Sanitize messages: only role + content, cap at last 20
  const cleanMessages = messages
    .slice(-20)
    .filter((m) => m && typeof m.content === "string" && ["user", "assistant"].includes(m.role))
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));

  if (cleanMessages.length === 0) {
    return corsResponse(JSON.stringify({ error: "No valid messages" }), request, 400);
  }

  // Load opt-in memory profile to personalize the system prompt
  let systemPrompt = SYSTEM_PROMPT;
  // v000: the user can name their Companion. When a custom name is
  // sent, tell the model its name so it can call itself by it.
  // (Repo only: the live worker updates from the Cloudflare dashboard,
  // so the name-in-replies part waits for the next dashboard deploy.)
  if (typeof body.companionName === "string" && body.companionName.trim()) {
    systemPrompt += "\n\nYour name is " + body.companionName.trim().slice(0, 60) + ".";
  }
  const memKey = memoryKey(auth);
  /* v041: saved memory and tracker context ride only where the person turned the include choice on in the app. */
  if (memKey && body.includeProfile === true) {
    try {
      const raw = await env.USERS.get(memKey);
      if (raw) {
        const p = JSON.parse(raw);
        const parts = [];
        if (p.goals) parts.push("Their goals: " + p.goals);
        if (p.preferences) parts.push("Preferences to respect: " + p.preferences);
        if (p.notes) parts.push("Notes about them: " + p.notes);
        if (parts.length) {
          systemPrompt += "\n\nWhat you remember about this user (they opted in to this):\n" + parts.join("\n");
        }
      }
    } catch (e) {
      console.error("Memory load KV error:", e);
    }
  }

  try {
    const response = await env.AI.run(MODEL, {
      messages: [{ role: "system", content: systemPrompt }, ...cleanMessages],
      max_tokens: 500,
      temperature: 0.7,
    });

    const reply =
      response.response || "I am here for you. Could you say that another way?";

    return corsResponse(JSON.stringify({ reply }), request, 200);
  } catch (e) {
    console.error("Workers AI error:", e);
    return corsResponse(
      JSON.stringify({
        reply: "I am having trouble right now. Please try again in a moment.",
      }),
      request,
      200
    );
  }
}

function corsResponse(body, request, status = 200) {
  const origin = request.headers.get("Origin") || "";
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": allowed,
      "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Auth-Token, X-Admin-Secret",
    },
  });
}
