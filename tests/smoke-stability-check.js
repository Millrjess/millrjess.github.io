/* v153/v154 stability smoke test — standalone, not part of the
   baseline suites. Run:
     node smoke-stability-check.js [dir] [lsKey] [snapKey] [full]
   Defaults: the app copy, full mode. Demo/sandbox take their own dir
   and keys; "full" adds the Companion stall test (about 60 s, the
   chat timeout) and the delete-flow test.
   Covers: fresh-install load with empty storage, offline load from
   the service worker cache, shot / water / weight flows, food search
   with every external call failing, a side effect plus a custom side
   effect, the Companion against a stalled network (must end in the
   plain failure message, never an endless spinner), the delete flow
   (data AND in-app backups gone, nothing restorable), the 44px
   stepper size, and recomputed contrast for the v154 fixes. */
"use strict";
const { chromium } = require("playwright-core");
const http = require("http");
const fs = require("fs");
const path = require("path");

// v033: native selects are hidden behind the app's own dropdown
// control, so Playwright's selectOption (which needs a visible
// select) drives the dropdown instead: open the button, click the
// row for the option whose value or label matches.
async function ddSelect(page, sel, value) {
  const ok = await page.evaluate(([s, v]) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const wrap = el.closest('.dd-wrap');
    const btn = wrap && wrap.querySelector('.dd-btn');
    if (btn) btn.click();
    const list = wrap && wrap.querySelector('.dd-list');
    if (!list) return false;
    const idx = [...el.options].findIndex((o) => o.value === v || o.textContent === v);
    const row = [...list.querySelectorAll('.dd-option')][idx];
    if (row) { row.click(); return true; }
    return false;
  }, [sel, value]);
  await page.waitForTimeout(200);
  return ok;
}


const APP_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", "tracker-app");
const LS = process.argv[3] || "newChapterTracker.v1";
const SNAP = process.argv[4] || "nct-snapshots";
const FULL = (process.argv[5] || "full") === "full";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".vtt": "text/vtt", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

