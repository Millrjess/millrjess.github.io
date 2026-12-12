/*
 * FatSecret recipe routes mock tests (December 4, 2026).
 *
 * The Kitchen's online recipe search (Phase C, pulled early at
 * Jessica's direction) rides on two Worker routes:
 *   POST /api/fatsecret/recipes  (recipes.search, with filters)
 *   POST /api/fatsecret/recipe   (recipe.get, by ID)
 *
 * The live scope test of December 4, 2026 proved both methods
 * answer under the premier-scope token through the relay chain
 * (764 results for "chicken"; a full detail record with
 * ingredients, directions, servings, and per-serving nutrition).
 * These cases pin the contract against both Worker sources
 * (worker.live-current.js, which deploys, and worker.js, the repo
 * source of truth):
 *
 * - the terms constraint: FatSecret's documentation allows storing
 *   the recipe_id and nothing more, so a search hit normalizes to
 *   display fields keyed by that ID, and the detail route is the
 *   only way back to a full recipe;
 * - filters pass through under FatSecret's own parameter names
 *   (recipe_type, calories.from/to, protein_percentage.from,
 *   prep_time.from/to, must_have_images, sort_by, page_number);
 *   a reversed range is swapped straight, and a value that fails
 *   its check is dropped rather than forwarded;
 * - the detail normalizes ingredients to their written lines,
 *   directions into number order, and per-serving nutrition onto
 *   the shared basis (sodium mg to g); calcium and iron stay out,
 *   because the recipe answer states them as daily-value
 *   percentages, not milligrams;
 * - the gates hold on both routes: unconfigured 503, bad input
 *   400, an upstream error object on the detail route 404 (the
 *   recipe is gone), upstream failures 502, the hourly rate
 *   limit 429.
 *
 * Everything external is stubbed: KV in memory, fetch per case. No
 * network, no real secrets.
 *
 * Run: node tests/fatsecret-recipes.test.mjs   (from millrjess-site/)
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
const RECIPES_SEARCH_URL = "https://platform.fatsecret.com/rest/recipes/search/v2";
const RECIPE_URL = "https://platform.fatsecret.com/rest/recipe/v2";

let instanceCounter = 0;
const tempModules = [];
async function loadWorker(file) {
  const src = readFileSync(file, "utf8");
  const tmp = path.join(tmpdir(), "fatsecret-recipes-worker-instance-" + process.pid + "-" + ++instanceCounter + ".mjs");
  writeFileSync(tmp, src + "\n// fatsecret-recipes test instance " + instanceCounter + "\n");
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

/* The recipes.search v2 answer for "chicken": one hit carries its
   types as an array, the other as a lone string; nutrition rides
   on each hit as strings, the FatSecret convention. */
function chickenRecipesAnswer() {
  return {
    recipes_search: {
      max_results: "20",
      page_number: "0",
      total_results: "764",
      results: {
        recipe: [
          {
            recipe_id: "20218",
            recipe_name: "Baked Chicken Parmesan",
            recipe_description: "A lighter take on chicken parmesan.",
            recipe_image: "https://m.ftscrt.com/static/recipe/20218.jpg",
            recipe_types: { recipe_type: ["Main Dish", "Dinner"] },
            recipe_nutrition: { calories: "196", protein: "21.52", carbohydrate: "21.29", fat: "2.90" },
          },
          {
            recipe_id: "30555",
            recipe_name: "Chicken Capri",
            recipe_description: "Chicken with tomatoes and mozzarella.",
            recipe_types: { recipe_type: "Main Dish" },
            recipe_nutrition: { calories: "210", protein: "30.10", carbohydrate: "4.00", fat: "7.50" },
          },
        ],
      },
    },
  };
}

/* The recipe.get v2 answer for 20218: directions arrive out of
   order on purpose (the route must sort by direction_number), and
   the serving carries calcium and iron as daily-value percentages
   (the route must leave them out, not relabel them as mg). */
