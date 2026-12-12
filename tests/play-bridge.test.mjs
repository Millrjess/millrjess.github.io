/*
 * Play bridge mock tests (rebuilt December 1, 2026).
 *
 * The October 31, 2026 mock harness (12 passed, 0 failed) no longer
 * exists anywhere; this is its replacement, run against the hand port
 * of the bridge into BOTH Worker sources (worker.live-current.js,
 * which deploys, and worker.js, the repo source of truth).
 *
 * Everything Google-side is stubbed: the OAuth token endpoint, the
 * subscriptionsv2 GET, and the acknowledge POST. KV is an in-memory
 * stub. No network, no secrets: the service account key is a throwaway
 * RSA key generated at test start, used only so the JWT signing code
 * has a real key to import.
 *
 * Run: node tests/play-bridge.test.mjs   (from millrjess-site/)
 * Exits 0 only when every case passes against both Worker files.
 */

import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { generateKeyPairSync, createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORKER_FILES = [
  path.join(here, "..", "tracker-app", "worker.live-current.js"),
  path.join(here, "..", "tracker-app", "worker.js"),
];

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const TEST_PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: "tracker-backend@new-chapter-tracker.iam.gserviceaccount.com",
  private_key: TEST_PEM,
});

const API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const PACKAGE = "com.anewchaptertracker.app";
const PRODUCT = "anewchapter_monthly";
const ORIGIN = "https://millerwebcare.com";
const WORKER_HOST = "https://github-fetcher.millrjess.workers.dev";

let instanceCounter = 0;
const tempModules = [];
async function loadWorker(file) {
  const src = readFileSync(file, "utf8");
  // A fresh module instance per case, so the in-isolate OAuth token
  // cache never leaks between cases. Each instance is written to its
  // own temp .mjs file; importing distinct paths is what makes each
  // import a distinct module. (A data: URL import also works, but an
  // error stack from inside the module then prints the whole encoded
  // source, which buries the test output.)
  const tmp = path.join(tmpdir(), "play-bridge-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// play-bridge test instance " + instanceCounter + "\n");
  tempModules.push(tmp);
  const mod = await import(pathToFileURL(tmp).href);
  return mod.default;
}

function makeKV() {
  const map = new Map();
  return {
    map,
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); },
  };
}

function makeEnv(opts = {}) {
  const users = makeKV();
  const rateLimits = makeKV();
  const env = {
    USERS: users,
    RATE_LIMITS: rateLimits,
    AUTH_TOKEN: "master-token-for-tests",
    AI: { run: async () => ({ response: "stub reply" }) },
  };
  if (!opts.noSecret) env.PLAY_SERVICE_ACCOUNT = SERVICE_ACCOUNT_JSON;
  return { env, users, rateLimits };
}

// Google stub. behavior.subs maps a purchase token to either
// { subscription: {...} } or { httpStatus: n }. behavior.oauthFail
// makes the token endpoint answer 500.
function makeGoogleStub(behavior) {
  const calls = { oauth: 0, gets: [], acks: [] };
  const stub = async (url, opts = {}) => {
    const u = String(url);
    if (u === "https://oauth2.googleapis.com/token") {
      calls.oauth++;
      if (behavior.oauthFail) return new Response("oauth down", { status: 500 });
      return Response.json({ access_token: "test-access-token", expires_in: 3600 });
    }
    if (u.endsWith(":acknowledge")) {
      calls.acks.push({ url: u, method: opts.method || "GET", body: opts.body == null ? null : String(opts.body) });
      return new Response(null, { status: 200 });
    }
    if (u.includes("/purchases/subscriptionsv2/tokens/")) {
      calls.gets.push(u);
      const token = decodeURIComponent(u.split("/tokens/")[1]);
      const entry = behavior.subs[token];
      if (!entry) return new Response("{}", { status: 404 });
      if (entry.httpStatus) return new Response("{}", { status: entry.httpStatus });
      return Response.json(entry.subscription);
    }
    throw new Error("Unexpected fetch in test: " + u);
  };
  return { stub, calls };
}

function sub(state, ackState) {
  return {
    subscriptionState: state,
    acknowledgementState: ackState || "ACKNOWLEDGEMENT_STATE_PENDING",
    latestOrderId: "GPA.test-order",
  };
}

