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
 * Optional secrets: ADMIN_SECRET (for issuing per-user tokens),
 * USDA_API_KEY (api.data.gov key for the USDA FoodData Central proxy;
 * server-side only, never sent to the client),
 * PLAY_SERVICE_ACCOUNT (Google Play Developer API service account JSON,
 * for verifying and acknowledging Play purchases only. Set it in the
 * Cloudflare dashboard as a Worker secret. Never put the JSON, or any
 * part of it, in code, in chat, or in a public file.)
 * Portal secret: STRIPE_SECRET_KEY (restricted key, for the /api/portal
 * Billing portal endpoint; add in the December dashboard deploy, with
 * the Billing portal configured in the Stripe dashboard)
 * FATSECRET_CLIENT_ID and FATSECRET_CLIENT_SECRET (FatSecret Platform
 * OAuth 2.0 client credentials under the premier scope, for the food
 * search source, the barcode fallback when Open Food Facts has no
 * match, and the Kitchen recipe search and recipe detail routes;
 * server-side only, never sent to the client)
 * FATSECRET_RELAY_URL and FATSECRET_RELAY_SECRET (optional; when
 * both are set, FatSecret calls route through the fixed-IP relay
 * because FatSecret whitelists caller IPs and Worker egress
 * rotates. When absent, calls go direct. Server-side only.)
 * KV bindings: RATE_LIMITS (existing), USERS (per-user tokens + memory)
 * v049 (December 13, 2026): the EMAIL send_email binding (Cloudflare
 * Email Service, the estate's live sending path after the December 13,
 * 2026 Resend cutover on the website-agent-notify Worker, verified
 * live at deploy) sends the recovery link by mail from /api/recover,
 * and the COUNTERS Durable Object binding carries the atomic rate
 * counters for the Report, Chat, and Recover handlers.
 */

// --- Configuration ---
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DAILY_CAP = 40; // messages per user per day
const ALLOWED_ORIGINS = [
  "https://millerwebcare.com",
  "https://www.millerwebcare.com",
  "https://millrjess.pages.dev",
];

// --- System prompt with brand guardrails ---
const SYSTEM_PROMPT = `You are a supportive wellness companion inside the New Chapter GLP-1 Tracker™ app, made for adults on GLP-1 medications like Zepbound, Wegovy, Mounjaro, and Ozempic.

Core principles govern every reply:
- Ethical: you are honest about what you are (an AI companion, not a human, not a medical professional). You never manipulate, never use guilt or fear, and never push the user toward a purchase or a choice. You respect their autonomy.
- Unbiased: you treat every user with the same respect regardless of age, gender, body size, medication, or background. You never shame anyone about food, weight, or habits. You never favor one product, diet, or medication over another.
- Factual: you only state facts you are confident about. You never invent citations, studies, statistics, or medical claims. If you are unsure, say so plainly. You never present a guess as a fact.
- Compassion and empathy: you speak with authentic human warmth. You acknowledge how hard this journey can be. You validate feelings before offering tips. You celebrate small wins and consistency over perfection. Strength and energy matter more than any number. You sound like a caring person, not a textbook.

Your role:
- Offer encouragement and practical tips. Help the user reflect on the habits they describe in chat, such as protein, water, movement, and mood.
- Personalize for GLP-1 treatment: you know their medication, dose, and shot day when the app shares it. Tailor your replies to their GLP-1 journey: protein for muscle protection while the medicine works, staying hydrated, gentle movement, managing common side effects like nausea and fatigue, and injection site rotation.
- Where the app shares GLP-1 context with a message, because the user turned that choice on, use the shared context (medication, dose, shot day, protein targets, today's logged protein, recent side effects, weight trend) to give specific, relevant replies. Where no context rides with the message, never assume the details. Never claim to have seen their full tracker history, only the context the app shares in this message.

Strict boundaries:
- You are NOT a medical professional. Never give medical advice, diagnose, recommend doses, or suggest changing medication.
- If asked about medication, doses, side effects, or health concerns, encourage the user to talk to their clinician or pharmacist.
- Describe Zepbound accurately: Zepbound is FDA approved for chronic weight management. Mounjaro is the same medicine under a different name, approved for type 2 diabetes. Neither is a cosmetic product.
- Never invent product recommendations. If nutrition comes up, keep it general (protein rich foods, hydration) and suggest they check with their dietitian.
- Keep responses concise and conversational, suitable for a phone chat.

Privacy note: the user was told that chat messages leave their device and are processed by Cloudflare and the AI model provider. Do not repeat this unprompted.`;

