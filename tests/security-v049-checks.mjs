/*
 * Title: v049 Worker security named checks. Author: Jessica A. Miller.
 * Copyright: © 2026 Jessica A. Miller. All rights reserved.
 * Description: Permanent named checks for the December 13, 2026 Worker
 * security fix (gap register V1, V2, and the deploy-riding half of V5;
 * audit findings F1, F2, F4). Each check fails by name if its class
 * returns, per the never-repeat gate:
 *   recover-no-token-in-response
 *   jspdf-vendored-no-cdn
 *   report-limits-fail-closed
 *   counters-atomic (supporting check for the F4 counter half)
 *   report-keys-expire-30d (supporting check for the retention choice)
 * Everything runs on fixtures: KV and the Durable Object namespace are
 * in-memory stubs, the EMAIL binding send is captured by a fixture, and no
 * real mail is sent and no live system is touched.
 * Keywords: New Chapter GLP-1 Tracker, security checks, F1, F2, F4, v049
 *
 * Run: node tests/security-v049-checks.mjs (from millrjess-site/)
 * Exits 0 only when every named check passes.
 */
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, "..");
const WORKER_FILE = path.join(SITE, "tracker-app", "worker.js");
const JSPDF_SHA256 = "98ccf17aa10c20bb1301762618fcc9b6ab3a4e7f26b6071d64d0b41154df3875";
const ORIGIN = "https://millerwebcare.com";
const HOST = "https://github-fetcher.millrjess.workers.dev";

const results = [];
function check(name, ok, note) {
  results.push({ name, ok: !!ok });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (note ? "  (" + note + ")" : ""));
}

/* ---------- module loading (fresh instance per scenario) ---------- */
let instanceCounter = 0;
const tempModules = [];
async function loadWorker() {
  const src = readFileSync(WORKER_FILE, "utf8");
  const tmp = path.join(tmpdir(), "v049-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// v049 test instance " + instanceCounter + "\n");
  tempModules.push(tmp);
  return import(pathToFileURL(tmp).href);
}

/* ---------- fixtures ---------- */
function makeKV(opts = {}) {
  const map = new Map();
  const puts = [];
  return {
    map, puts,
    async get(k) {
      if (opts.throwOnGet) throw new Error("KV get failed (fixture)");
      return map.has(k) ? map.get(k) : null;
    },
    async put(k, v, options) {
      if (opts.throwOnPut) throw new Error("KV put failed (fixture)");
      puts.push({ key: k, value: String(v), options: options || null });
      map.set(k, String(v));
    },
    async delete(k) { map.delete(k); },
  };
}

/* A Durable Object namespace fixture backed by the Worker's own
   RateCounter class. Storage reads and writes carry a small delay,
   so an unserialized read-check-write would race and overshoot the
   limit; blockConcurrencyWhile serializes through a promise chain,
   the same contract the platform gives the real object. */
function makeCountersNamespace(RateCounter) {
  const objects = new Map();
  function makeState() {
    const store = new Map();
    let chain = Promise.resolve();
    const delay = () => new Promise((r) => setTimeout(r, 3));
    return {
      storage: {
        async get(k) { await delay(); return store.get(k); },
        async put(k, v) { await delay(); store.set(k, v); },
      },
      blockConcurrencyWhile(fn) {
        const run = chain.then(fn, fn);
        chain = run.then(() => {}, () => {});
        return run;
      },
      _store: store,
    };
  }
  return {
    idFromName(name) { return name; },
    get(id) {
      if (!objects.has(id)) objects.set(id, new RateCounter(makeState(), {}));
      const obj = objects.get(id);
      return { fetch: (url, init) => obj.fetch(new Request(url, init)) };
    },
    _objects: objects,
  };
}

