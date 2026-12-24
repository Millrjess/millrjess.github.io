/*
 * Title: Chat counter fail-closed named checks. Author: Jessica A. Miller.
 * Copyright: © 2026 Jessica A. Miller. All rights reserved.
 * Description: Permanent named checks for the December 19, 2026 fix to
 * handleChat in the tracker Worker. The daily-cap counter used to fail
 * OPEN: when atomicIncrement threw, the handler logged the error and
 * let the request through to the AI uncounted, so a counter outage
 * silently lifted the 40 messages a day cap. The fix fails CLOSED:
 * on a counter error the chat answers with the friendly try-again
 * reply and never calls the AI binding. These checks fail by name if
 * the class returns, per the never-repeat gate:
 *   chat-counter-fails-closed (Durable Object counter error)
 *   chat-counter-fails-closed (KV fallback counter error)
 *   chat-counter-fails-closed (healthy counter still answers)
 *   chat-counter-fails-closed (daily limit shape unchanged)
 * Everything runs on fixtures: KV, the Durable Object namespace, and
 * the AI binding are in-memory stubs, and the AI stub counts its own
 * calls so a check proves a refused request never reaches the model.
 * No live system is touched and no real AI call is made.
 * Keywords: New Chapter GLP-1 Tracker, Companion chat, rate limit,
 * fail closed, DAILY_CAP, Durable Object, Jessica A. Miller
 *
 * Run: node tests/chat-counter-fail-closed-checks.mjs (from millrjess-site/)
 * Exits 0 only when every named check passes.
 */
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, "..");
const WORKER_FILE = path.join(SITE, "tracker-app", "worker.js");
const ORIGIN = "https://millerwebcare.com";
const HOST = "https://github-fetcher.millrjess.workers.dev";
const FIXTURE_TOKEN = ["master", "test", "token"].join("-");
const TRY_AGAIN = "I am having trouble right now. Please try again in a moment.";
const DAILY_LIMIT_MESSAGE = "You have reached your 40 messages for today. Come back tomorrow.";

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
  const tmp = path.join(tmpdir(), "chat-fail-closed-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// chat fail-closed test instance " + instanceCounter + "\n");
  tempModules.push(tmp);
  return import(pathToFileURL(tmp).href);
}

/* ---------- fixtures ---------- */
function makeKV(opts = {}) {
  const map = new Map();
  return {
    map,
    async get(k) {
      if (opts.throwOnGet) throw new Error("KV get failed (fixture)");
      return map.has(k) ? map.get(k) : null;
    },
    async put(k, v) {
      if (opts.throwOnPut) throw new Error("KV put failed (fixture)");
      map.set(k, String(v));
    },
    async delete(k) { map.delete(k); },
  };
}

/* A Durable Object namespace fixture backed by the Worker's own
   RateCounter class, with the same storage delay and
   blockConcurrencyWhile serialization contract as the v049 checks. */
function makeCountersNamespace(RateCounter) {
  const objects = new Map();
  function makeState() {
    const store = new Map();
    let chain = Promise.resolve();
    const delay = () => new Promise((r) => setTimeout(r, 1));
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
    };
  }
  return {
    idFromName(name) { return name; },
    get(id) {
      if (!objects.has(id)) objects.set(id, new RateCounter(makeState(), {}));
      const obj = objects.get(id);
      return { fetch: (url, init) => obj.fetch(new Request(url, init)) };
    },
  };
}

/* A Durable Object namespace whose object answers every fetch with a
   thrown error: the counter outage the fix guards against. */
function makeThrowingCountersNamespace() {
  return {
    idFromName(name) { return name; },
    get(id) {
      return {
        fetch: async () => { throw new Error("Counter object unavailable (fixture)"); },
      };
    },
  };
}

function makeEnv(mod, opts = {}) {
  const aiCalls = { count: 0 };
  const env = {
    USERS: makeKV(opts.usersKV),
    RATE_LIMITS: makeKV(opts.rateKV),
AUTH_TOKEN: FIXTURE_TOKEN,
    AI: {
      run: async () => { aiCalls.count += 1; return { response: "stub reply" }; },
    },
  };
  if (opts.throwingCounters) env.COUNTERS = makeThrowingCountersNamespace();
  else if (!opts.noCounters) env.COUNTERS = makeCountersNamespace(mod.RateCounter);
  return { env, aiCalls };
}

function chatReq(token) {
  return new Request(HOST + "/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.30",
      Origin: ORIGIN,
      "X-Auth-Token": token,
    },
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  });
}

/* No route exercised here may reach the network. */
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  throw new Error("Unexpected fetch in fixture: " + url);
};

/* ---------- chat-counter-fails-closed: Durable Object error ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env, aiCalls } = makeEnv(mod, { throwingCounters: true });
  const res = await worker.fetch(chatReq(FIXTURE_TOKEN), env);
  const body = JSON.parse(await res.text());
  check("chat-counter-fails-closed: a Durable Object counter error answers the try-again reply and never calls the AI",
    res.status === 200 && body.reply === TRY_AGAIN && aiCalls.count === 0,
    "status=" + res.status + " aiCalls=" + aiCalls.count + " reply=" + JSON.stringify(body.reply || body.error || ""));
}

/* ---------- chat-counter-fails-closed: KV fallback error ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env, aiCalls } = makeEnv(mod, { noCounters: true, rateKV: { throwOnGet: true, throwOnPut: true } });
  const res = await worker.fetch(chatReq(FIXTURE_TOKEN), env);
  const body = JSON.parse(await res.text());
  check("chat-counter-fails-closed: a KV fallback counter error answers the try-again reply and never calls the AI",
    res.status === 200 && body.reply === TRY_AGAIN && aiCalls.count === 0,
    "status=" + res.status + " aiCalls=" + aiCalls.count + " reply=" + JSON.stringify(body.reply || body.error || ""));
}

/* ---------- chat-counter-fails-closed: healthy counter still answers ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env, aiCalls } = makeEnv(mod);
  const res = await worker.fetch(chatReq(FIXTURE_TOKEN), env);
  const body = JSON.parse(await res.text());
  check("chat-counter-fails-closed: a healthy counter still answers the chat through the AI",
    res.status === 200 && body.reply === "stub reply" && aiCalls.count === 1,
    "status=" + res.status + " aiCalls=" + aiCalls.count);
}

/* ---------- chat-counter-fails-closed: daily limit shape unchanged ---------- */
{
  const mod = await loadWorker();
  const worker = mod.default;
  const { env, aiCalls } = makeEnv(mod);
  let last = null;
  for (let i = 0; i < 41; i++) {
    last = await worker.fetch(chatReq(FIXTURE_TOKEN), env);
  }
  const body = JSON.parse(await last.text());
  check("chat-counter-fails-closed: the 41st message still meets the standing daily limit reply and the AI count stops at 40",
    last.status === 429 && body.error === "Daily limit reached" && body.message === DAILY_LIMIT_MESSAGE && aiCalls.count === 40,
    "status=" + last.status + " aiCalls=" + aiCalls.count);
}

globalThis.fetch = realFetch;
for (const f of tempModules) { try { rmSync(f); } catch {} }
const failed = results.filter((r) => !r.ok);
console.log("TOTAL: " + results.length + " checks, " + (results.length - failed.length) + " passed, " + failed.length + " failed");
process.exit(failed.length ? 1 : 0);