function chickenDetailAnswer() {
  return {
    recipe: {
      recipe_id: "20218",
      recipe_name: "Baked Chicken Parmesan",
      recipe_description: "A lighter take on chicken parmesan.",
      recipe_url: "https://www.fatsecret.com/recipes/baked-chicken-parmesan/Default.aspx",
      recipe_images: { recipe_image: ["https://m.ftscrt.com/static/recipe/20218.jpg"] },
      recipe_types: { recipe_type: ["Main Dish", "Dinner"] },
      number_of_servings: "4",
      grams_per_portion: "234.188",
      preparation_time_min: "10",
      cooking_time_min: "20",
      ingredients: {
        ingredient: [
          { food_id: "1", food_name: "Egg Beaters", ingredient_description: "1/2 cup egg beaters" },
          { food_id: "2", food_name: "Chicken Breast", ingredient_description: "4 breasts chicken breast" },
        ],
      },
      directions: {
        direction: [
          { direction_number: "2", direction_description: "Bake for 20 minutes." },
          { direction_number: "1", direction_description: "Preheat the oven." },
        ],
      },
      serving_sizes: {
        serving: [
          { serving_size_description: "1 serving", calories: "196", protein: "21.52", carbohydrate: "21.29", fat: "2.90", fiber: "3.0", sugar: "5.67", sodium: "860", calcium: "21", iron: "18" },
        ],
      },
    },
  };
}

/* Fetch stub: answers the token exchange (recording the request
   body), the recipe search call (recording the URL), and the
   recipe detail call, per the case mode. */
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
    if (u.startsWith(RECIPES_SEARCH_URL)) {
      captured.searchUrl = u;
      if (mode === "search-http-fail") return new Response("upstream down", { status: 503 });
      if (mode === "search-error-object") return Response.json({ error: { code: 108, message: "Missing scope" } });
      if (mode === "search-empty") return Response.json({ recipes_search: { max_results: "20", page_number: "0", total_results: "0", results: { recipe: [] } } });
      if (mode === "search-single") {
        const one = chickenRecipesAnswer();
        one.recipes_search.total_results = "1";
        one.recipes_search.results.recipe = one.recipes_search.results.recipe[0];
        return Response.json(one);
      }
      return Response.json(chickenRecipesAnswer());
    }
    if (u.startsWith(RECIPE_URL)) {
      captured.recipeUrl = u;
      if (mode === "detail-http-fail") return new Response("upstream down", { status: 503 });
      if (mode === "detail-error-object") return Response.json({ error: { code: 106, message: "Recipe not found" } });
      if (mode === "detail-missing") return Response.json({ recipe: {} });
      return Response.json(chickenDetailAnswer());
    }
    throw new Error("Unexpected fetch in test: " + u);
  };
}

function noFetch() {
  return async (url) => { throw new Error("Unexpected fetch in test: " + String(url)); };
}

