/*
 * Cloud sequence steps 4 and 5 mock tests (December 2, 2026).
 *
 * Covers the December Worker batch against BOTH Worker sources
 * (worker.live-current.js, which deploys, and worker.js, the repo
 * source of truth):
 * - v152 fixes: fail-closed public rate limit, lowercased
 *   admin-issued email.
 * - v019 (December 5, 2026): the access-code routes are removed;
 *   both answer the ordinary not-found shape, and the recover
 *   route carries the audit's global daily guard.
 * - Companion prompt batch: custom name, per-message GLP-1 context,
 *   the Kitchen link (recipe names in the system prompt), memory
 *   medication/dose/shotDay fields, the /api/portal route shape.
 * - Subscription lock: Stripe lifecycle webhook handlers, the
 *   effective status (period end, 7 day failed-payment grace), the
 *   /api/subscription/status endpoint.
 * - FatSecret barcode fallback: 503 while unconfigured; with stubbed
 *   credentials, the OAuth exchange and barcode normalization.
 *
 * Everything external is stubbed: KV in memory, fetch per case, the
 * Stripe signature computed with a test webhook secret. No network,
 * no real secrets.
 *
 * Run: node tests/cloud-steps45.test.mjs   (from millrjess-site/)
 */

import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { createHmac } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORKER_FILES = [
  path.join(here, "..", "tracker-app", "worker.live-current.js"),
  path.join(here, "..", "tracker-app", "worker.js"),
];

const ORIGIN = "https://millerwebcare.com";
const WORKER_HOST = "https://github-fetcher.millrjess.workers.dev";
const WEBHOOK_SECRET = "whsec_test_only";

let instanceCounter = 0;
const tempModules = [];
async function loadWorker(file) {
  const src = readFileSync(file, "utf8");
  const tmp = path.join(tmpdir(), "steps45-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// steps45 test instance " + instanceCounter + "\n");
  tempModules.push(tmp);
  const mod = await import(pathToFileURL(tmp).href);
  return mod.default;
}

function makeKV() {
  const map = new Map();
  const ttls = new Map();
  return {
    map,
    ttls,
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v, opts) { map.set(k, String(v)); if (opts && typeof opts.expirationTtl === "number") ttls.set(k, opts.expirationTtl); },
    async delete(k) { map.delete(k); },
  };
}

function makeEnv(opts = {}) {
  const users = makeKV();
  const rateLimits = opts.throwingRateLimits
    ? { map: new Map(), async get() { throw new Error("KV down"); }, async put() { throw new Error("KV down"); }, async delete() {} }
    : makeKV();
  const aiCalls = [];
  const env = {
    USERS: users,
    RATE_LIMITS: rateLimits,
    AUTH_TOKEN: "master-token-for-tests",
    ADMIN_SECRET: "admin-secret-for-tests",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    AI: { run: async (model, opts) => { aiCalls.push(opts); return { response: "stub reply" }; } },
  };
  if (opts.fatSecret) {
    env.FATSECRET_CLIENT_ID = "fs-client-id";
    env.FATSECRET_CLIENT_SECRET = "fs-client-secret";
  }
  return { env, users, rateLimits, aiCalls };
}

function noFetch() {
  return async (url) => { throw new Error("Unexpected fetch in test: " + String(url)); };
}

function fatSecretFetch(mode) {
  return async (url, opts = {}) => {
    const u = String(url);
    if (u === "https://oauth.fatsecret.com/connect/token") {
      const auth = (opts.headers && opts.headers.Authorization) || "";
      if (!auth.startsWith("Basic ")) throw new Error("FatSecret token call missing Basic auth");
      return Response.json({ access_token: "fs-token", expires_in: 3600, token_type: "Bearer" });
    }
    if (u.startsWith("https://platform.fatsecret.com/rest/food/barcode/find-by-id/v2")) {
      if (!String(u).includes("barcode=0012345678905")) throw new Error("barcode not padded to GTIN-13: " + u);
      if (mode === "missing") return Response.json({ error: { code: 106, message: "No food found" } });
      return Response.json({
        food: {
          food_id: "12345",
          food_name: "Test Granola Bar",
          brand_name: "Test Brand",
          food_type: "Brand",
          servings: {
            serving: [
              { serving_id: "1", serving_description: "100 g", metric_serving_amount: "100.000", metric_serving_unit: "g", calories: "450", protein: "10.00", carbohydrate: "60.00", fat: "18.00", fiber: "5.00", sugar: "20.00", sodium: "300" },
              { serving_id: "2", serving_description: "1 bar", metric_serving_amount: "45.000", metric_serving_unit: "g", is_default: "true", calories: "203", protein: "4.50", carbohydrate: "27.00", fat: "8.10", fiber: "2.25", sugar: "9.00", sodium: "135" },
            ],
          },
        },
      });
    }
    throw new Error("Unexpected fetch in test: " + u);
  };
}