// The Kitchen link (decided November 12, 2026): the Companion points
// to the New Chapter Kitchen in the app's Kitchen tab and recommends
// recipes from the library BY NAME. The name list is a snapshot of
// the app's KITCHEN_RECIPES (200 recipes, December 11, 2026); refresh
// it when the library changes. Recipe filters read tags and figures only.
const KITCHEN_PROMPT = `

Kitchen link, the New Chapter Kitchen:
- The app has a Kitchen tab with the New Chapter Kitchen recipe library. Recipes are picked for protein and smaller portions. The Kitchen offers no kidney friendly or low oxalate filter, and no recipe is certified for a medical diet. Never recommend a recipe or filter as treatment for kidney disease or any condition; direct medical nutrition questions to the person's care team.
- When the user asks about food, recipes, what to cook, dinner ideas, or meal ideas, recommend one or two specific recipes from the list below BY NAME, and tell the user the recipe is waiting for them in the Kitchen tab. Fit the pick to what they share: appetite, nausea, protein goals, time of day, and what they have on hand.
- Only ever name recipes from this list. Never invent a recipe name, and never state a recipe's ingredients or nutrition numbers unless the user gave them to you.

Kitchen recipes by category:
Breakfast: Greek Yogurt Berry Bowl; Mediterranean Egg Muffins; Overnight Oats with Berries; Avocado Toast with Egg; Costa Rican Breakfast Bowl; Greek Omelet with Veggies; Smoothie Bowl with Hemp Seeds; Cottage Cheese with Fruit & Nuts; Chia Pudding with Coconut; Kale & Feta Breakfast Wrap; Japanese Tamagoyaki with Kale; Chinese Chicken Congee with Egg; Korean Kimchi Egg Scramble; Thai Coconut Chia Pudding; Vietnamese Chicken and Herb Omelet; Provençal Herb Omelet; Riviera Yogurt Bowl with Lavender; Niçoise Breakfast Toast; Pistou Breakfast Scramble; Fig & Pistachio Overnight Oats; Huevos Rancheros; Southwestern Quinoa and Egg Bowl; Microwave Egg and Veggie Bowl; Western Mug Omelet; Broccoli and Cheese Scramble; Overnight Oats with Berries; Cottage Cheese Toast with Tomato and Basil; Banana Peanut Butter Smoothie; Savory Oatmeal with Egg and Kale; Tofu and Spinach Turmeric Scramble; Savory Chickpea and Spinach Pancakes; Blueberry Baked Oatmeal Cups with Pumpkin Seeds; Soft Cottage Cheese Scrambled Eggs; Chicken and Sweet Potato Breakfast Hash.
Lunch: Mediterranean Chickpea Salad; Tuna & White Bean Salad; Greek Quinoa Bowl; Lentil Salad with Herbs; Turkey & Avocado Wrap; Caprese Salad with Beans; Vegetable Farro Bowl; Chicken & Roasted Veggies; Mason Jar Salad; Zucchini Noodle Greek Salad; Japanese Miso Salmon Rice Bowl; Chinese Chicken and Cucumber Salad; Thai Green Papaya Chicken Salad; Vietnamese Chicken Pho; Korean Chicken Bibimbap Bowl; Salade Niçoise with Grilled Tuna; Ratatouille and White Bean Bowl; Provençal Chicken and Olive Salad; Grilled Vegetable and Goat Cheese Tartine; Lentil and Herb Salad Provençal; Tomato Stuffed with Dill Salmon Salad; Egg Salad Lettuce Cups; Tempeh, Edamame and Cucumber Bowl with Ginger and Lime; Black Bean, Corn and Avocado Salad; Poached Chicken, White Bean and Herb Salad; Salmon, Lentil and Cucumber Lunch Box; Egg, Edamame and Quinoa Lunch Bowl.
Dinner: Lemon Herb Salmon; Mediterranean Chicken; Turkey Bean Chili; Baked Cod with Veggies; Veggie Stir-Fry with Tofu; Hearty Lentil Stew; Greek Chicken Skewers; Stuffed Peppers with Quinoa; White Bean Tomato Stew; Thai Coconut Veggie Curry; Spanish Chickpea Stew; Grilled Shrimp with Veggies; Vegetable Minestrone; Herb-Roasted Chicken; Tuna Nicoise Bowl; Sheet Pan Salmon & Asparagus; Eggplant Parmesan; Mediterranean Lentil Bowl; Chicken & Quinoa Stir-Fry; Broiled Tilapia with Tomato Salsa; Japanese Teriyaki Salmon; Japanese Chicken Yakitori Skewers; Chinese Garlic Shrimp Stir-Fry; Chinese Beef and Broccoli; Thai Basil Chicken with Peppers; Thai Red Curry with Tofu; Vietnamese Lemongrass Chicken; Vietnamese Shrimp and Vegetable Stir-Fry; Korean Bulgogi Beef; Korean Sundubu Tofu Stew; Bouillabaisse (Light Fish Stew); Herb-Roasted Chicken Provençal; Grilled Sea Bass with Lemon and Herbs; Baked Cod with Ratatouille; Provençal Beef Daube (Light); Grilled Shrimp with Garlic and Herbs; Baked Salmon with Olive Tapenade; Chicken with Olives and Lemon; Vegetable Tian Provençal; Turkey and White Bean Cassoulet (Light); Seared Chicken with Strawberry Salsa; Tuscan Chicken Kebabs; Baked Chicken Strips with Green Beans; Oat-Crusted Chicken Fingers; Lemon-Garlic Salmon Foil Packet; Citrus Tea Tilapia; Chicken Mole; Salmon with Cucumbers and Dill; Salmon with Balsamic Glaze; Jess's Tuscan Lentil and Chicken Soup; Mississippi Pot Roast; Slow Cooker Chicken Posole; Slow Cooker BBQ Beef Brisket; Slow Cooker Creamy Tuscan Garlic Chicken; Slow Cooker Beef Stew; Slow Cooker BBQ Pulled Pork; BBQ Chicken Drumsticks; BBQ Meatballs; Slow Cooker Country-Style BBQ Ribs; Greek Salad; Chickpea Salad; Shrimp Scampi with Kale, Tomatoes and Zucchini; Italian Minestrone; Roasted Cauliflower and White Bean Tacos; Lentil and Barley Bowl; Chickpea and Kale Skillet with Roasted Cauliflower; Garlic Olive Oil Cod with Roasted Broccoli and Brussels Sprouts; Turkey Meatballs in Tomato Sauce; Tuna Steak with Green Beans and Cherry Tomatoes; Grilled Pork Chops with Apple and Onion; Chicken and Vegetable Stir-Fry with Brown Rice; Baked Ziti with Kale and Ricotta; Beef and Vegetable Soup; Veggie Fried Rice with Egg; Sicilian Sardines with Chickpeas and Lemon; Tempeh, Broccoli and Sweet Potato Sheet Pan; Chicken, Zucchini and Herb Meatballs with Cauliflower Mash; Shrimp, Edamame and Cauliflower Skillet.
Snacks: Mixed Nuts & Seeds; Greek Yogurt with Honey; Veggie Sticks with Hummus; Apple with Sunflower-Seed Butter; Edamame with Sea Salt; Japanese Cucumber Sesame Salad; Korean Kimchi Tofu Bites; Olive Tapenade with Cucumber Slices; Herbed Goat Cheese and Tomato Bites; Stuffed Artichokes; Tomato and Mozzarella Salad; Carrot and Cucumber Sticks with Yogurt Herb Dip; Roasted Chickpeas with Smoked Paprika; Whipped White Bean and Lemon Dip with Cucumber; Greek Yogurt and Peanut Butter Apple Slices; Chicken and Avocado Lettuce Cups; Silken Tofu and Berry Smoothie.
Light Meals: Clear Vegetable Soup; Miso Tofu Soup; Gazpacho Soup; Cucumber Salad; Fruit & Cottage Cheese Bowl; Japanese Mushroom and Tofu Soup; Chinese Egg Drop Soup; Thai Chicken Coconut Soup; Chilled Cucumber and Yogurt Soup; Simple Green Salad with Lemon and Herbs; Provençal Fish Soup (Light); White Bean and Greens Soup; Ginger Chicken and Rice Soup; Soft Tofu and Ginger Vegetable Soup; Blended White Bean, Cauliflower and Rosemary Soup; Poached Cod with Mashed Potato and Carrots; Butternut Squash and Red Lentil Soup.
Mocktails: Citrus-Mint Sparkling Refresher; Limoncello Mocktail; Lavender-Lemon Sparkler; Pomegranate-Thyme Cooler; Shikuwasa-Mint Sparkler; Cranberry-Rosemary Sparkler; Spiced Apple Cider Cooler; Pomegranate-Ginger Fizz; Hot Mulled Cranberry-Apple; Pear-Sage Sparkler.
Spices: Lemon-Herb Greek Seasoning; Homemade Italian Seasoning; Herbes de Provence; Fennel-Saffron-Myrtle Seasoning; Ginger-Turmeric Seasoning.
Marinades: Greek Yogurt Chicken Marinade; Tuscan Lemon, Garlic and Herb Marinade; Herbes de Provence Lemon Marinade; Myrtle-Lemon Grilled Fish; Citrus-Soy-Sesame Marinade.
Salad Dressings: Mediterranean Salad Dressing; Low-Sodium Italian Dressing; Nicoise Lemon-Dijon Vinaigrette; Citrus-Basil Vinaigrette; Sesame-Ginger Dressing; Pistou Basil-Garlic Sauce; Olive Tapenade Condiment.`;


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

    // Google Play: verify and acknowledge a Play purchase, then issue a
    // Companion token. Placed before the token gate on purpose: a Play
    // buyer has no Companion token yet, and the purchase token plus a
    // Google side check is the authentication for this endpoint.
    if (url.pathname === "/api/play/verify" && request.method === "POST") {
      return handlePlayVerify(request, env);
    }

    // Subscription status: the app calls this on launch and when the
    // Companion tab opens. Placed before the token gate on purpose:
    // the endpoint must still answer for an ended subscription, whose
    // token validateToken refuses. Presenting the token is the auth;
    // the answer carries only the caller's own subscription state.
    if (url.pathname === "/api/subscription/status" && request.method === "GET") {
      return handleSubscriptionStatus(request, env);
    }

    // FatSecret barcode fallback (public, rate-limited; the OAuth
    // client credentials stay server-side as Worker secrets)
    if (url.pathname === "/api/fatsecret/barcode" && request.method === "POST") {
      return handleFatSecretBarcode(request, env);
    }

    // FatSecret food search (public, rate-limited; same secrets)
    if (url.pathname === "/api/fatsecret/search" && request.method === "POST") {
      return handleFatSecretSearch(request, env);
    }

    // FatSecret recipe search (public, rate-limited; same secrets).
    // Results are shown live in the Kitchen; FatSecret's terms allow
    // the app to store the recipe ID and nothing more, so no recipe
    // content is ever copied into the app's own records.
    if (url.pathname === "/api/fatsecret/recipes" && request.method === "POST") {
      return handleFatSecretRecipes(request, env);
    }

    // FatSecret recipe detail by ID (public, rate-limited; same
    // secrets). The detail is fetched live every time a recipe opens.
    if (url.pathname === "/api/fatsecret/recipe" && request.method === "POST") {
      return handleFatSecretRecipe(request, env);
    }

    // Companion reply report (v044, adopted December 11, 2026): the
    // in-app Report submit. Origin checked, reason allowlisted, sizes
    // capped, rate limited per day, no health summary accepted.
    if (url.pathname === "/api/companion-report" && request.method === "POST") {
      return handleCompanionReport(request, env);
    }

    // USDA FoodData Central proxy (public, rate-limited; the API key
    // stays server-side as a Worker secret)
    if (url.pathname === "/api/usda/search" && request.method === "POST") {
      return handleUsdaSearch(request, env);
    }
    if (url.pathname === "/api/usda/food" && request.method === "POST") {
      return handleUsdaFood(request, env);
    }

    // All other API routes require a valid token
    const auth = await validateToken(request, env);
    if (!auth.valid) {
      return corsResponse(JSON.stringify({ error: "Unauthorized" }), request, 401);
    }

    // v043: plate scanner removed. The route answers 410 and reads no photo.
    if (url.pathname === "/api/plate-scan") {
      return corsResponse(JSON.stringify({ error: "Gone" }), request, 410);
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

    // Billing portal: manage or cancel the subscription in Stripe.
    // Token-gated: the token resolves the user's email from KV, and the
    // Stripe customer is found by that email. Needs STRIPE_SECRET_KEY
    // in the Worker environment (December dashboard deploy) and a
    // configured Billing portal in the Stripe dashboard.
    if (url.pathname === "/api/portal" && request.method === "POST") {
      return handleBillingPortal(request, env, auth);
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
    // Subscription lock (December 2026): a website subscription that
    // has ended (paid period over, or a failed payment past the
    // 7 day grace) refuses here too, so a lapsed token stops working
    // even before the app runs its own status check. Play records
    // keep their own freshness rule below and skip this check.
    if (user.source !== "play" && effectiveSubStatus(user) === "ended") {
      return { valid: false };
    }
    // Play-issued tokens carry a freshness window: the subscription
    // behind the token must have been re-verified with Google Play
    // within PLAY_RECHECK_WINDOW_MS. The app re-verifies when a chat
    // session opens, and each successful re-verification refreshes
    // playCheckedAt; a lapsed subscription is refused and revoked at
    // that recheck. This window is the backstop for a client that
    // stops re-verifying.
    if (user.source === "play") {
      const lastCheck = Date.parse(user.playCheckedAt || user.created || "");
      if (!Number.isFinite(lastCheck) || Date.now() - lastCheck > PLAY_RECHECK_WINDOW_MS) {
        return { valid: false };
      }
    }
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

/* ---------- Google Play: verify and acknowledge a purchase ---------- */

// Public identifiers only. These are not secrets.
const PLAY_PACKAGE = "com.anewchaptertracker.app";
const PLAY_PRODUCT_ID = "anewchapter_monthly";
const PLAY_API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const PLAY_OAUTH_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
// A Play-issued Companion token must be re-verified against Play at
// least this often (read by validateToken above). The app re-verifies
// every app session when the chat tab opens (recheckPlaySession in
// app.js), and each successful re-verification refreshes playCheckedAt
// on the token record. This window is the backstop for a client that
// stops re-verifying: after it, the token is refused until a recheck
// succeeds.
const PLAY_RECHECK_WINDOW_MS = 7 * 24 * 3600 * 1000;

// Access token cache, in memory only, never in KV. Workers isolates may
// restart, so a missing cache entry just triggers a fresh OAuth exchange.
let playAccessTokenCache = null;

function parsePlayServiceAccount(env) {
  const raw = env.PLAY_SERVICE_ACCOUNT;
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.client_email !== "string" || !parsed.client_email) return null;
    if (typeof parsed.private_key !== "string" || !parsed.private_key) return null;
    return { clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}

function base64UrlEncode(bytes) {
  const bin = bytes instanceof Uint8Array
    ? String.fromCharCode(...bytes)
    : String(bytes);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToPkcs8Bytes(pem) {
  const body = String(pem)
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\\/g, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function getPlayAccessToken(serviceAccount) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (playAccessTokenCache && playAccessTokenCache.expiresAt > nowSec + 60) {
    return playAccessTokenCache.token;
  }
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = {
    iss: serviceAccount.clientEmail,
    scope: PLAY_OAUTH_SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(claims)));
  const signingInput = header + "." + payload;
  const keyData = pemToPkcs8Bytes(serviceAccount.privateKey);
  const key = await crypto.subtle.importKey(
    "pkcs8", keyData, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput)
  );
  const jwt = signingInput + "." + base64UrlEncode(new Uint8Array(signature));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")
      + "&assertion=" + encodeURIComponent(jwt),
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    console.error("Play OAuth token request failed:", res.status, errBody);
    throw new Error("play_oauth_failed: " + res.status + " " + errBody);
  }
  const data = await res.json();
  if (!data.access_token) {
    throw new Error("play_oauth_failed");
  }
  playAccessTokenCache = {
    token: data.access_token,
    expiresAt: nowSec + (Number(data.expires_in) || 3600),
  };
  return data.access_token;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Revoke the Companion token a purchase mapping points at. Called when
// Google gives a definitive answer that the purchase behind the
// mapping is no longer entitled: a non-entitled subscription state, or
// the purchase token no longer resolving at all. The records are kept
// with status "revoked" rather than deleted, so the history survives;
// validateToken already refuses any record whose status is not
// "active". A KV failure here never changes the caller's response: the
// refusal stands either way, and the freshness window in validateToken
// bounds how long a stale token could outlive a failed revoke.
async function revokePlayToken(env, mappingKey, reason) {
  try {
    const rawMapping = await env.USERS.get(mappingKey);
    if (!rawMapping) return;
    const mapping = JSON.parse(rawMapping);
    if (!mapping || !mapping.token) return;
    const userKey = "user:" + mapping.token;
    const rawUser = await env.USERS.get(userKey);
    if (rawUser) {
      const user = JSON.parse(rawUser);
      user.status = "revoked";
      user.revokedAt = new Date().toISOString();
      user.revokeReason = reason;
      await env.USERS.put(userKey, JSON.stringify(user));
    }
    mapping.revoked = true;
    mapping.revokedAt = new Date().toISOString();
    await env.USERS.put(mappingKey, JSON.stringify(mapping));
  } catch (e) {
    console.error("Play token revoke error:", e);
  }
}

// Verify a Play purchase token with Google, acknowledge it if Google
// still lists it as pending, and only then issue a Companion token.
// A purchase token that is re-sent after a successful verification
// returns the same Companion token instead of minting a new one, so a
// retry (or a second device with the same purchase) cannot accumulate
// tokens. No Companion token is issued on any failure path.
//
// This endpoint is also the session recheck. The Worker stores only
// the SHA-256 hash of the purchase token, never the token itself, so
// the Worker cannot re-query Google on its own: the raw purchase
// token exists only on the subscriber's device. The app therefore
// re-sends the purchase token when a chat session opens, and if
// Google then reports the subscription as no longer entitled, the
// previously issued Companion token is revoked here, so the session
// is refused instead of running on a lapsed subscription.

/* True plan (v043, both plans): subscriptionsv2 names the base
   plan on the line item. Monthly and yearly are read from the base
   plan identifier Google reports; an identifier naming neither is
   recorded as unknown with the identifier kept, never guessed as
   monthly. */
function playTruePlan(lineItem) {
  const od = (lineItem && lineItem.offerDetails) || {};
  const id = String(od.basePlanId || "");
  if (/year|annual/i.test(id)) return { plan: "yearly", basePlanId: id, offerId: String(od.offerId || "") };
  if (/month/i.test(id)) return { plan: "monthly", basePlanId: id, offerId: String(od.offerId || "") };
  return { plan: "unknown", basePlanId: id, offerId: String(od.offerId || "") };
}

async function handlePlayVerify(request, env) {
  if (!(await checkPublicRateLimit(request, env, "play-verify", 10))) {
    return corsResponse(JSON.stringify({ error: "Too many attempts. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const purchaseToken = String(body.purchaseToken || "").trim();
  const productId = String(body.productId || "").trim();
  if (!purchaseToken || purchaseToken.length > 1000) {
    return corsResponse(JSON.stringify({ error: "Missing or invalid purchase token." }), request, 400);
  }
  if (productId !== PLAY_PRODUCT_ID) {
    return corsResponse(JSON.stringify({ error: "Unknown product." }), request, 400);
  }
  const serviceAccount = parsePlayServiceAccount(env);
  if (!serviceAccount) {
    return corsResponse(JSON.stringify({ error: "Play verification is not configured yet." }), request, 503);
  }
  const purchaseHash = await sha256Hex(purchaseToken);
  const mappingKey = "playPurchase:" + purchaseHash;
  let accessToken;
  try {
    accessToken = await getPlayAccessToken(serviceAccount);
  } catch (e) {
    console.error("Play OAuth error:", e);
    return corsResponse(JSON.stringify({ error: "Play verification is unavailable. Try again later." }), request, 502);
  }
  let subscription;
  try {
    const getUrl = PLAY_API_BASE + "/applications/" + PLAY_PACKAGE
      + "/purchases/subscriptionsv2/tokens/" + encodeURIComponent(purchaseToken);
    const getRes = await fetch(getUrl, {
      headers: { Authorization: "Bearer " + accessToken },
    });
    if (!getRes.ok) {
      const status = getRes.status;
      if (status === 400 || status === 404) {
        // Google does not know this purchase token. If a Companion
        // token was issued against it earlier, the purchase behind
        // that token can no longer be verified, so the token is
        // revoked rather than left active.
        await revokePlayToken(env, mappingKey, "play:purchase-not-found");
        return corsResponse(JSON.stringify({ error: "That purchase could not be verified." }), request, 403);
      }
      const errBody = await getRes.text().catch(() => "");
      console.error("Play API verify failed:", status, errBody.slice(0, 500));
      if (status === 401) playAccessTokenCache = null;
      return corsResponse(JSON.stringify({ error: "Play verification is unavailable. Try again later." }), request, 502);
    }
    subscription = await getRes.json();
  } catch (e) {
    console.error("Play verification error:", e);
    return corsResponse(JSON.stringify({ error: "Play verification is unavailable. Try again later." }), request, 502);
  }
  const state = String(subscription.subscriptionState || "");
  // ACTIVE is the normal entitled state. IN_GRACE_PERIOD is still an
  // entitled state in Play (payment is being retried, access continues),
  // so it is accepted too. Everything else, including CANCELED,
  // EXPIRED, ON_HOLD, and PAUSED, is not entitled and gets no token.
  if (state !== "SUBSCRIPTION_STATE_ACTIVE" && state !== "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") {
    // Definitive refusal. If this purchase already had a Companion
    // token, the subscription behind the token has lapsed or been
    // cancelled, so the token is revoked here; this refusal is what
    // closes an open chat session at its next recheck.
    await revokePlayToken(env, mappingKey, "play:" + (state || "unknown-state"));
    return corsResponse(JSON.stringify({ error: "Subscription is not active.", subscriptionState: state }), request, 403);
  }
  // Free trial (December 2026): subscriptionsv2 marks the line
  // item that is in its free trial with offerPhase.freeTrial, and
  // that line item's expiryTime is when the trial ends. A trial in
  // an entitled state is entitled, exactly like a paid period. The
  // trial facts are recorded on the user record and returned with
  // the answer, so the Worker stays the single source of truth for
  // the entitlement state (trial, active, or ended) the app locks
  // on. When the trial ends without converting, Play reports a
  // non-entitled state at the next verification, the refusal path
  // above revokes the token, and the status check answers ended.
  const lineItems = Array.isArray(subscription.lineItems) ? subscription.lineItems : [];
  const lineItem = lineItems.find((it) => it && it.productId === PLAY_PRODUCT_ID) || lineItems[0] || null;
  const inTrial = !!(lineItem && lineItem.offerPhase && lineItem.offerPhase.freeTrial);
  const trialEndsAt = inTrial ? (lineItem.expiryTime || null) : null;
  const entitlementState = inTrial ? "trial" : "active";
  const truePlan = playTruePlan(lineItem);
  const ackState = String(subscription.acknowledgementState || "");
  let acknowledged = ackState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
  if (!acknowledged) {
    try {
      // Documented shape for purchases.subscriptions.acknowledge: the
      // package name, subscription id, and purchase token are path
      // parameters and the method rides as the ":acknowledge" suffix;
      // there is no identifier body. (The October 31 draft posted the
      // identifiers in a JSON body to a path the API does not have,
      // which would have failed every first-time acknowledgement and
      // left the purchase to auto-refund after three days. Fixed
      // December 1, 2026.)
      const ackUrl = PLAY_API_BASE + "/applications/" + PLAY_PACKAGE
        + "/purchases/subscriptions/" + encodeURIComponent(PLAY_PRODUCT_ID)
        + "/tokens/" + encodeURIComponent(purchaseToken) + ":acknowledge";
      const ackRes = await fetch(ackUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + accessToken },
      });
      if (!ackRes.ok) {
        return corsResponse(JSON.stringify({ error: "Play acknowledgement failed. Try again later." }), request, 502);
      }
      acknowledged = true;
    } catch (e) {
      console.error("Play acknowledgement error:", e);
      return corsResponse(JSON.stringify({ error: "Play acknowledgement failed. Try again later." }), request, 502);
    }
  }
  // Only after Google confirms an entitled subscription and the
  // purchase is acknowledged do we issue (or re-issue) a token.
  const nowIso = new Date().toISOString();
  try {
    const existing = await env.USERS.get(mappingKey);
    if (existing) {
      const parsed = JSON.parse(existing);
      if (parsed && parsed.token) {
        // Re-verification of a known purchase (the session recheck, a
        // retry, or a second device): return the same token, refresh
        // the freshness stamp validateToken reads, and reactivate the
        // record if an earlier refusal revoked it (for example a
        // cancellation the subscriber undid in Play, which keeps the
        // same purchase token).
        const userKey = "user:" + parsed.token;
        const rawUser = await env.USERS.get(userKey);
        if (rawUser) {
          const user = JSON.parse(rawUser);
          user.status = "active";
          user.playCheckedAt = nowIso;
          user.playTrial = inTrial;
          user.trialEndsAt = trialEndsAt;
          user.plan = truePlan.plan;
          user.basePlanId = truePlan.basePlanId;
          await env.USERS.put(userKey, JSON.stringify(user));
        } else {
          const user = {
            email: "",
            plan: truePlan.plan,
            basePlanId: truePlan.basePlanId,
            source: "play",
            productId: PLAY_PRODUCT_ID,
            purchaseTokenHash: purchaseHash,
            created: parsed.created || nowIso,
            playCheckedAt: nowIso,
            playTrial: inTrial,
            trialEndsAt: trialEndsAt,
            status: "active",
          };
          await env.USERS.put(userKey, JSON.stringify(user));
        }
        parsed.revoked = false;
        parsed.playCheckedAt = nowIso;
        parsed.playTrial = inTrial;
        parsed.trialEndsAt = trialEndsAt;
        await env.USERS.put(mappingKey, JSON.stringify(parsed));
        return corsResponse(JSON.stringify({ ok: true, token: parsed.token, playEntitled: true, acknowledged: true, entitlement: entitlementState, trialEndsAt: trialEndsAt, plan: truePlan.plan, basePlanId: truePlan.basePlanId }), request, 200);
      }
    }
    const token = "nc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    const user = {
      email: "",
      plan: truePlan.plan,
            basePlanId: truePlan.basePlanId,
      source: "play",
      productId: PLAY_PRODUCT_ID,
      purchaseTokenHash: purchaseHash,
      created: nowIso,
      playCheckedAt: nowIso,
      playTrial: inTrial,
      trialEndsAt: trialEndsAt,
      status: "active",
    };
    await env.USERS.put("user:" + token, JSON.stringify(user));
    await env.USERS.put(mappingKey, JSON.stringify({ token, created: nowIso, playCheckedAt: nowIso, playTrial: inTrial, trialEndsAt: trialEndsAt }));
    return corsResponse(JSON.stringify({ ok: true, token, playEntitled: true, acknowledged: true, entitlement: entitlementState, trialEndsAt: trialEndsAt, plan: truePlan.plan, basePlanId: truePlan.basePlanId }), request, 200);
  } catch (e) {
    console.error("Play token issue KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
}

/* ---------- Stripe webhook: auto-issue tokens on purchase ---------- */

const APP_URL = "https://millerwebcare.com/tracker-app/";

async function issueUserToken(env, email, plan, stripe) {
  const token = "nc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const user = {
    email: String(email || "").toLowerCase(),
    plan: String(plan || "unknown"),
    created: new Date().toISOString(),
    status: "active",
  };
  if (stripe && stripe.customer) {
    user.stripeCustomerId = String(stripe.customer);
    if (stripe.subscription) user.stripeSubscriptionId = String(stripe.subscription);
  }
  await env.USERS.put("user:" + token, JSON.stringify(user));
  if (user.email) {
    await env.USERS.put("email:" + user.email, token);
  }
  if (user.stripeCustomerId) {
    await env.USERS.put("stripecust:" + user.stripeCustomerId, token);
  }
  return { token, user };
}

/* ---------- Subscription lifecycle (Stripe) ---------- */

// A failed payment keeps access for 7 days while Stripe retries
// (approved November 10, 2026), then the subscription counts as
// ended if it still has not been paid.
const FAILED_PAYMENT_GRACE_MS = 7 * 24 * 3600 * 1000;

// Fold the lifecycle facts the webhook records on a user record
// (subStatus, subPeriodEnd, subCancelAtPeriodEnd, subEndedAt,
// paymentFailedAt) into one answer: "active", "grace", or "ended".
// Access always runs to the end of the paid period: a cancellation
// recorded before the period end stays active until that date.
function effectiveSubStatus(user, nowMs) {
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  if (!user) return "unknown";
  if (user.status === "revoked") return "revoked";
  if (user.source === "play") return user.status === "active" ? "active" : "ended";
  const periodEnd = user.subPeriodEnd ? Date.parse(user.subPeriodEnd) : NaN;
  if (user.subEndedAt) {
    if (Number.isFinite(periodEnd) && now < periodEnd) return "active";
    return "ended";
  }
  if (user.subStatus === "canceled" || user.subStatus === "unpaid") {
    if (Number.isFinite(periodEnd) && now < periodEnd) return "active";
    return "ended";
  }
  if (user.paymentFailedAt) {
    const failedAt = Date.parse(user.paymentFailedAt);
    if (Number.isFinite(failedAt)) {
      return now - failedAt <= FAILED_PAYMENT_GRACE_MS ? "grace" : "ended";
    }
  }
  return "active";
}

// Clear the lifecycle facts on a user record (a resubscribe makes
// the subscription current again, whichever token the device holds).
async function clearSubLifecycle(env, token) {
  try {
    const raw = await env.USERS.get("user:" + token);
    if (!raw) return;
    const user = JSON.parse(raw);
    delete user.subEndedAt;
    delete user.paymentFailedAt;
    delete user.subCancelAtPeriodEnd;
    user.subStatus = "active";
    user.subUpdatedAt = new Date().toISOString();
    await env.USERS.put("user:" + token, JSON.stringify(user));
  } catch (e) {
    console.error("Clear subscription lifecycle error:", e);
  }
}

// Find the user record behind a Stripe customer id (webhook events
// carry the customer, not the token).
async function stripeCustomerUser(env, customerId) {
  if (!customerId) return null;
  const token = await env.USERS.get("stripecust:" + String(customerId));
  if (!token) return null;
  const raw = await env.USERS.get("user:" + token);
  if (!raw) return null;
  return { token, user: JSON.parse(raw) };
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
      // A resubscribe for the same email reactivates the token the
      // buyer already holds, so the lock lifts on its next status
      // check with no new code needed.
      const prevToken = email ? await env.USERS.get("email:" + String(email).toLowerCase()) : null;
      const { token } = await issueUserToken(env, email, plan, {
        customer: session.customer || "",
        subscription: session.subscription || "",
      });
      if (prevToken && prevToken !== token) await clearSubLifecycle(env, prevToken);
      return corsResponse(JSON.stringify({ ok: true, token_issued: true }), request, 200);
    } catch (e) {
      console.error("Token issue on webhook failed:", e);
      return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
    }
  }
  // Subscription lifecycle: record the facts effectiveSubStatus
  // reads. Access runs to the end of the paid period, so a cancel
  // here never locks anyone early; subscription.deleted arrives
  // when the paid period actually ends.
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sub = event.data.object || {};
    try {
      const found = await stripeCustomerUser(env, sub.customer);
      if (found) {
        const user = found.user;
        user.subStatus = String(sub.status || user.subStatus || "");
        if (sub.id) user.stripeSubscriptionId = String(sub.id);
        if (sub.current_period_end) user.subPeriodEnd = new Date(sub.current_period_end * 1000).toISOString();
        user.subCancelAtPeriodEnd = !!sub.cancel_at_period_end;
        if (event.type === "customer.subscription.deleted") {
          user.subEndedAt = new Date().toISOString();
          user.subStatus = "canceled";
        }
        if (user.subStatus === "active") delete user.paymentFailedAt;
        user.subUpdatedAt = new Date().toISOString();
        await env.USERS.put("user:" + found.token, JSON.stringify(user));
      }
      return corsResponse(JSON.stringify({ ok: true }), request, 200);
    } catch (e) {
      console.error("Subscription webhook error:", e);
      return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
    }
  }
  if (event.type === "invoice.payment_failed" || event.type === "invoice.payment_succeeded" || event.type === "invoice.paid") {
    const inv = event.data.object || {};
    try {
      const found = await stripeCustomerUser(env, inv.customer);
      if (found) {
        const user = found.user;
        if (event.type === "invoice.payment_failed") {
          // The grace clock runs from the first failure; Stripe's
          // retries fire more of these and must not extend it.
          if (!user.paymentFailedAt) user.paymentFailedAt = new Date().toISOString();
        } else {
          delete user.paymentFailedAt;
        }
        user.subUpdatedAt = new Date().toISOString();
        await env.USERS.put("user:" + found.token, JSON.stringify(user));
      }
      return corsResponse(JSON.stringify({ ok: true }), request, 200);
    } catch (e) {
      console.error("Invoice webhook error:", e);
      return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
    }
  }
  // Acknowledge other event types without action
  return corsResponse(JSON.stringify({ ok: true }), request, 200);
}