let results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  (" + detail + ")" : ""));
}
function lum(hex) {
  const c = [0, 2, 4].map((i) => parseInt(hex.substr(i, 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split("?")[0]);
      let fp = path.join(APP_DIR, urlPath === "/" ? "index.html" : urlPath);
      if (!fp.startsWith(APP_DIR)) { res.writeHead(403); res.end(); return; }
      fs.readFile(fp, (err, data) => {
        if (err) { res.writeHead(404); res.end("not found"); return; }
        res.writeHead(200, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}
function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

async function main() {
  const { server, port } = await serve();
  const url = `http://127.0.0.1:${port}/index.html`;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });

  // ---------- Fresh install: empty storage ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      try {
        localStorage.setItem("nct-setup-done", "1");
        localStorage.setItem("demo-nct-setup-done", "1");
        localStorage.setItem("nct-sandbox-setup-done", "1");
      } catch {}
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    const heading = await page.evaluate(() => document.getElementById("today-heading").textContent);
    check("fresh install: Today renders on empty storage", heading.length > 0, heading + "; pageerrors=" + errors.length);

    // Stepper size (v154 A2): every +/− stepper renders 44x44
    const box = await page.evaluate(() => {
      const b = document.querySelector(".stepper-btn");
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    check("stepper button renders 44x44", !!box && box.w >= 44 && box.h >= 44, JSON.stringify(box));

    // Water flow
    await page.click("#water-plus-btn");
    await page.waitForTimeout(200);
    const water = await page.evaluate(() => document.getElementById("water-today").textContent);
    check("water: + stepper logs water", Number(water) > 0, "water=" + water);

    // Side effect + custom side effect
    await page.evaluate(() => {
      const m = document.querySelector('[data-custom-manager="symptoms"]');
      const d = m && m.closest("details");
      if (d) d.open = true;
    });
    await page.fill('[data-custom-manager="symptoms"] .custom-list-input', "Smoke symptom");
    await page.click('[data-custom-manager="symptoms"] button:has-text("Add your own")');
    await page.waitForTimeout(250);
    await page.click('#feel-grid [data-feel="Smoke symptom"]');
    await page.waitForTimeout(250);
    const seOk = await page.evaluate((LS) => {
      const s = JSON.parse(localStorage.getItem(LS));
      return s.sideEffects.some((e) => e.symptom === "Smoke symptom" && e.severity === "Mild");
    }, LS);
    check("side effect: custom entry added and logged", seOk);

    // Shot flow
    await page.click('.tab-btn[data-tab="shots"]');
    await page.waitForTimeout(200);
    await page.click("#show-injection-form");
    await page.waitForTimeout(200);
    // v035: the date fields open the internal calendar sheet;
    // the form already holds today, so open and commit with Done.
    await page.click('[data-date-pick="inj-date"]');
    await page.waitForTimeout(300);
    await page.click("#date-pick-done");
    await page.waitForTimeout(200);
    await page.fill("#inj-med", "Zepbound");
    await page.fill("#inj-dose", "5");
    await ddSelect(page, "#inj-site", "Left Abdomen");
    await page.click('#injection-form button[type="submit"]');
    await page.waitForTimeout(300);
    const shotOk = await page.evaluate(() => document.getElementById("injection-list").innerText.includes("Zepbound"));
    check("shot: injection saves and lists", shotOk);

    // Weight flow
    await page.click('.tab-btn[data-tab="weight"]');
    await page.waitForTimeout(200);
    await page.click("#show-weight-form");
    await page.waitForTimeout(200);
    await page.click('[data-date-pick="weight-date"]');
    await page.waitForTimeout(300);
    await page.click("#date-pick-done");
    await page.waitForTimeout(200);
    await page.fill("#weight-value", "180");
    await page.click('#weight-form button[type="submit"]');
    await page.waitForTimeout(300);
    const wOk = await page.evaluate(() => document.getElementById("weight-hero-value").textContent.includes("180"));
    check("weight: weigh-in saves and shows", wOk);
    await ctx.close();
  }

  // ---------- Food search + Companion with failing network ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", async (d) => { await d.accept(); });
    await page.addInitScript((LS) => {
      try {
        localStorage.setItem("nct-setup-done", "1");
        localStorage.setItem("demo-nct-setup-done", "1");
        localStorage.setItem("nct-sandbox-setup-done", "1");
        localStorage.setItem(LS.replace("v1", "authToken.v1"), "nc_smoketoken1234567890");
      } catch {}
    }, LS);
    // Every external call fails fast (connection refused style abort).
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith("http://127.0.0.1")) return route.continue();
      return route.abort("connectionrefused");
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await page.click("#macro-log-food");
    await page.waitForTimeout(250);
    await page.fill("#macro-food-name", "apple");
    await page.click("#macro-food-search-btn");
    let status = "";
    for (let i = 0; i < 40; i++) {
      status = await page.evaluate(() => document.getElementById("macro-food-search-status").textContent || "");
      if (status && !/searching/i.test(status)) break;
      await page.waitForTimeout(500);
    }
    check("food search with network down: ends in a clear message", status.length > 0 && !/searching/i.test(status), status.slice(0, 90));
    await ctx.close();
  }

  // ---------- Companion against a STALLED network (full mode) ----------
  if (FULL) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", async (d) => { await d.accept(); });
    const tokenKey = LS.replace("v1", "authToken.v1");
    await page.addInitScript(([LS, tokenKey]) => {
      try {
        localStorage.setItem("nct-setup-done", "1");
        localStorage.setItem(tokenKey, "nc_smoketoken1234567890");
        const s = JSON.parse(localStorage.getItem(LS) || "{}");
        s.settings = Object.assign({}, s.settings || {});
        localStorage.setItem(LS, JSON.stringify(s));
      } catch {}
    }, [LS, tokenKey]);
    // The chat endpoint hangs forever; everything else local continues.
    await page.route("**/api/chat", () => { /* never answered: a stall */ });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await page.click('.tab-btn[data-tab="chat"]');
    await page.waitForTimeout(300);
    await page.fill("#chat-input", "Hello, are you there?");
    await page.click("#chat-send");
    let msgs = "";
    let enabled = false;
    for (let i = 0; i < 90; i++) {
      await page.waitForTimeout(1000);
      msgs = await page.evaluate(() => document.getElementById("chat-messages").innerText);
      enabled = await page.evaluate(() => !document.getElementById("chat-send").disabled);
      if (/could not reach/i.test(msgs) && enabled) break;
    }
    check("Companion on a stalled network: failure message, send re-enabled, no endless spinner",
      /could not reach/i.test(msgs) && enabled, "waited ~" + "90s max");
    await ctx.close();
  }

  // ---------- Delete flow: data AND backups gone (full mode) ----------
  if (FULL) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", async (d) => { await d.accept(); });
    await page.addInitScript(() => {
      try {
        localStorage.setItem("nct-setup-done", "1");
      } catch {}
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    // One real entry first, so the store is persisted before seeding.
    await page.click("#water-plus-btn");
    await page.waitForTimeout(250);
    // Seed entries plus an in-app backup snapshot, as a real user has.
    await page.evaluate(([LS, SNAP]) => {
      const s = JSON.parse(localStorage.getItem(LS));
      s.water.push({ id: "w1", date: "2026-12-03", oz: 16 });
      localStorage.setItem(LS, JSON.stringify(s));
      localStorage.setItem(SNAP, JSON.stringify([{ at: new Date().toISOString(), data: JSON.stringify(s), label: "Daily" }]));
    }, [LS, SNAP]);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await page.click('.tab-btn[data-tab="more"]');
    await page.waitForTimeout(200);
    await page.click('.more-item[data-more-goto="settings"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.querySelectorAll("#tab-settings details").forEach((d) => { d.open = true; });
      document.getElementById("clear-all-data").scrollIntoView();
    });
    await page.click("#clear-all-data");
    await page.waitForTimeout(800); // handler reloads the page
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    const after = await page.evaluate(([LS, SNAP]) => {
      const raw = localStorage.getItem(LS);
      const s = raw ? JSON.parse(raw) : null;
      const entries = s ? ["water", "protein", "exercise", "injections", "weight", "journal", "sideEffects"].reduce((n, k) => n + (Array.isArray(s[k]) ? s[k].length : 0), 0) : 0;
      return { entries, snap: localStorage.getItem(SNAP) };
    }, [LS, SNAP]);
    check("delete flow: entries gone and snapshot store removed (nothing restorable)",
      after.entries === 0 && after.snap === null, JSON.stringify(after));
    await ctx.close();
  }

  // ---------- Offline load from the service worker cache ----------
  // Only where the copy ships a service worker (the demo has none, by
  // design). serviceWorker.ready is raced with a timeout: with no
  // registration the promise can stay pending forever in headless
  // Chrome, which hung this block on the demo copy.
  if (!fs.existsSync(path.join(APP_DIR, "sw.js"))) {
    check("offline load: skipped, this copy ships no service worker", true, APP_DIR);
  } else {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      try {
        localStorage.setItem("nct-setup-done", "1");
        localStorage.setItem("demo-nct-setup-done", "1");
        localStorage.setItem("nct-sandbox-setup-done", "1");
      } catch {}
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      }
    });
    await page.waitForTimeout(1000);
    await ctx.setOffline(true);
    await page.reload({ waitUntil: "load" });
    const ok = await page.evaluate(() => {
      const g = document.getElementById("feel-grid");
      return !!g && g.querySelectorAll("[data-feel]").length >= 8;
    }).catch(() => false);
    check("offline load: app shell and Today render from cache", ok);
    await ctx.close();
  }

  // ---------- Contrast recomputed from the shipped CSS ----------
  {
    const css = fs.readFileSync(path.join(APP_DIR, "styles.css"), "utf8");
    const has = (re) => re.test(css);
    check("CSS: --input-border token present (#51604A)", has(/--input-border:\s*#51604A/i));
    check("contrast: input border #51604A on white >= 3:1", ratio("51604A", "FFFFFF") >= 3, ratio("51604A", "FFFFFF").toFixed(2) + ":1");
    check("contrast: input border #51604A on cream >= 3:1", ratio("51604A", "FDFBF7") >= 3, ratio("51604A", "FDFBF7").toFixed(2) + ":1");
    check("CSS: feel-level-0 uses sage-dark", has(/\.feel-level-0\s*\{\s*background:\s*var\(--sage-soft\);\s*color:\s*var\(--sage-dark\)/));
    check("contrast: level-0 pill #44503E on #DEE1DC >= 4.5:1", ratio("44503E", "DEE1DC") >= 4.5, ratio("44503E", "DEE1DC").toFixed(2) + ":1");
    check("CSS: dark tint #A4AEA0 in use, #9DB894 gone", css.includes("#A4AEA0") && !css.includes("#9DB894"));
    check("contrast: dark tint #A4AEA0 on #2B332A >= 4.5:1", ratio("A4AEA0", "2B332A") >= 4.5, ratio("A4AEA0", "2B332A").toFixed(2) + ":1");
    check("CSS: in-text links underlined", has(/a, a:visited\s*\{\s*color:\s*var\(--sage-dark\);\s*text-decoration:\s*underline;/));
    check("CSS: tab label 0.78rem", has(/\.tab-label\s*\{\s*font-weight:\s*600;\s*white-space:\s*nowrap;\s*font-size:\s*var\(--fs-0_78rem\);/));
    check("CSS: no #movement-card selector left", !css.includes("#movement-card") && css.includes("#fitness-card .stepper-btn"));
    check("CSS: no #8B2E2E anywhere", !css.includes("#8B2E2E"));
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} smoke checks passed (${APP_DIR})`);
  await browser.close();
  server.close();
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