function verifyRequest(body, rawBody) {
  return new Request(WORKER_HOST + "/api/play/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.10" },
    body: rawBody !== undefined ? rawBody : JSON.stringify(body),
  });
}

function chatRequest(token) {
  return new Request(WORKER_HOST + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Auth-Token": token, "CF-Connecting-IP": "203.0.113.10" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  });
}

function statusRequest(token) {
  return new Request(WORKER_HOST + "/api/subscription/status", {
    method: "GET",
    headers: { Origin: ORIGIN, "X-Auth-Token": token, "CF-Connecting-IP": "203.0.113.10" },
  });
}

function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

function userKeys(users) {
  return [...users.map.keys()].filter((k) => k.startsWith("user:"));
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* ---------------- Cases ---------------- */
/* Each case gets a fresh Worker instance and a fresh env. */

const cases = [
  {
    name: "valid active subscription issues a token",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokA: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokA", productId: PRODUCT }), env);
      const data = await res.json();
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(data.ok === true && /^nc_[0-9a-f]{24}$/.test(data.token || ""), "token shape wrong: " + JSON.stringify(data));
      const rawUser = await users.get("user:" + data.token);
      assert(rawUser, "no user record written");
      const user = JSON.parse(rawUser);
      assert(user.source === "play" && user.status === "active", "user record wrong: " + rawUser);
      assert(typeof user.playCheckedAt === "string" && user.playCheckedAt, "playCheckedAt missing");
      const mapping = await users.get("playPurchase:" + sha256Hex("tokA"));
      assert(mapping && JSON.parse(mapping).token === data.token, "purchase mapping missing or wrong");
    },
  },
  {
    name: "already-acknowledged purchase is not acknowledged again",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: { tokB: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokB", productId: PRODUCT }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(g.calls.acks.length === 0, "acknowledge called " + g.calls.acks.length + " times, expected 0");
    },
  },
  {
    name: "unacknowledged purchase gets acknowledged, then issued",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: { tokC: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_PENDING") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokC", productId: PRODUCT }), env);
      const data = await res.json();
      assert(res.status === 200 && data.ok === true, "expected 200 ok, got " + res.status);
      assert(g.calls.acks.length === 1, "acknowledge called " + g.calls.acks.length + " times, expected 1");
    },
  },
  {
    name: "repeat send returns the same token (idempotent)",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokD: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } });
      globalThis.fetch = g.stub;
      const r1 = await worker.fetch(verifyRequest({ purchaseToken: "tokD", productId: PRODUCT }), env);
      const d1 = await r1.json();
      const r2 = await worker.fetch(verifyRequest({ purchaseToken: "tokD", productId: PRODUCT }), env);
      const d2 = await r2.json();
      assert(r1.status === 200 && r2.status === 200, "statuses " + r1.status + "/" + r2.status);
      assert(d1.token && d1.token === d2.token, "tokens differ: " + d1.token + " vs " + d2.token);
      assert(userKeys(users).length === 1, "expected exactly 1 user record, got " + userKeys(users).length);
    },
  },
  {
    name: "canceled subscription refused, no token",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokE: { subscription: sub("SUBSCRIPTION_STATE_CANCELED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokE", productId: PRODUCT }), env);
      const data = await res.json();
      assert(res.status === 403, "expected 403, got " + res.status);
      assert(data.subscriptionState === "SUBSCRIPTION_STATE_CANCELED", "state not named: " + JSON.stringify(data));
      assert(userKeys(users).length === 0, "a user record was written on a refusal");
    },
  },
  {
    name: "expired subscription refused",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokF: { subscription: sub("SUBSCRIPTION_STATE_EXPIRED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokF", productId: PRODUCT }), env);
      assert(res.status === 403, "expected 403, got " + res.status);
      assert(userKeys(users).length === 0, "a user record was written on a refusal");
    },
  },
  {
    name: "on-hold subscription refused",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokG: { subscription: sub("SUBSCRIPTION_STATE_ON_HOLD") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokG", productId: PRODUCT }), env);
      assert(res.status === 403, "expected 403, got " + res.status);
      assert(userKeys(users).length === 0, "a user record was written on a refusal");
    },
  },
  {
    name: "paused subscription refused",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: { tokH: { subscription: sub("SUBSCRIPTION_STATE_PAUSED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokH", productId: PRODUCT }), env);
      assert(res.status === 403, "expected 403, got " + res.status);
      assert(userKeys(users).length === 0, "a user record was written on a refusal");
    },
  },
  {
    name: "unknown product refused with 400",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: {} });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokI", productId: "some_other_product" }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
      assert(g.calls.gets.length === 0, "Google was queried for an unknown product");
    },
  },
  {
    name: "missing purchase token refused with 400",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: {} });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "", productId: PRODUCT }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "malformed JSON refused with 400",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: {} });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest(null, "{not json"), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "missing secret returns 503 and issues nothing",
    async run(worker) {
      const { env, users } = makeEnv({ noSecret: true });
      const g = makeGoogleStub({ subs: { tokJ: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokJ", productId: PRODUCT }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
      assert(userKeys(users).length === 0, "a user record was written while unconfigured");
      assert(g.calls.oauth === 0, "OAuth was attempted without a service account");
    },
  },
  {
    name: "OAuth failure returns 502",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ oauthFail: true, subs: { tokK: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokK", productId: PRODUCT }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
      assert(userKeys(users).length === 0, "a user record was written on an OAuth failure");
    },
  },
  {
    name: "acknowledge URL matches the documented path-parameter shape",
    async run(worker) {
      const { env } = makeEnv();
      const token = "purchase.token/with+special=chars";
      const g = makeGoogleStub({ subs: { [token]: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_PENDING") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: token, productId: PRODUCT }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(g.calls.acks.length === 1, "acknowledge called " + g.calls.acks.length + " times, expected 1");
      const expected = API_BASE + "/applications/" + PACKAGE + "/purchases/subscriptions/" + PRODUCT
        + "/tokens/" + encodeURIComponent(token) + ":acknowledge";
      assert(g.calls.acks[0].url === expected, "ack URL wrong.\n  got:      " + g.calls.acks[0].url + "\n  expected: " + expected);
      assert(g.calls.acks[0].method === "POST", "ack method wrong: " + g.calls.acks[0].method);
      assert(g.calls.acks[0].body === null, "ack carried a body; the documented method takes none. Body: " + g.calls.acks[0].body);
    },
  },
  {
    name: "grace period subscription is entitled and issued",
    async run(worker) {
      const { env } = makeEnv();
      const g = makeGoogleStub({ subs: { tokL: { subscription: sub("SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokL", productId: PRODUCT }), env);
      const data = await res.json();
      assert(res.status === 200 && data.ok === true && !!data.token, "expected 200 with token, got " + res.status);
    },
  },
  {
    name: "recheck: active subscription passes and chat opens",
    async run(worker) {
      const { env } = makeEnv();
      const behavior = { subs: { tokM: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } };
      const g = makeGoogleStub(behavior);
      globalThis.fetch = g.stub;
      const r1 = await worker.fetch(verifyRequest({ purchaseToken: "tokM", productId: PRODUCT }), env);
      const d1 = await r1.json();
      assert(r1.status === 200 && d1.token, "issue failed: " + r1.status);
      // Session-open recheck with the subscription still active.
      const r2 = await worker.fetch(verifyRequest({ purchaseToken: "tokM", productId: PRODUCT }), env);
      const d2 = await r2.json();
      assert(r2.status === 200 && d2.token === d1.token, "recheck did not return the same token: " + r2.status);
      const chat = await worker.fetch(chatRequest(d1.token), env);
      const chatData = await chat.json();
      assert(chat.status === 200 && chatData.reply === "stub reply", "chat refused after a passing recheck: " + chat.status);
    },
  },
  {
    name: "recheck: lapsed subscription is refused and the issued token is revoked",
    async run(worker) {
      const { env, users } = makeEnv();
      const behavior = { subs: { tokN: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } };
      const g = makeGoogleStub(behavior);
      globalThis.fetch = g.stub;
      const r1 = await worker.fetch(verifyRequest({ purchaseToken: "tokN", productId: PRODUCT }), env);
      const d1 = await r1.json();
      assert(r1.status === 200 && d1.token, "issue failed: " + r1.status);
      const chatBefore = await worker.fetch(chatRequest(d1.token), env);
      assert(chatBefore.status === 200, "chat should work before the lapse: " + chatBefore.status);
      // The subscription lapses; the next session-open recheck sees it.
      behavior.subs.tokN = { subscription: sub("SUBSCRIPTION_STATE_CANCELED", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") };
      const r2 = await worker.fetch(verifyRequest({ purchaseToken: "tokN", productId: PRODUCT }), env);
      assert(r2.status === 403, "recheck of a lapsed subscription: expected 403, got " + r2.status);
      const rawUser = await users.get("user:" + d1.token);
      assert(rawUser && JSON.parse(rawUser).status === "revoked", "user record was not revoked: " + rawUser);
      const mapping = JSON.parse(await users.get("playPurchase:" + sha256Hex("tokN")));
      assert(mapping.revoked === true, "mapping was not marked revoked");
      const chatAfter = await worker.fetch(chatRequest(d1.token), env);
      assert(chatAfter.status === 401, "chat with a revoked token: expected 401, got " + chatAfter.status);
    },
  },
  {
    name: "recheck: cancelled-then-undone subscription reactivates the same token",
    async run(worker) {
      const { env } = makeEnv();
      const behavior = { subs: { tokO: { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") } } };
      const g = makeGoogleStub(behavior);
      globalThis.fetch = g.stub;
      const r1 = await worker.fetch(verifyRequest({ purchaseToken: "tokO", productId: PRODUCT }), env);
      const d1 = await r1.json();
      assert(r1.status === 200 && d1.token, "issue failed: " + r1.status);
      behavior.subs.tokO = { subscription: sub("SUBSCRIPTION_STATE_CANCELED", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") };
      const r2 = await worker.fetch(verifyRequest({ purchaseToken: "tokO", productId: PRODUCT }), env);
      assert(r2.status === 403, "cancel recheck: expected 403, got " + r2.status);
      behavior.subs.tokO = { subscription: sub("SUBSCRIPTION_STATE_ACTIVE", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") };
      const r3 = await worker.fetch(verifyRequest({ purchaseToken: "tokO", productId: PRODUCT }), env);
      const d3 = await r3.json();
      assert(r3.status === 200 && d3.token === d1.token, "undo-cancel did not restore the same token: " + r3.status);
      const chat = await worker.fetch(chatRequest(d1.token), env);
      assert(chat.status === 200, "chat should work again after undo-cancel: " + chat.status);
    },
  },
  {
    name: "freshness window: stale Play token refused, fresh Play token and non-Play token pass",
    async run(worker) {
      const { env, users } = makeEnv();
      const g = makeGoogleStub({ subs: {} });
      globalThis.fetch = g.stub;
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
      const staleToken = "nc_" + "a".repeat(24);
      await users.put("user:" + staleToken, JSON.stringify({
        email: "", plan: "monthly", source: "play", productId: PRODUCT,
        purchaseTokenHash: "x", created: eightDaysAgo, playCheckedAt: eightDaysAgo, status: "active",
      }));
      const staleChat = await worker.fetch(chatRequest(staleToken), env);
      assert(staleChat.status === 401, "stale Play token: expected 401, got " + staleChat.status);
      const freshToken = "nc_" + "b".repeat(24);
      const nowIso = new Date().toISOString();
      await users.put("user:" + freshToken, JSON.stringify({
        email: "", plan: "monthly", source: "play", productId: PRODUCT,
        purchaseTokenHash: "y", created: nowIso, playCheckedAt: nowIso, status: "active",
      }));
      const freshChat = await worker.fetch(chatRequest(freshToken), env);
      assert(freshChat.status === 200, "fresh Play token: expected 200, got " + freshChat.status);
      const stripeToken = "nc_" + "c".repeat(24);
      await users.put("user:" + stripeToken, JSON.stringify({
        email: "buyer@example.com", plan: "monthly", created: eightDaysAgo, status: "active",
      }));
      const stripeChat = await worker.fetch(chatRequest(stripeToken), env);
      assert(stripeChat.status === 200, "non-Play token must not be freshness-checked: expected 200, got " + stripeChat.status);
    },
  },
  {
    name: "free trial subscription is entitled and reported as trial",
    async run(worker) {
      const { env, users } = makeEnv();
      const trialEnd = "2027-01-03T00:00:00Z";
      const trialSub = {
        subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
        latestOrderId: "GPA.test-order",
        lineItems: [{ productId: PRODUCT, expiryTime: trialEnd, offerPhase: { freeTrial: {} } }],
      };
      const g = makeGoogleStub({ subs: { tokT: { subscription: trialSub } } });
      globalThis.fetch = g.stub;
      const res = await worker.fetch(verifyRequest({ purchaseToken: "tokT", productId: PRODUCT }), env);
      const data = await res.json();
      assert(res.status === 200 && data.ok === true, "trial verify: expected 200 ok, got " + res.status + " " + JSON.stringify(data));
      assert(data.entitlement === "trial", "trial verify: entitlement not trial: " + JSON.stringify(data));
      assert(data.trialEndsAt === trialEnd, "trial verify: trialEndsAt wrong: " + JSON.stringify(data));
      const user = JSON.parse(await users.get("user:" + data.token));
      assert(user.playTrial === true && user.trialEndsAt === trialEnd, "user record trial facts wrong: " + JSON.stringify(user));
      const sres = await worker.fetch(statusRequest(data.token), env);
      const sdata = await sres.json();
      assert(sres.status === 200 && sdata.status === "trial", "status check: expected trial, got " + sres.status + " " + JSON.stringify(sdata));
      assert(sdata.trialEndsAt === trialEnd, "status check: trialEndsAt wrong: " + JSON.stringify(sdata));
    },
  },
  {
    name: "trial that ends without converting reports ended",
    async run(worker) {
      const { env, users } = makeEnv();
      const trialEnd = "2027-01-03T00:00:00Z";
      const behavior = { subs: { tokU: { subscription: {
        subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
        latestOrderId: "GPA.test-order",
        lineItems: [{ productId: PRODUCT, expiryTime: trialEnd, offerPhase: { freeTrial: {} } }],
      } } } };
      const g = makeGoogleStub(behavior);
      globalThis.fetch = g.stub;
      const r1 = await worker.fetch(verifyRequest({ purchaseToken: "tokU", productId: PRODUCT }), env);
      const d1 = await r1.json();
      assert(r1.status === 200 && d1.token && d1.entitlement === "trial", "trial verify failed: " + r1.status + " " + JSON.stringify(d1));
      // The trial ends and does not convert: Play now reports the
      // subscription expired, so the recheck refuses and revokes,
      // and the status check answers ended, which is what locks
      // the app at trial end.
      behavior.subs.tokU.subscription = sub("SUBSCRIPTION_STATE_EXPIRED");
      const r2 = await worker.fetch(verifyRequest({ purchaseToken: "tokU", productId: PRODUCT }), env);
      assert(r2.status === 403, "lapsed trial recheck: expected 403, got " + r2.status);
      const user = JSON.parse(await users.get("user:" + d1.token));
      assert(user.status === "revoked", "lapsed trial: token not revoked: " + JSON.stringify(user));
      const sres = await worker.fetch(statusRequest(d1.token), env);
      const sdata = await sres.json();
      assert(sres.status === 200 && sdata.status === "ended", "status after lapse: expected ended, got " + sres.status + " " + JSON.stringify(sdata));
    },
  },
];

/* ---------------- Runner ---------------- */

const realFetch = globalThis.fetch;
let passed = 0;
let failed = 0;
const failures = [];

for (const file of WORKER_FILES) {
  const label = path.basename(file);
  for (const c of cases) {
    try {
      const worker = await loadWorker(file);
      await c.run(worker);
      passed++;
      console.log("PASS [" + label + "] " + c.name);
    } catch (e) {
      failed++;
      failures.push("[" + label + "] " + c.name + " -- " + (e && e.message ? e.message : String(e)));
      console.log("FAIL [" + label + "] " + c.name + " -- " + (e && e.message ? e.message : String(e)));
    } finally {
      globalThis.fetch = realFetch;
    }
  }
}

for (const tmp of tempModules) {
  try { rmSync(tmp); } catch {}
}

console.log("");
console.log("Play bridge mock tests: " + passed + " passed, " + failed + " failed, " + (passed + failed) + " total ("
  + cases.length + " cases x " + WORKER_FILES.length + " Worker files).");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log("  - " + f);
}
process.exit(failed ? 1 : 0);
