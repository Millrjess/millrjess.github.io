/* v152: "Add your own" custom list entries — standalone verification.
   Not part of the baseline suites (their totals are unchanged); run
   directly:
     node custom-lists-check.js [dir] [lsKey]
   Defaults: the live app copy and its localStorage key. The demo and
   sandbox copies take their own dir and key.
   Flow for a custom side effect: add, see it in the check-in grid,
   select it (tap logs it), reload, confirm it and the entry persist,
   confirm it is offered in the Effects form list, rename it, remove
   it. Then one pass each for a custom site, mood, meal, food, and
   medication. */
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
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".vtt": "text/vtt", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

let results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  (" + detail + ")" : ""));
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
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}

async function main() {
  const { server, port } = await serve();
  const url = `http://127.0.0.1:${port}/index.html`;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("dialog", async (d) => { await d.accept(); });
  page.on("pageerror", (e) => console.log("PAGEERROR: " + e.message));
  await page.addInitScript(() => {
    try {
      localStorage.setItem("nct-setup-done", "1");
      localStorage.setItem("demo-nct-setup-done", "1");
      localStorage.setItem("nct-sandbox-setup-done", "1");
    } catch {}
  });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForSelector("#feel-grid [data-feel]");

  const store = () => page.evaluate((LS) => {
    try { return JSON.parse(localStorage.getItem(LS)); } catch { return null; }
  }, LS);
  const mgr = (kind) => `[data-custom-manager="${kind}"]`;
  const addOwn = async (kind, name) => {
    await page.evaluate((sel) => {
      const m = document.querySelector(sel);
      const d = m && m.closest("details");
      if (d) d.open = true;
    }, mgr(kind));
    await page.fill(`${mgr(kind)} .custom-list-input`, name);
    await page.click(`${mgr(kind)} button:has-text("Add your own")`);
    await page.waitForTimeout(250);
  };

  try {
    // --- Side effects: the preset grid starts at eight ---
    const presetCount = await page.evaluate(() => document.querySelectorAll("#feel-grid [data-feel]").length);
    check("preset symptom grid starts at 8", presetCount === 8, "count=" + presetCount);

    // --- Add your own side effect ---
    await addOwn("symptoms", "Brain fog");
    let s = await store();
    const inStore = !!(s && s.settings.customLists && s.settings.customLists.symptoms.some((e) => e.name === "Brain fog"));
    check("custom side effect saved to on-device store", inStore, JSON.stringify(s && s.settings.customLists && s.settings.customLists.symptoms));
    const inGrid = await page.evaluate(() => !!document.querySelector('#feel-grid [data-feel="Brain fog"]'));
    check("custom side effect shows in the check-in grid", inGrid);

    // --- Select it: a tap logs it for today ---
    await page.click('#feel-grid [data-feel="Brain fog"]');
    await page.waitForTimeout(250);
    s = await store();
    const logged = (s.sideEffects || []).find((e) => e.symptom === "Brain fog" && e.date === todayStr());
    check("custom side effect selectable: tap logs it (Mild, today)", !!logged && logged.severity === "Mild", JSON.stringify(logged));

    // --- Reload: the custom entry and the logged entry persist ---
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]");
    s = await store();
    const stillThere = !!(s && s.settings.customLists.symptoms.some((e) => e.name === "Brain fog")
      && (s.sideEffects || []).some((e) => e.symptom === "Brain fog"));
    const gridAfterReload = await page.evaluate(() => !!document.querySelector('#feel-grid [data-feel="Brain fog"]'));
    check("custom side effect survives reload (list + entry + grid)", stillThere && gridAfterReload);

    // --- Offered in the Effects form symptom list ---
    await page.click('.tab-btn[data-tab="more"]');
    await page.waitForTimeout(200);
    await page.click('.more-item[data-more-goto="side-effects"]');
    await page.waitForTimeout(200);
    await page.click("#show-sideeffect-form");
    await page.waitForTimeout(200);
    // v033: suggestions are the app's own combo list, not a datalist.
    await page.focus("#se-symptom");
    await page.waitForTimeout(250);
    const inDatalist = await page.evaluate(() => { const inp = document.getElementById("se-symptom"); const list = inp && inp.closest("label") ? inp.closest("label").querySelector(".combo-list") : null; return !!list && Array.from(list.querySelectorAll(".combo-option")).some((o) => o.textContent === "Brain fog"); });
    check("custom side effect offered in the Effects form list", inDatalist);
    await page.evaluate(() => document.getElementById("se-symptom").blur());
    await page.fill("#se-symptom", "Brain fog");
    await ddSelect(page, "#se-severity", "Moderate");
    await page.click('#sideeffect-form button[type="submit"]');
    await page.waitForTimeout(250);
    s = await store();
    const formLogged = (s.sideEffects || []).some((e) => e.symptom === "Brain fog" && e.severity === "Moderate");
    check("custom side effect loggable from the Effects form", formLogged);

    // --- Rename it ---
    await page.click('.tab-btn[data-tab="today"]');
    await page.waitForTimeout(250);
    await page.evaluate((sel) => {
      const m = document.querySelector(sel);
      const d = m && m.closest("details");
      if (d) d.open = true;
    }, mgr("symptoms"));
    await page.click(`${mgr("symptoms")} .custom-list-row button:has-text("Edit")`);
    await page.waitForTimeout(200);
    await page.fill(`${mgr("symptoms")} .custom-list-row .custom-list-input`, "Brain fog (evening)");
    await page.click(`${mgr("symptoms")} .custom-list-row button:has-text("Save")`);
    await page.waitForTimeout(250);
    s = await store();
    const renamed = !!(s && s.settings.customLists.symptoms.some((e) => e.name === "Brain fog (evening)"));
    const gridRenamed = await page.evaluate(() => !!document.querySelector('#feel-grid [data-feel="Brain fog (evening)"]'));
    check("custom side effect editable (rename shows in grid)", renamed && gridRenamed);

    // --- Remove it ---
    await page.click(`${mgr("symptoms")} .custom-list-row button:has-text("Remove")`);
    await page.waitForTimeout(250);
    s = await store();
    const removed = !!(s && s.settings.customLists.symptoms.length === 0);
    const gridCount = await page.evaluate(() => document.querySelectorAll("#feel-grid [data-feel]").length);
    check("custom side effect removable (grid back to presets)", removed && gridCount === 8, "grid=" + gridCount);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]");
    s = await store();
    check("removal persists after reload", !!(s && s.settings.customLists.symptoms.length === 0));

    // --- Injection sites ---
    await page.click('.tab-btn[data-tab="shots"]');
    await page.waitForTimeout(200);
    await page.click("#show-injection-form");
    await page.waitForTimeout(200);
    await addOwn("sites", "Left Hip");
    const siteOk = await page.evaluate(() => {
      const sel = document.getElementById("inj-site");
      const has = Array.from(sel.options).some((o) => o.value === "Left Hip");
      if (has) sel.value = "Left Hip";
      return has && sel.value === "Left Hip";
    });
    check("custom injection site added and selectable", siteOk);

    // --- Moods ---
    await page.click('.tab-btn[data-tab="more"]');
    await page.waitForTimeout(200);
    await page.click('.more-item[data-more-goto="journal"]');
    await page.waitForTimeout(200);
    await addOwn("moods", "Wired");
    const moodOk = await page.evaluate(() => {
      const a = Array.from(document.getElementById("mood-select").options).some((o) => o.value === "Wired");
      const b = Array.from(document.getElementById("journal-mood").options).some((o) => o.value === "Wired");
      return a && b;
    });
    check("custom mood added to both mood pickers", moodOk);

    // --- Meals + foods (Today, Log food form) ---
    await page.click('.tab-btn[data-tab="today"]');
    await page.waitForTimeout(250);
    await page.click("#macro-log-food");
    await page.waitForTimeout(250);
    await addOwn("meals", "Brunch");
    const mealOk = await page.evaluate(() => Array.from(document.getElementById("macro-food-meal").options).some((o) => o.value === "Brunch"));
    check("custom meal added to the meal picker", mealOk);

    await page.click("#macro-food-library-btn");
    await page.waitForTimeout(250);
    await page.fill(`${mgr("foods")} .custom-list-input`, "My smoothie");
    const macroInputs = page.locator(`${mgr("foods")} .custom-food-macro input`);
    await macroInputs.nth(0).fill("20");
    await macroInputs.nth(1).fill("30");
    await macroInputs.nth(2).fill("5");
    await macroInputs.nth(3).fill("245");
    await page.click(`${mgr("foods")} button:has-text("Add your own")`);
    await page.waitForTimeout(250);
    s = await store();
    const foodSaved = !!(s && s.settings.customLists.foods.some((f) => f.name === "My smoothie" && f.protein === 20 && f.calories === 245));
    check("custom food saved with its macros", foodSaved, JSON.stringify(s && s.settings.customLists.foods));
    const foodRow = page.locator("#macro-food-library button", { hasText: "My smoothie" }).first();
    await foodRow.click();
    await page.waitForTimeout(200);
    const filled = await page.evaluate(() => document.getElementById("macro-food-name").value);
    check("custom food selectable: tap fills the Log food form", filled === "My smoothie", "name=" + filled);

    // --- Medications (Settings) ---
    await page.click('.tab-btn[data-tab="more"]');
    await page.waitForTimeout(200);
    await page.click('.more-item[data-more-goto="settings"]');
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      document.querySelectorAll("#tab-settings details").forEach((d) => { d.open = true; });
    });
    await page.waitForTimeout(150);
    await addOwn("medications", "MyMed");
    const medOk = await page.evaluate(() => { const i = document.getElementById("set-med"); if (!i) return false; i.value = ""; i.focus(); i.dispatchEvent(new Event("input", { bubbles: true })); const list = i.parentElement.querySelector(".combo-list"); return !!list && [...list.querySelectorAll(".combo-option")].some((o) => o.textContent === "MyMed"); });
    s = await store();
    const medSaved = !!(s && s.settings.customLists.medications.some((e) => e.name === "MyMed"));
    check("custom medication added to the medication list", medOk && medSaved);

    // --- Duplicate guard ---
    await addOwn("medications", "Zepbound");
    const dupMsg = await page.evaluate(() => (document.getElementById("custom-msg-medications") || {}).textContent || "");
    check("preset name cannot be re-added", dupMsg.indexOf("already on the list") !== -1, dupMsg);
  } catch (e) {
    check("flow completed without error", false, e.message);
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed (${APP_DIR})`);
  await browser.close();
  server.close();
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