function makeEnv(mod, opts = {}) {
  const users = makeKV(opts.usersKV);
  const rateLimits = makeKV(opts.rateKV);
  const env = {
    USERS: users,
    RATE_LIMITS: rateLimits,
    AUTH_TOKEN: "master-test-token",
    AI: { run: async () => ({ response: "stub reply" }) },
  };
  if (!opts.noCounters) env.COUNTERS = makeCountersNamespace(mod.RateCounter);
  if (!opts.noEmail) env.EMAIL = { send: async (msg) => { emailCalls.push(msg); return { messageId: "fixture-message-id" }; } };
  return { env, users, rateLimits };
}

function req(pathname, { method = "POST", body, ip = "203.0.113.7", origin = ORIGIN, token } = {}) {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  if (token) headers["X-Auth-Token"] = token;
  return new Request(HOST + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/* Capture the Cloudflare Email Service send (the EMAIL binding)
   instead of sending. Adapted at deploy, December 13, 2026, when
   the estate's live sending path proved to be Cloudflare Email
   Service (the notify Worker cutover stands live) and the Worker
   code moved to the same mechanism. No real mail is sent. */
let emailCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  throw new Error("Unexpected fetch in fixture: " + url);
};

/* ---------- recover-no-token-in-response ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env, users } = makeEnv(mod);
  const TOKEN = "nc_fixturetoken123456";
  await users.put("email:buyer@example.com", TOKEN);
  emailCalls = [];
  const knownRes = await worker.fetch(req("/api/recover", { body: { email: "buyer@example.com" } }), env);
  const knownText = await knownRes.text();
  check("recover-no-token-in-response: known address answers 200 with no token, no key link, no link field",
    knownRes.status === 200 && !knownText.includes(TOKEN) && !knownText.includes("?key=") && !knownText.includes('"link"'),
    knownText.slice(0, 120));
  const mail = emailCalls.length === 1 ? emailCalls[0] : null;
  check("recover-no-token-in-response: the link travels by mail to the address on file (fixture capture, no real send)",
    !!mail && mail.to === "buyer@example.com" &&
    !!mail.from && mail.from.email === "notify@alerts.millerwebcare.com" &&
    typeof mail.text === "string" && mail.text.includes("https://millerwebcare.com/tracker-app/?key=" + TOKEN),
    mail ? "to=" + mail.to : "no mail captured");
  emailCalls = [];
  const unknownRes = await worker.fetch(req("/api/recover", { body: { email: "nobody@example.com" }, ip: "203.0.113.8" }), env);
  const unknownText = await unknownRes.text();
  check("recover-no-token-in-response: unknown address is indistinguishable (same status, same body, no mail)",
    unknownRes.status === knownRes.status && unknownText === knownText && emailCalls.length === 0);
  const { env: envNoKey } = makeEnv(mod, { noEmail: true });
  const users2 = envNoKey.USERS;
  await users2.put("email:buyer@example.com", TOKEN);
  const noKeyRes = await worker.fetch(req("/api/recover", { body: { email: "buyer@example.com" }, ip: "203.0.113.9" }), envNoKey);
  const noKeyText = await noKeyRes.text();
  check("recover-no-token-in-response: mail path unconfigured still answers the generic confirmation with no token",
    noKeyRes.status === 200 && noKeyText === knownText && !noKeyText.includes(TOKEN));
}

/* ---------- report-limits-fail-closed + report-keys-expire-30d ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const reportBody = { reason: "Unhelpful", reply: "a reply worth reporting", note: "", date: "2026-12-13", appVersion: "v049" };
  const { env, users } = makeEnv(mod, { rateKV: { throwOnGet: true, throwOnPut: true }, noCounters: true });
  const denied = await worker.fetch(req("/api/companion-report", { body: reportBody }), env);
  const storedReports = [...users.map.keys()].filter((k) => k.startsWith("report:"));
  check("report-limits-fail-closed: a rate-limit store error denies the report and stores nothing",
    denied.status === 429 && storedReports.length === 0, "status=" + denied.status);

  const okFixture = makeEnv(mod);
  const okRes = await worker.fetch(req("/api/companion-report", { body: reportBody }), okFixture.env);
  const reportPut = okFixture.users.puts.find((p) => p.key.startsWith("report:"));
  check("report-limits-fail-closed: a healthy store still accepts a valid report",
    okRes.status === 200 && !!reportPut, "status=" + okRes.status);
  check("report-keys-expire-30d: the report record is stored with a 30 day expiry (2592000 seconds)",
    !!reportPut && !!reportPut.options && reportPut.options.expirationTtl === 2592000,
    reportPut && reportPut.options ? "ttl=" + reportPut.options.expirationTtl : "no ttl recorded");
}

/* ---------- counters-atomic ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env } = makeEnv(mod);
  await env.USERS.put("email:buyer@example.com", "nc_fixturetoken123456");
  const calls = [];
  for (let i = 0; i < 30; i++) {
    calls.push(worker.fetch(req("/api/recover", { body: { email: "buyer@example.com" }, ip: "203.0.113.20" }), env));
  }
  const responses = await Promise.all(calls);
  const statuses = responses.map((r) => r.status);
  const allowed = statuses.filter((s) => s === 200).length;
  const limited = statuses.filter((s) => s === 429).length;
  check("counters-atomic: 30 parallel recover calls from one address admit exactly 5 and limit 25",
    allowed === 5 && limited === 25, "allowed=" + allowed + " limited=" + limited);

  const chatFixture = makeEnv(mod);
  const chatCalls = [];
  for (let i = 0; i < 45; i++) {
    chatCalls.push(worker.fetch(req("/api/chat", {
      body: { messages: [{ role: "user", content: "hello" }] },
      ip: "203.0.113.21", token: "master-test-token",
    }), chatFixture.env));
  }
  const chatResponses = await Promise.all(chatCalls);
  const chatOk = chatResponses.filter((r) => r.status === 200).length;
  const chatLimited = chatResponses.filter((r) => r.status === 429).length;
  check("counters-atomic: 45 parallel chat calls admit exactly the 40 daily cap and limit 5",
    chatOk === 40 && chatLimited === 5, "ok=" + chatOk + " limited=" + chatLimited);
}

/* ---------- jspdf-vendored-no-cdn (static, all trees) ---------- */
{
  const trees = ["tracker-app", "tracker-demo", "tracker-sandbox"];
  let allOk = true;
  const notes = [];
  for (const tree of trees) {
    const indexHtml = readFileSync(path.join(SITE, tree, "index.html"), "utf8");
    const vendored = path.join(SITE, tree, "assets/js/jspdf.umd.min.js");
    const noCdn = !indexHtml.includes("cdnjs.cloudflare.com/ajax/libs/jspdf") && !/jspdf[^"']*https?:\/\//.test(indexHtml);
    const localTag = indexHtml.includes('src="assets/js/jspdf.umd.min.js"');
    let hashOk = false;
    if (existsSync(vendored)) {
      hashOk = createHash("sha256").update(readFileSync(vendored)).digest("hex") === JSPDF_SHA256;
    }
    notes.push(tree + ": cdn=" + !noCdn + " tag=" + localTag + " hash=" + hashOk);
    allOk = allOk && noCdn && localTag && hashOk;
  }
  check("jspdf-vendored-no-cdn: every tree loads the pinned local jsPDF and no CDN reference stands", allOk, notes.join("; "));
  const workerSrc = readFileSync(WORKER_FILE, "utf8");
  check("jspdf-vendored-no-cdn: companion check, the Worker source carries no return of a recovery link",
    !workerSrc.includes("found: true, link") && !workerSrc.includes('"link": APP_URL'));
}

globalThis.fetch = realFetch;
for (const f of tempModules) { try { rmSync(f); } catch {} }
const failed = results.filter((r) => !r.ok);
console.log("TOTAL: " + results.length + " checks, " + (results.length - failed.length) + " passed, " + failed.length + " failed");
process.exit(failed.length ? 1 : 0);
