/*
 * FatSecret search mock tests (December 2, 2026; scope restored to
 * premier December 3, 2026).
 *
 * Written the day FatSecret moved from the Premier barcode scope to
 * the basic scope: the live diagnosis showed FatSecret answering the
 * "premier barcode" token request with 400 invalid_scope because the
 * account sits on the Free Plan, while the stored OAuth 2.0 pair is
 * correct. On December 3, 2026 FatSecret provisioned the key with
 * free Premier access, so the token asks for the premier scope again.
 * These cases pin the contract against both Worker sources
 * (worker.live-current.js, which deploys, and worker.js, the repo
 * source of truth):
 *
 * - the token request asks for the premier scope and nothing else;
 * - POST /api/fatsecret/search normalizes foods.search v2 results
 *   into the shared food shape (the default serving flagged "1" in
 *   the search shape is honored, per-100 g values map, sodium
 *   converts from mg to g);
 * - micronutrient tracking (Cloud sequence step 6, December 4,
 *   2026): calcium and iron pass through in mg on both bases, and
 *   vitamin D converts from FatSecret IU to µg (40 IU = 1 µg);
 * - a single food object in the answer still normalizes, and no
 *   matches answer 200 with an empty list;
 * - the gates hold: unconfigured 503, short query 400, malformed
 *   JSON 400, upstream refusal 502, the hourly rate limit 429;
 * - the barcode route keeps its fail-safe: an upstream refusal from
 *   the barcode method answers the generic 502.
 *
 * Everything external is stubbed: KV in memory, fetch per case. No
 * network, no real secrets.
 *
 * Run: node tests/fatsecret-search.test.mjs   (from millrjess-site/)
 * Exits 0 only when every case passes against both Worker files.
 */

import { readFileSync, writeFileSync, rmSync } from "node:fs";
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
const TOKEN_URL = "https://oauth.fatsecret.com/connect/token";
const SEARCH_URL = "https://platform.fatsecret.com/rest/foods/search/v2";
const BARCODE_URL = "https://platform.fatsecret.com/rest/food/barcode/find-by-id/v2";

let instanceCounter = 0;
const tempModules = [];
async function loadWorker(file) {
  const src = readFileSync(file, "utf8");
  const tmp = path.join(tmpdir(), "fatsecret-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// fatsecret-search test instance " + instanceCounter + "\n");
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
    ADMIN_SECRET: "admin-secret-for-tests",
  };
  if (opts.fatSecret !== false) {
    env.FATSECRET_CLIENT_ID = "fs-client-id";
    env.FATSECRET_CLIENT_SECRET = "fs-client-secret";
  }
  return { env, users, rateLimits };
}