function req(pathname, { method = "GET", token, body, headers = {} } = {}) {
  const h = { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.10", ...headers };
  if (token) h["X-Auth-Token"] = token;
  if (body !== undefined) h["Content-Type"] = "application/json";
  return new Request(WORKER_HOST + pathname, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function stripeEvent(type, object) {
  const body = JSON.stringify({ type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", WEBHOOK_SECRET).update(t + "." + body).digest("hex");
  return new Request(WORKER_HOST + "/api/webhook/stripe", {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": "t=" + t + ",v1=" + sig, Origin: ORIGIN },
    body,
  });
}

async function seedUser(users, token, fields) {
  const user = { email: "buyer@example.com", plan: "monthly", created: new Date().toISOString(), status: "active", ...fields };
  await users.put("user:" + token, JSON.stringify(user));
  if (user.email) await users.put("email:" + user.email, token);
  if (user.stripeCustomerId) await users.put("stripecust:" + user.stripeCustomerId, token);
  return user;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const DAY = 24 * 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

const cases = [
  {
    name: "status endpoint: active website subscriber",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_active", {});
      const res = await worker.fetch(req("/api/subscription/status", { token: "tok_active" }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(data.status === "active", "expected active, got " + data.status);
      assert(data.endsAt === null, "expected endsAt null");
    },
  },
  {
    name: "status endpoint: cancel at period end stays active until the date",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_cancel", { subStatus: "active", subCancelAtPeriodEnd: true, subPeriodEnd: iso(Date.now() + 10 * DAY) });
      const res = await worker.fetch(req("/api/subscription/status", { token: "tok_cancel" }), env);
      const data = await res.json();
      assert(data.status === "active", "expected active, got " + data.status);
      assert(data.cancelAtPeriodEnd === true, "expected cancelAtPeriodEnd true");
      assert(typeof data.endsAt === "string" && data.endsAt.length > 0, "expected endsAt date");
    },
  },
  {
    name: "status endpoint: canceled past period end is ended",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_dead", { subStatus: "canceled", subPeriodEnd: iso(Date.now() - DAY) });
      const res = await worker.fetch(req("/api/subscription/status", { token: "tok_dead" }), env);
      const data = await res.json();
      assert(data.status === "ended", "expected ended, got " + data.status);
    },
  },
  {
    name: "status endpoint: failed payment grace at 3 days, ended at 8 days",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_grace", { paymentFailedAt: iso(Date.now() - 3 * DAY) });
      await seedUser(users, "tok_late", { paymentFailedAt: iso(Date.now() - 8 * DAY) });
      const g = await (await worker.fetch(req("/api/subscription/status", { token: "tok_grace" }), env)).json();
      const l = await (await worker.fetch(req("/api/subscription/status", { token: "tok_late" }), env)).json();
      assert(g.status === "grace", "expected grace, got " + g.status);
      assert(l.status === "ended", "expected ended, got " + l.status);
    },
  },
  {
    name: "status endpoint: auth shapes (none 401, unknown 404, master active)",
    async run(worker) {
      const { env } = makeEnv();
      const none = await worker.fetch(req("/api/subscription/status", {}), env);
      assert(none.status === 401, "expected 401, got " + none.status);
      const unknown = await worker.fetch(req("/api/subscription/status", { token: "tok_nope_nope" }), env);
      assert(unknown.status === 404, "expected 404, got " + unknown.status);
      const master = await worker.fetch(req("/api/subscription/status", { token: "master-token-for-tests" }), env);
      const data = await master.json();
      assert(master.status === 200 && data.status === "active", "expected master active");
    },
  },
  {
    name: "chat gate: ended token refused, grace and active tokens pass",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_ended", { subEndedAt: iso(Date.now() - DAY) });
      await seedUser(users, "tok_grace2", { paymentFailedAt: iso(Date.now() - 2 * DAY) });
      await seedUser(users, "tok_ok", {});
      const chat = (t) => worker.fetch(req("/api/chat", { method: "POST", token: t, body: { messages: [{ role: "user", content: "hello" }] } }), env);
      assert((await chat("tok_ended")).status === 401, "ended token must be refused");
      assert((await chat("tok_grace2")).status === 200, "grace token must pass");
      assert((await chat("tok_ok")).status === 200, "active token must pass");
    },
  },
  {
    name: "v019: code request route is removed and answers not found",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_act2", { email: "active@example.com" });
      const anon = await worker.fetch(req("/api/code/request", { method: "POST", body: { email: "active@example.com" } }), env);
      assert(anon.status === 401, "anonymous callers meet the token gate now, got " + anon.status);
      const res = await worker.fetch(req("/api/code/request", { method: "POST", token: "master-token-for-tests", body: { email: "active@example.com" } }), env);
      assert(res.status === 404, "expected 404 past the gate, got " + res.status);
      const data = await res.json();
      assert(data.error === "Not found", "expected the ordinary not-found shape, got " + JSON.stringify(data));
      assert(![...users.map.keys()].some((k) => k.startsWith("code:")), "no code record may be written");
    },
  },
  {
    name: "v019: code redeem route is removed and answers not found",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_dev", { email: "dev@example.com" });
      const res = await worker.fetch(req("/api/code/redeem", { method: "POST", token: "master-token-for-tests", body: { code: "123456", deviceId: "device-A" } }), env);
      assert(res.status === 404, "expected 404, got " + res.status);
      const data = await res.json();
      assert(data.error === "Not found", "expected the ordinary not-found shape, got " + JSON.stringify(data));
    },
  },
  {
    name: "v019: recover global daily guard answers the not-found shape past the cap",
    async run(worker) {
      const { env, users, rateLimits } = makeEnv();
      await seedUser(users, "tok_rec", { email: "rec@example.com" });
      const okRes = await worker.fetch(req("/api/recover", { method: "POST", body: { email: "rec@example.com" } }), env);
      const okData = await okRes.json();
      assert(okData.found === true && typeof okData.link === "string", "under the cap, recover must answer with the link, got " + JSON.stringify(okData));
      rateLimits.map.set("public-global:" + new Date().toISOString().slice(0, 10), "200");
      const capped = await worker.fetch(req("/api/recover", { method: "POST", body: { email: "rec@example.com" } }), env);
      const cappedData = await capped.json();
      assert(capped.status === 200 && cappedData.found === false, "past the cap, recover must answer the not-found shape, got " + capped.status + " " + JSON.stringify(cappedData));
    },
  },
  {
    name: "webhook: checkout records the Stripe customer and subscription",
    async run(worker) {
      const { env, users } = makeEnv();
      const res = await worker.fetch(stripeEvent("checkout.session.completed", {
        customer: "cus_1", subscription: "sub_1", amount_total: 399,
        customer_details: { email: "Buyer@Example.com" },
      }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const token = await users.get("email:buyer@example.com");
      assert(!!token, "email index must exist");
      const user = JSON.parse(await users.get("user:" + token));
      assert(user.stripeCustomerId === "cus_1", "customer id must be stored");
      assert(user.stripeSubscriptionId === "sub_1", "subscription id must be stored");
      assert((await users.get("stripecust:cus_1")) === token, "customer index must point at the token");
    },
  },
  {
    name: "webhook: cancel at period end, then deletion ends access",
    async run(worker) {
      const { env, users } = makeEnv();
      await worker.fetch(stripeEvent("checkout.session.completed", {
        customer: "cus_2", subscription: "sub_2", amount_total: 399,
        customer_details: { email: "two@example.com" },
      }), env);
      const token = await users.get("email:two@example.com");
      const futureEnd = Math.floor((Date.now() + 10 * DAY) / 1000);
      await worker.fetch(stripeEvent("customer.subscription.updated", {
        id: "sub_2", customer: "cus_2", status: "active", cancel_at_period_end: true, current_period_end: futureEnd,
      }), env);
      let data = await (await worker.fetch(req("/api/subscription/status", { token }), env)).json();
      assert(data.status === "active" && data.cancelAtPeriodEnd === true, "cancel at period end must stay active, got " + JSON.stringify(data));
      await worker.fetch(stripeEvent("customer.subscription.deleted", {
        id: "sub_2", customer: "cus_2", status: "canceled", current_period_end: Math.floor((Date.now() - 3600000) / 1000),
      }), env);
      data = await (await worker.fetch(req("/api/subscription/status", { token }), env)).json();
      assert(data.status === "ended", "deleted subscription must read ended, got " + data.status);
    },
  },
  {
    name: "webhook: failed payment enters grace, a paid invoice clears it",
    async run(worker) {
      const { env, users } = makeEnv();
      await worker.fetch(stripeEvent("checkout.session.completed", {
        customer: "cus_3", subscription: "sub_3", amount_total: 2999,
        customer_details: { email: "three@example.com" },
      }), env);
      const token = await users.get("email:three@example.com");
      await worker.fetch(stripeEvent("invoice.payment_failed", { customer: "cus_3" }), env);
      let data = await (await worker.fetch(req("/api/subscription/status", { token }), env)).json();
      assert(data.status === "grace", "expected grace, got " + data.status);
      await worker.fetch(stripeEvent("invoice.paid", { customer: "cus_3" }), env);
      data = await (await worker.fetch(req("/api/subscription/status", { token }), env)).json();
      assert(data.status === "active", "expected active after payment, got " + data.status);
    },
  },
  {
    name: "webhook: resubscribe reactivates the token the device already holds",
    async run(worker) {
      const { env, users } = makeEnv();
      await worker.fetch(stripeEvent("checkout.session.completed", {
        customer: "cus_4", subscription: "sub_4", amount_total: 399,
        customer_details: { email: "four@example.com" },
      }), env);
      const oldToken = await users.get("email:four@example.com");
      await worker.fetch(stripeEvent("customer.subscription.deleted", {
        id: "sub_4", customer: "cus_4", status: "canceled", current_period_end: Math.floor((Date.now() - 3600000) / 1000),
      }), env);
      let data = await (await worker.fetch(req("/api/subscription/status", { token: oldToken }), env)).json();
      assert(data.status === "ended", "setup: expected ended, got " + data.status);
      await worker.fetch(stripeEvent("checkout.session.completed", {
        customer: "cus_4", subscription: "sub_5", amount_total: 399,
        customer_details: { email: "four@example.com" },
      }), env);
      data = await (await worker.fetch(req("/api/subscription/status", { token: oldToken }), env)).json();
      assert(data.status === "active", "the held token must lift on resubscribe, got " + data.status);
    },
  },
  {
    name: "portal route: per-user token without the Stripe secret answers 503, master answers 400",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_portal", {});
      const res = await worker.fetch(req("/api/portal", { method: "POST", token: "tok_portal" }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
      const data = await res.json();
      assert(data.error === "Billing portal is not set up yet.", "wrong portal wording: " + data.error);
      const master = await worker.fetch(req("/api/portal", { method: "POST", token: "master-token-for-tests" }), env);
      assert(master.status === 400, "expected 400 for the master token, got " + master.status);
    },
  },
  {
    name: "chat prompt: Kitchen link, custom name, and GLP-1 context reach the model",
    async run(worker) {
      const { env, users, aiCalls } = makeEnv();
      await seedUser(users, "tok_chat", {});
      const res = await worker.fetch(req("/api/chat", {
        method: "POST", token: "tok_chat",
        body: {
          messages: [{ role: "user", content: "What should I cook tonight?" }],
          companionName: "Ruby",
          context: { medication: "Zepbound", dose: "5 mg", shotDay: "Wednesday", proteinLogged: 40, proteinTarget: 90, waterOz: 32 },
        },
      }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(aiCalls.length === 1, "AI must be called once");
      const system = aiCalls[0].messages[0].content;
      assert(system.includes("Your name is Ruby."), "custom name missing from the prompt");
      assert(system.includes("New Chapter Kitchen"), "Kitchen link missing from the prompt");
      assert(system.includes("Greek Yogurt Berry Bowl"), "recipe names missing from the prompt");
      assert(system.includes("Medication: Zepbound 5 mg"), "GLP-1 context missing from the prompt");
      assert(system.includes("Protein today: 40g of 90g target"), "protein context missing from the prompt");
    },
  },
  {
    name: "memory: medication, dose, and shot day round trip",
    async run(worker) {
      const { env, users } = makeEnv();
      await seedUser(users, "tok_mem", {});
      const save = await worker.fetch(req("/api/memory", {
        method: "POST", token: "tok_mem",
        body: { name: "Sam", goals: "strength", preferences: "", notes: "", medication: "Zepbound", dose: "5 mg", shotDay: "Wednesday" },
      }), env);
      assert(save.status === 200, "expected save 200, got " + save.status);
      const got = await (await worker.fetch(req("/api/memory", { token: "tok_mem" }), env)).json();
      assert(got.profile && got.profile.medication === "Zepbound", "medication must round trip");
      assert(got.profile.dose === "5 mg" && got.profile.shotDay === "Wednesday", "dose and shot day must round trip");
    },
  },
  {
    name: "v152 fix: the public rate limit fails closed on a KV outage",
    async run(worker) {
      const { env } = makeEnv({ throwingRateLimits: true });
      // v019: the case now exercises /api/play/verify, the public
      // route that still runs through checkPublicRateLimit (the
      // code routes it used before are removed).
      const res = await worker.fetch(req("/api/play/verify", { method: "POST", body: { purchaseToken: "x" } }), env);
      assert(res.status === 429, "expected 429 (fail closed), got " + res.status);
    },
  },
  {
    name: "v152 fix: admin-issued email is stored lowercased",
    async run(worker) {
      const { env, users } = makeEnv();
      const res = await worker.fetch(new Request(WORKER_HOST + "/api/admin/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Secret": "admin-secret-for-tests", Origin: ORIGIN },
        body: JSON.stringify({ email: "MixedCase@Example.com", plan: "monthly" }),
      }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      const user = JSON.parse(await users.get("user:" + data.token));
      assert(user.email === "mixedcase@example.com", "expected lowercased email, got " + user.email);
    },
  },
  {
    name: "fatsecret: unconfigured answers 503",
    async run(worker) {
      const { env } = makeEnv();
      const res = await worker.fetch(req("/api/fatsecret/barcode", { method: "POST", body: { barcode: "012345678905" } }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
    },
  },
  {
    name: "fatsecret: configured lookup normalizes the food",
    async run(worker) {
      const { env } = makeEnv({ fatSecret: true });
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/barcode", { method: "POST", body: { barcode: "012345678905" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(data.food && data.food.source === "FatSecret", "expected a FatSecret food");
      assert(data.food.name === "Test Granola Bar" && data.food.brand === "Test Brand", "name and brand must map");
      assert(data.food.perServing.kcal === 203 && data.food.perServing.protein === 4.5, "per serving values must map");
      assert(data.food.per100.kcal === 450, "the 100 g serving must map to per100");
      assert(Math.abs(data.food.perServing.sodium - 0.135) < 1e-9, "sodium must convert mg to g, got " + data.food.perServing.sodium);
    },
  },
  {
    name: "fatsecret: an unknown barcode answers 404",
    async run(worker) {
      const { env } = makeEnv({ fatSecret: true });
      globalThis.fetch = fatSecretFetch("missing");
      const res = await worker.fetch(req("/api/fatsecret/barcode", { method: "POST", body: { barcode: "012345678905" } }), env);
      assert(res.status === 404, "expected 404, got " + res.status);
    },
  },
];

let passed = 0;
let failed = 0;
for (const file of WORKER_FILES) {
  const label = path.basename(file);
  for (const c of cases) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = noFetch();
    try {
      const worker = await loadWorker(file);
      await c.run(worker);
      passed++;
      console.log("PASS [" + label + "] " + c.name);
    } catch (e) {
      failed++;
      console.log("FAIL [" + label + "] " + c.name + " :: " + (e && e.message));
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
}
for (const tmp of tempModules) { try { rmSync(tmp); } catch {} }
console.log("\nCloud steps 4-5 mock tests: " + passed + " passed, " + failed + " failed, " + (passed + failed) + " total (" + cases.length + " cases x " + WORKER_FILES.length + " Worker files).");
process.exit(failed ? 1 : 0);