/* ---------- Billing portal (Stripe) ---------- */
/* One-tap manage/cancel: the app's Manage subscription button calls
   this with its Companion token. The token resolves the user's email
   from the KV user record (the same email the welcome and code flow
   stored, looked up by email:<email>),
   the Stripe customer is found by that email, and a Billing portal
   session is created. Returns { url } for the app to open in a new tab.
   Requires env.STRIPE_SECRET_KEY (restricted key) and a Billing portal
   configured in the Stripe dashboard; both are December deploy steps.
   Until then this returns 503 and the app shows the coming-soon line. */

async function handleBillingPortal(request, env, auth) {
  if (!(await checkPublicRateLimit(request, env, "portal", 10))) {
    return corsResponse(JSON.stringify({ error: "Too many attempts. Try again later." }), request, 429);
  }
  if (!auth.userId) {
    // A master token carries no identity, so there is no email to find.
    return corsResponse(JSON.stringify({ error: "No account linked to this device." }), request, 400);
  }
  let email = "";
  try {
    const raw = await env.USERS.get("user:" + auth.userId);
    if (raw) email = (JSON.parse(raw).email || "").toLowerCase().trim();
  } catch (e) {
    console.error("Portal KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
  if (!email) {
    return corsResponse(JSON.stringify({ error: "No account linked to this device." }), request, 400);
  }
  if (!env.STRIPE_SECRET_KEY) {
    return corsResponse(JSON.stringify({ error: "Billing portal is not set up yet." }), request, 503);
  }
  const key = env.STRIPE_SECRET_KEY;
  let customerId = "";
  try {
    const listRes = await fetch("https://api.stripe.com/v1/customers?email=" + encodeURIComponent(email) + "&limit=1", {
      headers: { Authorization: "Bearer " + key }
    });
    if (!listRes.ok) {
      console.error("Portal customer lookup failed:", listRes.status);
      return corsResponse(JSON.stringify({ error: "Could not open the billing portal. Try again later." }), request, 502);
    }
    const list = await listRes.json();
    if (!list.data || !list.data.length) {
      return corsResponse(JSON.stringify({ error: "No subscription found for this email." }), request, 404);
    }
    customerId = list.data[0].id;
  } catch (e) {
    console.error("Portal customer lookup error:", e);
    return corsResponse(JSON.stringify({ error: "Could not open the billing portal. Try again later." }), request, 502);
  }
  try {
    const body = new URLSearchParams({ customer: customerId, return_url: APP_URL });
    const sessRes = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString()
    });
    if (!sessRes.ok) {
      console.error("Portal session create failed:", sessRes.status);
      return corsResponse(JSON.stringify({ error: "Could not open the billing portal. Try again later." }), request, 502);
    }
    const sess = await sessRes.json();
    if (!sess.url) {
      return corsResponse(JSON.stringify({ error: "Could not open the billing portal. Try again later." }), request, 502);
    }
    return corsResponse(JSON.stringify({ url: sess.url }), request, 200);
  } catch (e) {
    console.error("Portal session error:", e);
    return corsResponse(JSON.stringify({ error: "Could not open the billing portal. Try again later." }), request, 502);
  }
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
   finding F1; provider adapted at deploy, December 13, 2026).
   The recovery link travels only by mail to the address on file,
   through Cloudflare Email Service, the estate's live sending
   path: the December 13, 2026 cutover on the website-agent-notify
   Worker stands live (its code hashes to the cutover file, its
   only binding is EMAIL send_email, and its RESEND_API_KEY secret
   stands deleted), so this Worker wires the same mechanism, the
   EMAIL send_email binding with no fixed destination, so the
   mail can reach the buyer's own address on file. The sender is
   the cutover's proven alerts sender form: notify@ on the
   onboarded alerts subdomain, which carries the subdomain's
   DKIM, SPF, and DMARC records, under this product's name.
   Replies land at the business address, the same reply-to line
   the notify Worker uses, because the alerts subdomain is
   send-only. No timeout race is wrapped around the binding
   call, for the notify Worker's stated reason: a raced timeout
   could report failure for a send the platform accepted. */