const cases = [
  {
    name: "recipes: unconfigured answers 503",
    async run(worker) {
      const { env } = makeEnv({ fatSecret: false });
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
    },
  },
  {
    name: "recipes: the token request asks for the premier scope only",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      assert(captured.tokenBody.includes("scope=premier"), "token body must request the premier scope, got " + captured.tokenBody);
      assert(!captured.tokenBody.includes("scope=basic"), "token body must not request the basic scope, got " + captured.tokenBody);
      const u = new URL(captured.searchUrl);
      assert(u.searchParams.get("search_expression") === "chicken", "search must carry the query, got " + captured.searchUrl);
      assert(u.searchParams.get("region") === "US" && u.searchParams.get("language") === "en", "search must pin the US region and English, got " + captured.searchUrl);
      assert(u.searchParams.get("max_results") === "20", "search must cap the page at 20, got " + captured.searchUrl);
    },
  },
  {
    name: "recipes: filters pass through under FatSecret parameter names",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/recipes", {
        body: {
          query: "chicken",
          recipeType: "Main Dish",
          caloriesFrom: 100,
          caloriesTo: 500,
          proteinPctFrom: 30,
          prepTo: 30,
          mustHaveImages: true,
          sortBy: "caloriesPerServingAscending",
          page: 2,
        },
      }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const u = new URL(captured.searchUrl);
      assert(u.searchParams.get("recipe_type") === "Main Dish", "recipe type must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("calories.from") === "100" && u.searchParams.get("calories.to") === "500", "the calorie range must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("protein_percentage.from") === "30", "the protein floor must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("prep_time.to") === "30", "the prep time cap must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("must_have_images") === "true", "the images flag must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("sort_by") === "caloriesPerServingAscending", "the sort order must pass through, got " + captured.searchUrl);
      assert(u.searchParams.get("page_number") === "2", "the page must pass through, got " + captured.searchUrl);
    },
  },
  {
    name: "recipes: a reversed calorie range is swapped straight",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken", caloriesFrom: 600, caloriesTo: 200 } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const u = new URL(captured.searchUrl);
      assert(u.searchParams.get("calories.from") === "200" && u.searchParams.get("calories.to") === "600", "the range must arrive low to high, got " + captured.searchUrl);
    },
  },
  {
    name: "recipes: values that fail their checks are dropped, never forwarded",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/recipes", {
        body: {
          query: "chicken",
          caloriesFrom: 99999,
          proteinPctFrom: 0,
          proteinPctTo: 250,
          prepFrom: -5,
          sortBy: "random; DROP TABLE",
          mustHaveImages: "yes",
          page: 99,
          bogus: "smuggled",
        },
      }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const u = new URL(captured.searchUrl);
      assert(!u.searchParams.has("calories.from"), "an out-of-range calorie floor must be dropped, got " + captured.searchUrl);
      assert(!u.searchParams.has("protein_percentage.from"), "a zero protein floor must be dropped, got " + captured.searchUrl);
      assert(!u.searchParams.has("protein_percentage.to"), "an out-of-range protein cap must be dropped, got " + captured.searchUrl);
      assert(!u.searchParams.has("prep_time.from"), "a negative prep floor must be dropped, got " + captured.searchUrl);
      assert(!u.searchParams.has("sort_by"), "an unknown sort must be dropped, got " + captured.searchUrl);
      assert(!u.searchParams.has("must_have_images"), "a non-boolean images flag must be dropped, got " + captured.searchUrl);
      assert(u.searchParams.get("page_number") === "0", "an out-of-range page must fall back to 0, got " + captured.searchUrl);
      assert(!u.searchParams.has("bogus"), "an unknown body field must never be forwarded, got " + captured.searchUrl);
    },
  },
  {
    name: "recipes: results normalize to ID-keyed display cards",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(data.total === 764, "the total must map, got " + data.total);
      assert(Array.isArray(data.recipes) && data.recipes.length === 2, "expected 2 recipes, got " + JSON.stringify(data).slice(0, 200));
      const first = data.recipes[0];
      assert(first.id === "20218" && first.source === "FatSecret", "the ID and source must map");
      assert(first.name === "Baked Chicken Parmesan", "the name must map");
      assert(first.image === "https://m.ftscrt.com/static/recipe/20218.jpg", "the photo must map");
      assert(JSON.stringify(first.types) === JSON.stringify(["Main Dish", "Dinner"]), "array types must map, got " + JSON.stringify(first.types));
      assert(first.perServing.kcal === 196 && first.perServing.protein === 21.52, "per-serving calories and protein must map from the search answer");
      const second = data.recipes[1];
      assert(JSON.stringify(second.types) === JSON.stringify(["Main Dish"]), "a lone type string must become a one-item array, got " + JSON.stringify(second.types));
      assert(!("ingredients" in first) && !("directions" in first), "a search hit must not carry a copied recipe body; the ID is the storable value");
    },
  },
  {
    name: "recipes: a single recipe object in the answer still normalizes",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-single");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(Array.isArray(data.recipes) && data.recipes.length === 1, "expected 1 recipe, got " + JSON.stringify(data).slice(0, 200));
      assert(data.recipes[0].name === "Baked Chicken Parmesan", "the single recipe must map");
    },
  },
  {
    name: "recipes: no matches answer 200 with an empty list",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-empty");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "zzzzqqq" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const data = await res.json();
      assert(Array.isArray(data.recipes) && data.recipes.length === 0 && data.total === 0, "expected an empty list and a zero total");
    },
  },
  {
    name: "recipes: an upstream error object answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-error-object");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "recipes: an upstream HTTP failure answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("search-http-fail");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "recipes: a refused token answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("token-refused");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "recipes: a one-letter query answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "c" } }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "recipes: malformed JSON answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { rawBody: "{not json" }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "recipes: the hourly rate limit answers 429",
    async run(worker) {
      const { env, rateLimits } = makeEnv();
      await rateLimits.put("fatsecret:203.0.113.10", "60");
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipes", { body: { query: "chicken" } }), env);
      assert(res.status === 429, "expected 429, got " + res.status);
    },
  },
  {
    name: "recipe: unconfigured answers 503",
    async run(worker) {
      const { env } = makeEnv({ fatSecret: false });
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 503, "expected 503, got " + res.status);
    },
  },
  {
    name: "recipe: the detail normalizes ingredients, directions, servings, and nutrition",
    async run(worker) {
      const { env } = makeEnv();
      const captured = {};
      globalThis.fetch = fatSecretFetch("found", captured);
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 200, "expected 200, got " + res.status);
      const u = new URL(captured.recipeUrl);
      assert(u.searchParams.get("recipe_id") === "20218", "the detail call must carry the ID, got " + captured.recipeUrl);
      const data = await res.json();
      const r = data.recipe;
      assert(r && r.id === "20218" && r.source === "FatSecret", "the ID and source must map");
      assert(r.name === "Baked Chicken Parmesan", "the name must map");
      assert(r.servings === 4 && r.prepMinutes === 10 && r.cookMinutes === 20, "servings and times must map");
      assert(JSON.stringify(r.ingredients) === JSON.stringify(["1/2 cup egg beaters", "4 breasts chicken breast"]), "ingredients must be the written lines, got " + JSON.stringify(r.ingredients));
      assert(JSON.stringify(r.directions) === JSON.stringify(["Preheat the oven.", "Bake for 20 minutes."]), "directions must come back in number order, got " + JSON.stringify(r.directions));
      assert(r.perServing.kcal === 196 && r.perServing.protein === 21.52 && r.perServing.fiber === 3, "per-serving nutrition must map");
      assert(Math.abs(r.perServing.sodium - 0.86) < 1e-9, "sodium must convert mg to g, got " + r.perServing.sodium);
      assert(!("calcium" in r.perServing) && !("iron" in r.perServing), "daily-value percentages must not be relabeled as milligrams");
      assert(r.url.startsWith("https://www.fatsecret.com/"), "the FatSecret page link must ride along for attribution");
    },
  },
  {
    name: "recipe: a missing ID answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: {} }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "recipe: a non-numeric ID answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "abc" } }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "recipe: malformed JSON answers 400",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { rawBody: "{not json" }), env);
      assert(res.status === 400, "expected 400, got " + res.status);
    },
  },
  {
    name: "recipe: an upstream error object answers 404",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("detail-error-object");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 404, "expected 404, got " + res.status);
      const data = await res.json();
      assert(data.error === "That recipe is no longer available.", "the gone recipe must say so in plain words, got " + JSON.stringify(data));
    },
  },
  {
    name: "recipe: an empty recipe in the answer answers 404",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("detail-missing");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 404, "expected 404, got " + res.status);
    },
  },
  {
    name: "recipe: an upstream HTTP failure answers 502",
    async run(worker) {
      const { env } = makeEnv();
      globalThis.fetch = fatSecretFetch("detail-http-fail");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 502, "expected 502, got " + res.status);
    },
  },
  {
    name: "recipe: the hourly rate limit answers 429",
    async run(worker) {
      const { env, rateLimits } = makeEnv();
      await rateLimits.put("fatsecret:203.0.113.10", "60");
      globalThis.fetch = fatSecretFetch("found");
      const res = await worker.fetch(req("/api/fatsecret/recipe", { body: { id: "20218" } }), env);
      assert(res.status === 429, "expected 429, got " + res.status);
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
console.log("\nFatSecret recipes mock tests: " + passed + " passed, " + failed + " failed, " + (passed + failed) + " total (" + cases.length + " cases x " + WORKER_FILES.length + " Worker files).");
process.exit(failed ? 1 : 0);