function req(pathname, { method = "POST", body, rawBody } = {}) {
  const h = { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.10", "Content-Type": "application/json" };
  return new Request(WORKER_HOST + pathname, {
    method,
    headers: h,
    body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined),
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* The foods.search v2 answer for "nutella", in the documented JSON
   shape: the default serving is flagged is_default "1" (the search
   shape), one food carries a lone serving object rather than an
   array, and sodium arrives in mg. */
function nutellaSearchAnswer() {
  return {
    foods_search: {
      max_results: "20",
      page_number: "0",
      total_results: "2",
      results: {
        food: [
          {
            food_id: "79584",
            food_name: "Nutella Hazelnut Spread",
            brand_name: "Nutella",
            food_type: "Brand",
            servings: {
              serving: [
                { serving_id: "11", serving_description: "100 g", metric_serving_amount: "100.000", metric_serving_unit: "g", calories: "539", protein: "6.30", carbohydrate: "57.50", fat: "30.90", fiber: "3.40", sugar: "56.30", sodium: "42", calcium: "23", iron: "1.08", vitamin_d: "0" },
                { serving_id: "12", serving_description: "1 tbsp", metric_serving_amount: "19.000", metric_serving_unit: "g", is_default: "1", calories: "102", protein: "1.20", carbohydrate: "10.93", fat: "5.87", fiber: "0.65", sugar: "10.70", sodium: "8", calcium: "4", iron: "0.20", vitamin_d: "40" },
              ],
            },
          },
          {
            food_id: "999",
            food_name: "Plain Oats",
            food_type: "Generic",
            servings: {
              serving: { serving_id: "21", serving_description: "100 g", metric_serving_amount: "100.000", metric_serving_unit: "g", is_default: "1", calories: "389", protein: "16.90", carbohydrate: "66.27", fat: "6.90", fiber: "10.60", sugar: "0.99", sodium: "2", calcium: "54", iron: "4.72", vitamin_d: "80" },
            },
          },
        ],
      },
    },
  };
}

/* Fetch stub: answers the token exchange (recording the request
   body), the search call, and the barcode call per the case mode. */
function fatSecretFetch(mode, captured = {}) {
  return async (url, opts = {}) => {
    const u = String(url);
    if (u === TOKEN_URL) {
      captured.tokenBody = String(opts.body || "");
      const auth = (opts.headers && opts.headers.Authorization) || "";
      if (!auth.startsWith("Basic ")) throw new Error("FatSecret token call missing Basic auth");
      if (mode === "token-refused") {
        return new Response(JSON.stringify({ error: "invalid_scope" }), { status: 400, headers: { "Content-Type": "application/json" } });
      }
      return Response.json({ access_token: "fs-token", expires_in: 3600, token_type: "Bearer" });
    }
    if (u.startsWith(SEARCH_URL)) {
      captured.searchUrl = u;
      if (mode === "search-http-fail") return new Response("upstream down", { status: 503 });
      if (mode === "search-error-object") return Response.json({ error: { code: 108, message: "Missing scope" } });
      if (mode === "search-empty") return Response.json({ foods_search: { max_results: "20", page_number: "0", total_results: "0", results: { food: [] } } });
      if (mode === "search-single") {
        const one = nutellaSearchAnswer();
        one.foods_search.total_results = "1";
        one.foods_search.results.food = one.foods_search.results.food[0];
        return Response.json(one);
      }
      return Response.json(nutellaSearchAnswer());
    }
    if (u.startsWith(BARCODE_URL)) {
      if (mode === "barcode-premier-refused") return new Response("forbidden", { status: 403 });
      throw new Error("Unexpected barcode call in mode " + mode);
    }
    throw new Error("Unexpected fetch in test: " + u);
  };
}

function noFetch() {
  return async (url) => { throw new Error("Unexpected fetch in test: " + String(url)); };
}

const cases = [
  {
    name: "search: unconfigured answers 503",
    async run(worker) {
      const { env } = makeEnv({ fatSecret: false });
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
    },
  },
  {
    name: "search: the token request asks for the premier scope only",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(captured.tokenBody.includes("grant_type=client_credentials"), "token body must be the client credentials grant, got " + captured.tokenBody);
      assert(captured.tokenBody.includes("scope=premier"), "token body must request the premier scope, got " + captured.tokenBody);
      assert(!captured.tokenBody.includes("scope=basic"), "token body must not request the basic scope, got " + captured.tokenBody);
      assert(captured.searchUrl.includes("search_expression=nutella"), "search must carry the query, got " + captured.searchUrl);
      assert(captured.searchUrl.includes("region=US") && captured.searchUrl.includes("language=en"), "search must pin the US region and English, got " + captured.searchUrl);
    },
  },
  {
    name: "search: results normalize to the shared food shape",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(Array.isArray(data.foods) && data.foods.length === 2, "expected 2 foods, got " + JSON.stringify(data).slice(0, 200));
      const spread = data.foods[0];
      assert(spread.source === "FatSecret", "source must be FatSecret");
      assert(spread.name === "Nutella Hazelnut Spread" && spread.brand === "Nutella", "name and brand must map");
      assert(spread.servingSize === "1 tbsp", "the default serving (flagged 1) must lead, got " + spread.servingSize);
      assert(spread.perServing.kcal === 102 && spread.perServing.protein === 1.2, "per serving values must come from the default serving");
      assert(Math.abs(spread.perServing.sodium - 0.008) < 1e-9, "sodium must convert mg to g, got " + spread.perServing.sodium);
      assert(spread.per100.kcal === 539 && spread.per100.fat === 30.9, "the 100 g serving must map to per100");
      assert(spread.perServing.calcium === 4 && spread.perServing.iron === 0.2, "micronutrients: calcium and iron pass through in mg");
      assert(spread.perServing.vitaminD === 1, "micronutrients: vitamin D converts from 40 IU to 1 µg, got " + spread.perServing.vitaminD);
      assert(spread.per100.calcium === 23 && spread.per100.iron === 1.08 && spread.per100.vitaminD === 0, "micronutrients must map on the per100 basis too");
      const oats = data.foods[1];
      assert(oats.name === "Plain Oats" && oats.brand === "", "a lone serving object must still normalize");
      assert(oats.per100.kcal === 389 && oats.perServing.kcal === 389, "a 100 g only food reads the same on both bases");
      assert(oats.perServing.vitaminD === 2 && oats.perServing.calcium === 54, "micronutrients must ride the lone serving shape too");
    },
  },
  {
    name: "search: a single food object in the answer still normalizes",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-single");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(Array.isArray(data.foods) && data.foods.length === 1, "expected 1 food, got " + JSON.stringify(data).slice(0, 200));
      assert(data.foods[0].name === "Nutella Hazelnut Spread", "the single food must map");
    },
  },
  {
    name: "search: no matches answer 200 with an empty list",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-empty");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "zzzzqqq" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(Array.isArray(data.foods) && data.foods.length === 0, "expected an empty foods list");
    },
  },
  {
    name: "search: an upstream error object answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-error-object");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "search: an upstream HTTP failure answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-http-fail");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "search: a refused token answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("token-refused");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "search: a one-letter query answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "n" } }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "search: malformed JSON answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/search", { rawBody: "{not json" }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "search: the hourly rate limit answers 429",
    async run(worker) {
      const { env, rateLimits } = makeEnv();
      await rateLimits.put("fatsecret:203.0.113.10", "60");
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/search", { body: { query: "nutella" } }), env);
      assert(res.status === 429, "expected 429, got " + res.status);
    },
  },
  {
    name: "barcode: an upstream refusal under the premier scope fails safe at 502",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("barcode-premier-refused", captured);
      const res = await worker.fetch(req("/api/fatsecret/barcode", { body: { barcode: "012345678905" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
      const data = await res.json();
      assert(data.error === "FatSecret lookup is unavailable right now.", "the barcode route must keep its generic fail-safe, got " + JSON.stringify(data));
      assert(captured.tokenBody.includes("scope=premier"), "the barcode route shares the premier-scope token, got " + captured.tokenBody);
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
console.log("\nFatSecret search mock tests: " + passed + " passed, " + failed + " failed, " + (passed + failed) + " total (" + cases.length + " cases x " + WORKER_FILES.length + " Worker files).");
process.exit(failed ? 1 : 0);