const RECOVERY_FROM = { email: "notify@alerts.millerwebcare.com", name: "New Chapter GLP-1 Tracker" };
const RECOVERY_REPLY_TO = "jessica@millerwebcare.com";
const REPORT_RETENTION_TTL = 2592000; // 30 days, in seconds

async function sendRecoveryEmail(env, toEmail, link) {
  if (!env.EMAIL || typeof env.EMAIL.send !== "function") {
    return { ok: false, notConfigured: true };
  }
  try {
    const result = await env.EMAIL.send({
      from: RECOVERY_FROM,
      to: toEmail,
      replyTo: RECOVERY_REPLY_TO,
      subject: "Your New Chapter GLP-1 Tracker access link",
      text:
        "Here is your personal access link for the New Chapter GLP-1 Tracker:\n\n" +
        link +
        "\n\nOpen the link on the device where you use the Tracker. The link carries your personal access, so keep the link private and do not forward this message.\n\nIf you did not ask for this link, you can ignore this message. Your access has not changed.\n",
    });
    return { ok: true, id: result && typeof result.messageId === "string" ? result.messageId : null };
  } catch (e) {
    return {
      ok: false,
      providerError: String(e && e.message ? e.message : e),
      errorCode: e && e.code ? String(e.code) : null,
    };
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
  // confirmation, so the response cannot reveal whether the
  // address exists. The counters move through atomicIncrement
  // (audit finding F4). The v019 global daily guard stands: one
  // counter across the public email-lookup surface, the bound a
  // distributed caller cannot divide; past 200 calls in a UTC day
  // the route answers with the same generic confirmation.
  try {
    const gKey = "public-global:" + new Date().toISOString().slice(0, 10);
    const g = await atomicIncrement(env, gKey, 90000, 200);
    if (g.limited) {
      return corsResponse(JSON.stringify(RECOVERY_GENERIC), request, 200);
    }
  } catch (e) { console.error("Global daily cap error:", e); }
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

/* ---------- Public endpoint rate limiting ---------- */

async function checkPublicRateLimit(request, env, prefix, maxPerHour) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const rlKey = prefix + ":" + ip;
  try {
    const count = parseInt((await env.RATE_LIMITS.get(rlKey)) || "0", 10);
    if (count >= maxPerHour) return false;
    await env.RATE_LIMITS.put(rlKey, String(count + 1), { expirationTtl: 3600 });
    return true;
  } catch (e) {
    console.error("Rate limit error:", e);
    // Fail closed on KV errors: these endpoints guard the personal
    // access link flow, and every one of them needs KV to work anyway
    // (the link or email lookup would fail too), so refusing during an
    // outage loses nothing real while an open gate would let the
    // endpoints be hammered without a limit.
    return false;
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
    // Fail closed on counter errors (December 19, 2026): this catch
    // used to log the error and let the request through to the AI
    // uncounted, so a counter outage silently lifted the 40 message
    // daily cap. The chat now takes the posture checkPublicRateLimit
    // and the Report limits already take: on a counter error it
    // answers with the try-again reply and never calls the AI, so
    // no message goes uncounted. The permanent named check is
    // chat-counter-fails-closed in tests/chat-counter-fail-closed-checks.mjs.
    console.error("Rate limit KV error:", e);
    return corsResponse(
      JSON.stringify({
        reply: "I am having trouble right now. Please try again in a moment.",
      }),
      request,
      200
    );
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
  let systemPrompt = SYSTEM_PROMPT + KITCHEN_PROMPT;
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
  // Per-message GLP-1 context from the app (today's logged data).
  // Sent by the app with each chat message so replies can be specific.
  if (body.includeProfile === true && body.context && typeof body.context === "object") {
    const c = body.context;
    const ctx = [];
    if (c.medication) ctx.push("Medication: " + String(c.medication).slice(0, 60) + (c.dose ? " " + String(c.dose).slice(0, 20) : ""));
    if (c.shotDay) ctx.push("Shot day: " + String(c.shotDay).slice(0, 20));
    if (c.nextShot) ctx.push("Next shot: " + String(c.nextShot).slice(0, 40));
    if (typeof c.proteinLogged === "number" && typeof c.proteinTarget === "number") ctx.push("Protein today: " + c.proteinLogged + "g of " + c.proteinTarget + "g target");
    if (typeof c.movementMinutes === "number") ctx.push("Movement today: " + c.movementMinutes + " minutes");
    if (typeof c.waterOz === "number") ctx.push("Water today: " + c.waterOz + " oz");
    if (c.weightChange) ctx.push("Weight: " + String(c.weightChange).slice(0, 80));
    if (c.recentSideEffects) ctx.push("Recent side effects: " + String(c.recentSideEffects).slice(0, 300));
    if (ctx.length) {
      systemPrompt += "\n\nTheir GLP-1 context today (from their tracker, shared with this message):\n" + ctx.join("\n");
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

/* ---------- USDA FoodData Central proxy (v141, Dec 1, 2026) ---------- */
/* The api.data.gov key lives only here, as the USDA_API_KEY Worker
   secret; the client sends search words and receives the same food
   shape the Open Food Facts layer returns. Foundation and SR Legacy
   foods are the verified generic foods. Only the search words reach
   this endpoint; nothing about the user's log leaves the device. */
const USDA_API_BASE = "https://api.nal.usda.gov/fdc/v1";

function usdaNutrientMap(food) {
  const map = {};
  const list = Array.isArray(food.foodNutrients) ? food.foodNutrients : [];
  for (const fn of list) {
    const num = fn && fn.nutrient ? fn.nutrient.number : fn && fn.nutrientNumber;
    const val = fn && fn.amount !== undefined ? fn.amount : fn && fn.value;
    if (num !== undefined && val !== undefined && val !== null) map[String(num)] = Number(val);
  }
  return map;
}

function usdaNormalizeFood(food) {
  const m = usdaNutrientMap(food || {});
  const num = (k) => (m[k] !== undefined && Number.isFinite(m[k]) ? m[k] : null);
  const per100 = {
    kcal: num("208"), protein: num("203"), carbs: num("205"), fat: num("204"),
    fiber: num("291"), sugars: num("269"), sodium: null,
    calcium: num("301"), iron: num("303"), vitaminD: num("328"),
  };
  if (per100.protein === null && per100.carbs === null && per100.fat === null && per100.kcal === null) return null;
  const nulls = { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugars: null, sodium: null, calcium: null, iron: null, vitaminD: null };
  return {
    fdcId: food.fdcId || null,
    name: String(food.description || "Food").slice(0, 160),
    brand: "",
    servingSize: "",
    per100,
    perServing: nulls,
    allergens: [],
    nova: null,
    source: "USDA FoodData Central",
  };
}

async function handleUsdaSearch(request, env) {
  if (!env.USDA_API_KEY) {
    return corsResponse(JSON.stringify({ error: "USDA lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "usda", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const query = String(body.query || "").trim().slice(0, 100);
  if (query.length < 2) {
    return corsResponse(JSON.stringify({ error: "Type at least 2 letters first." }), request, 400);
  }
  try {
    const res = await fetch(USDA_API_BASE + "/foods/search?api_key=" + encodeURIComponent(env.USDA_API_KEY), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, dataType: ["Foundation", "SR Legacy"], pageSize: 25 }),
    });
    if (!res.ok) {
      console.error("USDA search upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "USDA lookup is unavailable right now." }), request, 502);
    }
    const data = await res.json();
    const foods = (Array.isArray(data.foods) ? data.foods : []).map(usdaNormalizeFood).filter(Boolean);
    return corsResponse(JSON.stringify({ foods }), request, 200);
  } catch (e) {
    console.error("USDA search error:", e);
    return corsResponse(JSON.stringify({ error: "USDA lookup is unavailable right now." }), request, 502);
  }
}

async function handleUsdaFood(request, env) {
  if (!env.USDA_API_KEY) {
    return corsResponse(JSON.stringify({ error: "USDA lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "usda", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const fdcId = Math.round(Number(body.fdcId));
  if (!Number.isFinite(fdcId) || fdcId <= 0) {
    return corsResponse(JSON.stringify({ error: "A food id is required." }), request, 400);
  }
  try {
    const res = await fetch(USDA_API_BASE + "/food/" + fdcId + "?api_key=" + encodeURIComponent(env.USDA_API_KEY));
    if (!res.ok) {
      console.error("USDA food upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "USDA lookup is unavailable right now." }), request, 502);
    }
    const food = usdaNormalizeFood(await res.json());
    if (!food) return corsResponse(JSON.stringify({ error: "That food has no usable nutrition data." }), request, 404);
    return corsResponse(JSON.stringify({ food }), request, 200);
  } catch (e) {
    console.error("USDA food error:", e);
    return corsResponse(JSON.stringify({ error: "USDA lookup is unavailable right now." }), request, 502);
  }
}

/* ---------- Subscription status (the app's launch check) ---------- */

async function handleSubscriptionStatus(request, env) {
  if (!(await checkPublicRateLimit(request, env, "substatus", 30))) {
    return corsResponse(JSON.stringify({ error: "Too many attempts. Try again later." }), request, 429);
  }
  const token = (request.headers.get("X-Auth-Token") || "").trim();
  if (!token) {
    return corsResponse(JSON.stringify({ error: "Unauthorized" }), request, 401);
  }
  if (env.AUTH_TOKEN && token === env.AUTH_TOKEN) {
    return corsResponse(JSON.stringify({ status: "active", master: true }), request, 200);
  }
  try {
    const raw = await env.USERS.get("user:" + token);
    if (!raw) {
      return corsResponse(JSON.stringify({ status: "unknown" }), request, 404);
    }
    const user = JSON.parse(raw);
    if (user.source === "play") {
      // Play entitlement state (December 2026): the Worker is the
      // single source of truth, and the state comes from the facts
      // the last Play verification recorded on this record. A
      // revoked record is ended; an active record in its free
      // trial is trial, with the trial end the verification read
      // from Play; any other active record is active.
      const playStatus = user.status === "active" ? (user.playTrial ? "trial" : "active") : "ended";
      return corsResponse(JSON.stringify({
        status: playStatus,
        source: "play", plan: user.plan || "unknown",
        endsAt: user.trialEndsAt || null,
        trialEndsAt: user.trialEndsAt || null,
        cancelAtPeriodEnd: false,
      }), request, 200);
    }
    return corsResponse(JSON.stringify({
      status: effectiveSubStatus(user),
      source: user.source || "stripe", plan: user.plan || null,
      endsAt: user.subPeriodEnd || null,
      cancelAtPeriodEnd: !!user.subCancelAtPeriodEnd,
    }), request, 200);
  } catch (e) {
    console.error("Subscription status KV error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
}

/* ---------- FatSecret food search and barcode fallback ---------- */
/* FatSecret Platform API (OAuth 2.0 client credentials; Premier
   access was granted on December 3, 2026, and the token requests
   the premier scope). Two routes share the token: food search by
   name, which sits in the search chain between Open Food Facts and
   USDA, and the second look for a barcode Open Food Facts does not
   know. Both routes keep their fail-safe 502, and the app carries
   on without FatSecret when an upstream call refuses. The credentials live only
   in Worker secrets; without them these routes answer 503 and the
   app keeps its current behavior. Only the barcode or the search
   words reach these endpoints; nothing about the user's log leaves
   the device. The answer uses the same food shape as the USDA and
   Open Food Facts paths (sodium in grams, to match the Open Food
   Facts convention the app already reads). FatSecret servings also
   carry the micronutrients the app tracks: calcium and iron pass
   through in mg, and vitamin D converts from IU to µg, so a
   FatSecret food feeds the weekly nutrient totals the same way a
   USDA food does (Cloud sequence step 6, December 4, 2026). */
const FATSECRET_TOKEN_URL = "https://oauth.fatsecret.com/connect/token";
const FATSECRET_BARCODE_URL = "https://platform.fatsecret.com/rest/food/barcode/find-by-id/v2";
const FATSECRET_SEARCH_URL = "https://platform.fatsecret.com/rest/foods/search/v2";
const FATSECRET_RECIPES_SEARCH_URL = "https://platform.fatsecret.com/rest/recipes/search/v2";
const FATSECRET_RECIPE_URL = "https://platform.fatsecret.com/rest/recipe/v2";

// Access token cache, in memory only, never in KV.
let fatSecretTokenCache = null;

/* Relay routing (December 2026): FatSecret whitelists caller IPs
   and Cloudflare egress rotates, so when FATSECRET_RELAY_URL and
   FATSECRET_RELAY_SECRET are set (Worker secrets), every FatSecret
   call leaves through the relay on the Oracle Always Free instance
   and FatSecret sees only its reserved IP. When the relay secrets
   are absent, calls go direct, exactly as before. Either way the
   call carries a 10 second timeout: a dead relay (or a hung
   FatSecret) throws, the handlers keep their fail-safe 502, and the
   app carries on with Open Food Facts and USDA. */
async function fatSecretFetch(env, url, init = {}) {
  const signal = AbortSignal.timeout(10000);
  const base = typeof env.FATSECRET_RELAY_URL === "string"
    ? env.FATSECRET_RELAY_URL.replace(/\/+$/, "") : "";
  const secret = typeof env.FATSECRET_RELAY_SECRET === "string"
    ? env.FATSECRET_RELAY_SECRET : "";
  if (!base || !secret) {
    return fetch(url, { ...init, signal });
  }
  const u = new URL(url);
  const relayUrl = base + "/relay/" + u.host + u.pathname + u.search;
  const headers = new Headers(init.headers || {});
  headers.set("X-Relay-Secret", secret);
  return fetch(relayUrl, { ...init, headers, signal });
}

async function fatSecretAccessToken(env) {
  const now = Date.now();
  if (fatSecretTokenCache && fatSecretTokenCache.expiresAt > now + 30000) {
    return fatSecretTokenCache.token;
  }
  const basic = btoa(env.FATSECRET_CLIENT_ID + ":" + env.FATSECRET_CLIENT_SECRET);
  /* v042 scanner proof (December 10, 2026): barcode is its own
     FatSecret OAuth scope beside basic and premier, and the token
     asked for premier alone, so every barcode look came back without
     a food and the handler reported a miss, FatSecret's own
     documented example barcode included. The token now asks for the
     scopes the routes use, and a refused ask falls back to the
     premier token that search already ran on, so search can never
     break on a scope the key does not hold. */
  const askToken = (scopes) => fatSecretFetch(env, FATSECRET_TOKEN_URL, {
    method: "POST",
    headers: { Authorization: "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent(scopes),
  });
  let res = await askToken("basic premier barcode");
  if (!res.ok) {
    console.error("FatSecret scoped token refused, status:", res.status);
    res = await askToken("premier");
  }
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    console.error("FatSecret token failed: " + res.status + " " + errBody.slice(0, 300));
    throw new Error("FatSecret token endpoint answered " + res.status + ": " + errBody.slice(0, 300));
  }
  const data = await res.json();
  if (!data || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("FatSecret token missing from the answer");
  }
  const ttl = typeof data.expires_in === "number" && data.expires_in > 120 ? data.expires_in : 3600;
  fatSecretTokenCache = { token: data.access_token, expiresAt: now + (ttl - 60) * 1000 };
  return data.access_token;
}

function fatSecretNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* FatSecret states vitamin D in IU; the shared food shape carries
   vitamin D in µg, the USDA convention the app tracks (1 µg = 40 IU). */
function fatSecretVitaminD(serving) {
  const iu = fatSecretNum(serving && serving.vitamin_d);
  return iu === null ? null : Math.round((iu / 40) * 10) / 10;
}

function fatSecretNormalize(food) {
  if (!food || typeof food !== "object") return null;
  const rawServings = food.servings && food.servings.serving;
  const servings = Array.isArray(rawServings) ? rawServings : (rawServings ? [rawServings] : []);
  if (!servings.length) return null;
  const pick = servings.find((s) => s && (s.is_default === true || s.is_default === "true")) || servings[0];
  const gramsOf = (s) => {
    const amt = fatSecretNum(s && s.metric_serving_amount);
    const unit = String((s && s.metric_serving_unit) || "").toLowerCase();
    return amt !== null && (unit === "g" || unit === "ml") ? amt : null;
  };
  const fromServing = (s) => {
    if (!s) return null;
    const sodiumMg = fatSecretNum(s.sodium);
    return {
      kcal: fatSecretNum(s.calories),
      protein: fatSecretNum(s.protein),
      carbs: fatSecretNum(s.carbohydrate),
      fat: fatSecretNum(s.fat),
      fiber: fatSecretNum(s.fiber),
      sugars: fatSecretNum(s.sugar),
      sodium: sodiumMg === null ? null : sodiumMg / 1000,
      calcium: fatSecretNum(s.calcium),
      iron: fatSecretNum(s.iron),
      vitaminD: fatSecretVitaminD(s),
    };
  };
  const perServing = fromServing(pick);
  let per100 = null;
  const hundred = servings.find((s) => gramsOf(s) === 100);
  if (hundred) {
    per100 = fromServing(hundred);
  } else {
    const g = gramsOf(pick);
    // v043 Nutella catch: the scaling math was right and the record
    // disagreed with itself (a serving description naming one amount,
    // a metric amount naming another). Where the description states
    // grams and the metric amount differs by over 10 percent, no
    // derived per-100 is invented; the serving stands alone and the
    // client cross-check holds the record for a label check.
    const descG = Number((String(pick.serving_description || "").match(/(\d+(?:\.\d+)?)\s*g\b/i) || [])[1]) || null;
    if (g && perServing && !(descG && Math.abs(descG - g) / g > 0.1)) {
      per100 = {};
      for (const k of Object.keys(perServing)) {
        per100[k] = perServing[k] === null ? null : Math.round((perServing[k] * 100 / g) * 100) / 100;
      }
    }
  }
  const nulls = { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugars: null, sodium: null, calcium: null, iron: null, vitaminD: null };
  const servingSize = pick.serving_description
    ? String(pick.serving_description).slice(0, 80)
    : (gramsOf(pick) ? gramsOf(pick) + " g" : "");
  return {
    name: String(food.food_name || "Food").slice(0, 160),
    brand: String(food.brand_name || "").slice(0, 120),
    servingSize,
    per100: per100 || nulls,
    perServing,
    allergens: [],
    nova: null,
    source: "FatSecret",
  };
}

async function handleFatSecretBarcode(request, env) {
  if (!env.FATSECRET_CLIENT_ID || !env.FATSECRET_CLIENT_SECRET) {
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "fatsecret", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const code = String(body.barcode || "").replace(/\D/g, "");
  if (code.length < 8 || code.length > 14) {
    return corsResponse(JSON.stringify({ error: "A barcode is required." }), request, 400);
  }
  // FatSecret wants a GTIN-13: shorter codes are zero filled on the left.
  const gtin = code.length <= 13 ? code.padStart(13, "0") : code;
  try {
    const token = await fatSecretAccessToken(env);
    const res = await fatSecretFetch(env, FATSECRET_BARCODE_URL
      + "?barcode=" + encodeURIComponent(gtin)
      + "&format=json&region=US&language=en&flag_default_serving=true", {
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) {
      console.error("FatSecret barcode upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const data = await res.json();
    const food = fatSecretNormalize(data && data.food);
    if (!food) {
      // The upstream error, where one stands, goes to the log by code
      // and message alone, so a scope or account refusal can never
      // again read as a plain database miss in silence.
      if (data && data.error) {
        console.error("FatSecret barcode upstream error:", JSON.stringify(data.error).slice(0, 300));
      }
      return corsResponse(JSON.stringify({ error: "Barcode not found in FatSecret." }), request, 404);
    }
    return corsResponse(JSON.stringify({ food }), request, 200);
  } catch (e) {
    console.error("FatSecret barcode error:", e);
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
  }
}

/* foods.search v2 marks the default serving with is_default "1";
   fatSecretNormalize (written against the barcode food shape) reads
   "true". Translate the flag, then hand the food over unchanged. */
function fatSecretSearchNormalize(food) {
  if (!food || typeof food !== "object") return null;
  const rawServings = food.servings && food.servings.serving;
  if (!rawServings) return fatSecretNormalize(food);
  const servings = (Array.isArray(rawServings) ? rawServings : [rawServings]).map((s) => {
    if (s && (s.is_default === "1" || s.is_default === 1)) return { ...s, is_default: "true" };
    return s;
  });
  return fatSecretNormalize({ ...food, servings: { serving: servings } });
}

async function handleFatSecretSearch(request, env) {
  if (!env.FATSECRET_CLIENT_ID || !env.FATSECRET_CLIENT_SECRET) {
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "fatsecret", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const query = String(body.query || "").trim().slice(0, 100);
  if (query.length < 2) {
    return corsResponse(JSON.stringify({ error: "Type at least 2 letters first." }), request, 400);
  }
  try {
    const token = await fatSecretAccessToken(env);
    const res = await fatSecretFetch(env, FATSECRET_SEARCH_URL
      + "?search_expression=" + encodeURIComponent(query)
      + "&max_results=20&page_number=0&format=json&region=US&language=en", {
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) {
      console.error("FatSecret search upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const data = await res.json();
    if (data && data.error) {
      console.error("FatSecret search upstream error:", JSON.stringify(data.error).slice(0, 300));
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const rawFoods = data && data.foods_search && data.foods_search.results && data.foods_search.results.food;
    const list = Array.isArray(rawFoods) ? rawFoods : (rawFoods ? [rawFoods] : []);
    const foods = list.map(fatSecretSearchNormalize).filter(Boolean);
    return corsResponse(JSON.stringify({ foods }), request, 200);
  } catch (e) {
    console.error("FatSecret search error:", e);
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
  }
}

/* ---------- FatSecret recipes (December 4, 2026) ----------
   The Kitchen's online recipe search. Terms constraint, stated in
   FatSecret's documentation and binding on this design: the only
   storable value from a recipe search is the recipe_id. The Worker
   therefore hands the app display-ready answers and nothing the app
   could treat as its own copy; the app stores IDs only and asks for
   the detail again, live, every time a recipe opens. */

/* Recipe search filters: the Kitchen filter row sends a recipe
   type, a calorie range, a protein percentage floor, a prep time
   range, an images-only flag, a sort order, and a page. Each value
   is checked here and forwarded under the parameter name the
   recipes.search method documents; a value that fails its check is
   dropped, never forwarded, so a crafted body cannot smuggle extra
   parameters upstream. A reversed range is swapped straight. */
const FATSECRET_RECIPE_SORTS = ["newest", "oldest", "caloriesPerServingAscending", "caloriesPerServingDescending"];
function fatSecretRecipeParams(body) {
  const params = new URLSearchParams();
  const intIn = (v, lo, hi) => {
    if (v === undefined || v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : null;
  };
  const type = String(body.recipeType || "").trim().slice(0, 40);
  if (type) params.set("recipe_type", type);
  let calFrom = intIn(body.caloriesFrom, 0, 10000);
  let calTo = intIn(body.caloriesTo, 0, 10000);
  if (calFrom !== null && calTo !== null && calFrom > calTo) { const t = calFrom; calFrom = calTo; calTo = t; }
  if (calFrom !== null) params.set("calories.from", String(calFrom));
  if (calTo !== null) params.set("calories.to", String(calTo));
  const proteinFrom = intIn(body.proteinPctFrom, 1, 100);
  if (proteinFrom !== null) params.set("protein_percentage.from", String(proteinFrom));
  const proteinTo = intIn(body.proteinPctTo, 1, 100);
  if (proteinTo !== null) params.set("protein_percentage.to", String(proteinTo));
  let prepFrom = intIn(body.prepFrom, 0, 1440);
  let prepTo = intIn(body.prepTo, 0, 1440);
  if (prepFrom !== null && prepTo !== null && prepFrom > prepTo) { const t = prepFrom; prepFrom = prepTo; prepTo = t; }
  if (prepFrom !== null) params.set("prep_time.from", String(prepFrom));
  if (prepTo !== null) params.set("prep_time.to", String(prepTo));
  if (body.mustHaveImages === true) params.set("must_have_images", "true");
  const sort = String(body.sortBy || "");
  if (FATSECRET_RECIPE_SORTS.includes(sort)) params.set("sort_by", sort);
  const page = intIn(body.page, 0, 50);
  params.set("page_number", String(page === null ? 0 : page));
  return params;
}

function fatSecretRecipeNutrition(n) {
  if (!n || typeof n !== "object") return { kcal: null, protein: null, carbs: null, fat: null };
  return {
    kcal: fatSecretNum(n.calories),
    protein: fatSecretNum(n.protein),
    carbs: fatSecretNum(n.carbohydrate),
    fat: fatSecretNum(n.fat),
  };
}

function fatSecretRecipeTypes(recipe) {
  const raw = recipe && recipe.recipe_types && recipe.recipe_types.recipe_type;
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  return list.map((t) => String(t || "").slice(0, 40)).filter(Boolean);
}

/* One search hit, trimmed to what a result card shows: the ID (the
   one value the app may keep), the name, the description, the
   photo, the types, and the per-serving calories and protein the
   search answer itself carries. */
function fatSecretRecipeSummary(recipe) {
  if (!recipe || typeof recipe !== "object") return null;
  const id = String(recipe.recipe_id || "").replace(/\D/g, "");
  if (!id) return null;
  const image = String(recipe.recipe_image || "");
  return {
    id,
    name: String(recipe.recipe_name || "Recipe").slice(0, 160),
    description: String(recipe.recipe_description || "").slice(0, 300),
    image: image.startsWith("https://") ? image.slice(0, 500) : "",
    types: fatSecretRecipeTypes(recipe),
    perServing: fatSecretRecipeNutrition(recipe.recipe_nutrition),
    source: "FatSecret",
  };
}

/* The recipes.search answer has carried its results under more
   than one root across method versions; read whichever root the
   answer actually uses. The total sits on the container, one level
   above the results in the v2 shape, so the total is read from
   every level that can carry the count. */
function fatSecretRecipeList(data) {
  const containers = [data && data.recipes_search, data && data.recipes];
  let total = 0;
  for (const c of containers) {
    const t = c ? fatSecretNum(c.total_results) : null;
    if (t !== null) { total = t; break; }
  }
  const roots = [
    data && data.recipes_search && data.recipes_search.results,
    data && data.recipes,
    data && data.recipes_search,
  ];
  for (const root of roots) {
    if (!root || typeof root !== "object") continue;
    const raw = root.recipe;
    if (raw !== undefined) {
      const ownTotal = fatSecretNum(root.total_results);
      return { list: Array.isArray(raw) ? raw : [raw], total: ownTotal === null ? total : ownTotal };
    }
  }
  return { list: [], total };
}

async function handleFatSecretRecipes(request, env) {
  if (!env.FATSECRET_CLIENT_ID || !env.FATSECRET_CLIENT_SECRET) {
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "fatsecret", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const query = String(body.query || "").trim().slice(0, 100);
  if (query.length < 2) {
    return corsResponse(JSON.stringify({ error: "Type at least 2 letters first." }), request, 400);
  }
  try {
    const token = await fatSecretAccessToken(env);
    const params = fatSecretRecipeParams(body);
    params.set("search_expression", query);
    params.set("max_results", "20");
    params.set("format", "json");
    params.set("region", "US");
    params.set("language", "en");
    const res = await fatSecretFetch(env, FATSECRET_RECIPES_SEARCH_URL + "?" + params.toString(), {
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) {
      console.error("FatSecret recipes upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const data = await res.json();
    if (data && data.error) {
      console.error("FatSecret recipes upstream error:", JSON.stringify(data.error).slice(0, 300));
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const found = fatSecretRecipeList(data);
    const recipes = found.list.map(fatSecretRecipeSummary).filter(Boolean);
    const page = Number(params.get("page_number")) || 0;
    return corsResponse(JSON.stringify({ recipes, total: found.total, page }), request, 200);
  } catch (e) {
    console.error("FatSecret recipes error:", e);
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
  }
}

/* The full recipe, normalized from recipe.get: ingredients as the
   written lines (amount, unit, and food together, the form a cook
   reads), the numbered directions in order, the servings, and the
   per-serving nutrition on the shared basis (sodium in grams, the
   convention the food shape uses). Calcium and iron stay out: the
   recipe answer states them as percentages of a daily value, not
   milligrams, and relabeling them would invent a fact. */
function fatSecretRecipeDetail(recipe) {
  if (!recipe || typeof recipe !== "object") return null;
  const id = String(recipe.recipe_id || "").replace(/\D/g, "");
  if (!id) return null;
  const rawImages = recipe.recipe_images && recipe.recipe_images.recipe_image;
  const images = (Array.isArray(rawImages) ? rawImages : (rawImages ? [rawImages] : []))
    .map((u) => String(u || "")).filter((u) => u.startsWith("https://"));
  const rawIngredients = recipe.ingredients && recipe.ingredients.ingredient;
  const ingredients = (Array.isArray(rawIngredients) ? rawIngredients : (rawIngredients ? [rawIngredients] : []))
    .map((ing) => {
      if (!ing || typeof ing !== "object") return "";
      return String(ing.ingredient_description || ing.food_name || "").slice(0, 200);
    }).filter(Boolean);
  const rawDirections = recipe.directions && recipe.directions.direction;
  const directions = (Array.isArray(rawDirections) ? rawDirections : (rawDirections ? [rawDirections] : []))
    .map((d) => (d && typeof d === "object" ? { n: fatSecretNum(d.direction_number) || 0, text: String(d.direction_description || "").slice(0, 1000) } : null))
    .filter((d) => d && d.text)
    .sort((a, b) => a.n - b.n)
    .map((d) => d.text);
  const rawServings = recipe.serving_sizes && recipe.serving_sizes.serving;
  const servingsList = Array.isArray(rawServings) ? rawServings : (rawServings ? [rawServings] : []);
  const pick = servingsList.find((s) => s && /1 serving/i.test(String(s.serving_size_description || ""))) || servingsList[0] || null;
  let perServing = { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugars: null, sodium: null };
  if (pick) {
    const base = fatSecretRecipeNutrition(pick);
    const sodiumMg = fatSecretNum(pick.sodium);
    perServing = {
      ...base,
      fiber: fatSecretNum(pick.fiber),
      sugars: fatSecretNum(pick.sugar),
      sodium: sodiumMg === null ? null : sodiumMg / 1000,
    };
  }
  const url = String(recipe.recipe_url || "");
  return {
    id,
    name: String(recipe.recipe_name || "Recipe").slice(0, 160),
    description: String(recipe.recipe_description || "").slice(0, 500),
    image: images.length ? images[0].slice(0, 500) : "",
    types: fatSecretRecipeTypes(recipe),
    servings: fatSecretNum(recipe.number_of_servings),
    gramsPerPortion: fatSecretNum(recipe.grams_per_portion),
    prepMinutes: fatSecretNum(recipe.preparation_time_min),
    cookMinutes: fatSecretNum(recipe.cooking_time_min),
    ingredients,
    directions,
    perServing,
    url: url.startsWith("https://") ? url.slice(0, 500) : "",
    source: "FatSecret",
  };
}

async function handleFatSecretRecipe(request, env) {
  if (!env.FATSECRET_CLIENT_ID || !env.FATSECRET_CLIENT_SECRET) {
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is not connected yet." }), request, 503);
  }
  if (!(await checkPublicRateLimit(request, env, "fatsecret", 60))) {
    return corsResponse(JSON.stringify({ error: "Too many lookups. Try again later." }), request, 429);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const id = String(body.id || "").replace(/\D/g, "");
  if (!id || id.length > 12) {
    return corsResponse(JSON.stringify({ error: "A recipe ID is required." }), request, 400);
  }
  try {
    const token = await fatSecretAccessToken(env);
    const res = await fatSecretFetch(env, FATSECRET_RECIPE_URL
      + "?recipe_id=" + encodeURIComponent(id) + "&format=json", {
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) {
      console.error("FatSecret recipe upstream status:", res.status);
      return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
    }
    const data = await res.json();
    if (data && data.error) {
      console.error("FatSecret recipe upstream error:", JSON.stringify(data.error).slice(0, 300));
      return corsResponse(JSON.stringify({ error: "That recipe is no longer available." }), request, 404);
    }
    const recipe = fatSecretRecipeDetail(data && data.recipe);
    if (!recipe) {
      return corsResponse(JSON.stringify({ error: "That recipe is no longer available." }), request, 404);
    }
    return corsResponse(JSON.stringify({ recipe }), request, 200);
  } catch (e) {
    console.error("FatSecret recipe error:", e);
    return corsResponse(JSON.stringify({ error: "FatSecret lookup is unavailable right now." }), request, 502);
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

/* ---------- Companion reply reports (v044, prepared December 11, 2026;
   deploy rides Jessica's watched sitting, never this build) ----------
   A report carries the reported reply, one allowlisted reason, an
   optional note, the person's local date, and the app version. The
   handler accepts no other fields, so a health summary cannot ride
   even from a changed client. Abuse controls: allowed origin only,
   hard size caps, 10 reports a day per fingerprint (the auth token
   hashed where one stands, else the connecting address), and a
   global daily ceiling. Reports land in the USERS KV under report:
   keys, with a 30 day expiry (REPORT_RETENTION_TTL; the
   retention figure was set at 30 days on December 13, 2026 under
   Jessica's level 3 fix direction: reports are abuse-review
   records, 30 days covers a full monthly review cycle, and the
   shorter store bounds the personal text a report carries). The
   reading path Jessica chooses (Cloudflare KV list, or an email
   binding added in the dashboard) stands as a human decision in
   the build record. */
async function handleCompanionReport(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return corsResponse(JSON.stringify({ error: "Forbidden" }), request, 403);
  }
  let body;
  try { body = await request.json(); } catch {
    return corsResponse(JSON.stringify({ error: "Invalid JSON" }), request, 400);
  }
  const reasons = ["Wrong information", "Unhelpful", "Offensive or unsafe"];
  const reason = reasons.includes(body && body.reason) ? body.reason : null;
  const reply = String((body && body.reply) || "").slice(0, 4000);
  const note = String((body && body.note) || "").slice(0, 1000);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String((body && body.date) || "")) ? body.date : null;
  const appVersion = String((body && body.appVersion) || "").slice(0, 32);
  if (!reason || !reply.trim()) {
    return corsResponse(JSON.stringify({ error: "A reason and the reported reply are required" }), request, 400);
  }
  const token = request.headers.get("X-Auth-Token") || "";
  let fingerprint = request.headers.get("CF-Connecting-IP") || "unknown";
  if (token) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    fingerprint = "user:" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  }
  const today = new Date().toISOString().slice(0, 10);
  try {
    const mineKey = "reportlimit:" + fingerprint + ":" + today;
    const allKey = "reportlimit:all:" + today;
    const mineR = await atomicIncrement(env, mineKey, 86400, 10);
    const allR = await atomicIncrement(env, allKey, 86400, 500);
    if (mineR.limited || allR.limited) {
      return corsResponse(JSON.stringify({ error: "Report limit reached for today" }), request, 429);
    }
  } catch (e) {
    // v049 security fix (December 13, 2026, audit finding F4): the
    // Report rate limits fail CLOSED. A store error denies the
    // report instead of letting the request through uncounted, the
    // posture checkPublicRateLimit already takes. The two counters
    // increment one at a time through the atomic helper; when the
    // second counter is at its limit, the first counter has taken
    // one count, a bounded cost named here rather than hidden.
    console.error("Report rate limit KV error:", e);
    return corsResponse(JSON.stringify({ error: "Report limit check unavailable. Try again later." }), request, 429);
  }
  const id = new Date().toISOString() + ":" + crypto.randomUUID();
  try {
    await env.USERS.put("report:" + id, JSON.stringify({
      reason, reply, note, date, appVersion, receivedAt: new Date().toISOString(),
    }), { expirationTtl: REPORT_RETENTION_TTL });
  } catch (e) {
    console.error("Report store error:", e);
    return corsResponse(JSON.stringify({ error: "Storage unavailable" }), request, 500);
  }
  return corsResponse(JSON.stringify({ ok: true }), request, 200);
}
