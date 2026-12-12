/* v005 backup safety test. Standalone, not part of the baseline
   suites. Run:
     node backup-safety-check.js [dir] [profile]
   Defaults: the app copy, profile "app". Profiles carry each copy's
   storage keys: app, demo, sandbox (the sandbox source tree takes
   profile "sandbox" too).
   Covers the v005 backup package: the last-backup stamp in settings
   and its line in Backup & restore, the quiet 30-day reminder and
   its snooze, the share-sheet export with the download fallback and
   the cancelled-share path, the rolling in-app snapshots (first save
   of a new day, the set rolling at the copy's retention limit: 3 in
   the app and the sandbox, 14 in the demo by its own design),
   recovery from the newest
   snapshot when the main store cannot be read, the delete flow
   wiping snapshots and every backup marker, and the persistent
   storage request (present and absent navigator.storage). */
"use strict";
const { chromium } = require("playwright-core");
const http = require("http");
const fs = require("fs");
const path = require("path");

const APP_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", "tracker-app");
const PROFILE_NAME = process.argv[3] || "app";
const PROFILES = {
  app: { ls: "newChapterTracker.v1", snap: "nct-snapshots", last: "nct-last-backup", snooze: "nct-backup-snooze", remSnooze: "nct-backup-reminder-snooze", setup: "nct-setup-done", seedMark: null, snapKeep: 3 },
  demo: { ls: "newChapterTracker.demo.v1", snap: "demo-nct-snapshots", last: "demo-nct-last-backup", snooze: "demo-nct-backup-snooze", remSnooze: "demo-nct-backup-reminder-snooze", setup: "demo-nct-setup-done", seedMark: "newChapterTracker.demo.seeded.v1", snapKeep: 14 },
  sandbox: { ls: "newChapterTracker.sandbox.v1", snap: "nct-sandbox-snapshots", last: "nct-sandbox-last-backup", snooze: "nct-sandbox-backup-snooze", remSnooze: "nct-sandbox-backup-reminder-snooze", setup: "nct-sandbox-setup-done", seedMark: null, snapKeep: 3 }
};
const P = PROFILES[PROFILE_NAME];
if (!P) { console.error("unknown profile: " + PROFILE_NAME); process.exit(2); }
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".vtt": "text/vtt", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

let results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  (" + detail + ")" : ""));
}
function dayStr(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + (offsetDays || 0));
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function localDayOf(iso) {
  const d = new Date(iso);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function isoDaysAgo(n) { return new Date(Date.now() - n * 86400000).toISOString(); }
function noonIsoDaysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
}
function dateLabel(iso) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
/* A minimal store validateStore accepts: settings ride over the
   defaults, entries carry ids and real dates. */
function makeStore(opts) {
  opts = opts || {};
  const s = {
    settings: {},
    water: [], protein: [], exercise: [], strength: [], injections: [],
    weight: [], measurements: [], photos: [], journal: [], sideEffects: [],
    moods: {}, movementDone: {}, steps: {}, recipes: [],
    hiddenKitchen: [], favoriteKitchen: [], foodLibrary: {}, foodArchive: {}, mealPlan: null
  };
  (opts.weightDays || []).forEach((off, i) => {
    s.weight.push({ id: "w" + i + "x" + Math.abs(off), date: dayStr(off), value: 180 + i });
  });
  if (opts.lastBackupAt !== undefined) s.settings.lastBackupAt = opts.lastBackupAt;
  return s;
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

async function main() {
  const { server, port } = await serve();
  const url = `http://127.0.0.1:${port}/index.html`;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });

  async function newSeededPage(seed, extraInit) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", async (d) => { await d.accept(); });
    await page.addInitScript(([P, seed]) => {
      try {
        localStorage.setItem(P.setup, "1");
        if (P.seedMark) localStorage.setItem(P.seedMark, "1");
        if (seed) for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      } catch {}
    }, [P, seed]);
    if (extraInit) await page.addInitScript(extraInit);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    return { ctx, page, errors };
  }
  async function openSettings(page) {
    await page.click('.tab-btn[data-tab="more"]');
    await page.waitForTimeout(200);
    await page.click('.more-item[data-more-goto="settings"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.querySelectorAll("#tab-settings details").forEach((d) => { d.open = true; });
      const el = document.getElementById("backup-stamp-line");
      if (el) el.scrollIntoView();
    });
    await page.waitForTimeout(150);
  }
  const vis = (page, id) => page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return false;
    return !el.classList.contains("hidden") && el.getClientRects().length > 0;
  }, id);
  const text = (page, id) => page.evaluate((id) => {
    const el = document.getElementById(id);
    return el ? el.textContent : "";
  }, id);

  // ---------- Stamp line and reminder: no backup yet ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2] })) };
    const { ctx, page } = await newSeededPage(seed);
    await openSettings(page);
    const line = await text(page, "backup-stamp-line");
    check("stamp line: no backup file yet, in plain words", line.indexOf("No backup file yet") === 0 && line.indexOf("survives the phone") !== -1, line.slice(0, 80));
    const remVis = await vis(page, "backup-reminder");
    const remText = await text(page, "backup-reminder-text");
    check("reminder: shows when no backup file and 3+ logged days", remVis && remText.indexOf("have not made a backup file yet") !== -1, remText.slice(0, 80));
    await ctx.close();
  }

  // ---------- Reminder stays hidden with little data ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0] })) };
    const { ctx, page } = await newSeededPage(seed);
    await openSettings(page);
    const remVis = await vis(page, "backup-reminder");
    check("reminder: hidden when fewer than 3 logged days and no backup", remVis === false);
    await ctx.close();
  }

  // ---------- Stale stamp: date shown, reminder shows, snooze holds ----------
  {
    const stale = isoDaysAgo(40);
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2], lastBackupAt: stale })) };
    const { ctx, page } = await newSeededPage(seed);
    await openSettings(page);
    const line = await text(page, "backup-stamp-line");
    check("stamp line: a stale stamp shows its date", line.indexOf("Last backup file:") === 0 && line.indexOf(dateLabel(stale)) !== -1, line.slice(0, 80));
    const remVis = await vis(page, "backup-reminder");
    const remText = await text(page, "backup-reminder-text");
    check("reminder: shows when the last backup is over 30 days old", remVis && remText.indexOf("Your last backup file is from") === 0, remText.slice(0, 80));
    await page.click("#backup-reminder-later");
    await page.waitForTimeout(200);
    const snoozeVal = await page.evaluate((k) => localStorage.getItem(k), P.remSnooze);
    const hiddenNow = await vis(page, "backup-reminder");
    check("reminder: dismiss snoozes 30 days and hides the reminder", snoozeVal === dayStr(30) && hiddenNow === false, "snooze=" + snoozeVal);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await openSettings(page);
    const hiddenAfter = await vis(page, "backup-reminder");
    check("reminder: the snooze survives a reload", hiddenAfter === false);
    await ctx.close();
  }

  // ---------- Fresh stamp: reminder hidden ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2], lastBackupAt: new Date().toISOString() })) };
    const { ctx, page } = await newSeededPage(seed);
    await openSettings(page);
    const line = await text(page, "backup-stamp-line");
    const remVis = await vis(page, "backup-reminder");
    check("stamp line: a fresh stamp shows today's date and hides the reminder",
      line.indexOf("Last backup file:") === 0 && line.indexOf(dateLabel(new Date().toISOString())) !== -1 && remVis === false, line.slice(0, 80));
    await ctx.close();
  }

  // ---------- Export by download (fallback): stamp set, format unchanged ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2] })) };
    const { ctx, page } = await newSeededPage(seed);
    await openSettings(page);
    const dlPromise = page.waitForEvent("download", { timeout: 8000 }).catch(() => null);
    await page.click("#backup-data");
    const dl = await dlPromise;
    await page.waitForTimeout(300);
    const after = await page.evaluate(([ls, last]) => {
      const s = JSON.parse(localStorage.getItem(ls));
      return { stamp: s && s.settings ? s.settings.lastBackupAt : null, last };
    }, [P.ls, await page.evaluate((k) => localStorage.getItem(k), P.last)]);
    const stampFresh = !!after.stamp && (Date.now() - new Date(after.stamp).getTime()) < 120000;
    const msg = await text(page, "backup-msg");
    check("export download: the settings stamp and the day marker are set",
      !!dl && stampFresh && after.last === dayStr(0) && msg.indexOf("Backup downloaded") === 0,
      "stamp=" + after.stamp + " last=" + after.last + " msg=" + msg.slice(0, 40));
    let formatOk = false, dlName = "";
    if (dl) {
      dlName = dl.suggestedFilename();
      try {
        const p = await dl.path();
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        formatOk = parsed.app === "new-chapter-tracker" && parsed.version === 1 && !!parsed.store && typeof parsed.exported === "string";
      } catch {}
    }
    check("export download: the file keeps the backup format (app, version 1, store)",
      formatOk && dlName === "new-chapter-backup-" + dayStr(0) + ".json", dlName);
    const line = await text(page, "backup-stamp-line");
    check("stamp line: updates to today right after the export", line.indexOf(dateLabel(new Date().toISOString())) !== -1, line.slice(0, 60));
    await ctx.close();
  }

  // ---------- Export by share sheet: used when offered, stamps on success ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2] })) };
    const shareInit = () => {
      window.__share = { calls: [] };
      try {
        Object.defineProperty(window.navigator, "share", {
          configurable: true,
          value: (data) => {
            const f = data && data.files && data.files[0];
            window.__share.calls.push(f ? f.name : "(no file)");
            return Promise.resolve();
          }
        });
        Object.defineProperty(window.navigator, "canShare", {
          configurable: true,
          value: (data) => !!(data && data.files && data.files.length)
        });
      } catch {}
    };
    const { ctx, page } = await newSeededPage(seed, shareInit);
    await openSettings(page);
    let downloadSeen = false;
    page.on("download", () => { downloadSeen = true; });
    await page.click("#backup-data");
    await page.waitForTimeout(500);
    const calls = await page.evaluate(() => window.__share ? window.__share.calls : null);
    const stamp = await page.evaluate((ls) => {
      const s = JSON.parse(localStorage.getItem(ls));
      return s && s.settings ? s.settings.lastBackupAt : null;
    }, P.ls);
    const msg = await text(page, "backup-msg");
    check("export share: the share sheet is used and the stamp is set",
      Array.isArray(calls) && calls.length === 1 && calls[0] === "new-chapter-backup-" + dayStr(0) + ".json" &&
      !!stamp && (Date.now() - new Date(stamp).getTime()) < 120000 && !downloadSeen && msg.indexOf("Backup shared") === 0,
      "calls=" + JSON.stringify(calls) + " msg=" + msg.slice(0, 40));
    await ctx.close();
  }

  // ---------- Export by share sheet: a cancelled share stamps nothing ----------
  {
    const seed = { [P.ls]: JSON.stringify(makeStore({ weightDays: [0, -1, -2] })) };
    const cancelInit = () => {
      try {
        Object.defineProperty(window.navigator, "share", {
          configurable: true,
          value: () => {
            const e = new Error("user cancelled");
            e.name = "AbortError";
            return Promise.reject(e);
          }
        });
        Object.defineProperty(window.navigator, "canShare", {
          configurable: true,
          value: (data) => !!(data && data.files && data.files.length)
        });
      } catch {}
    };
    const { ctx, page } = await newSeededPage(seed, cancelInit);
    await openSettings(page);
    let downloadSeen = false;
    page.on("download", () => { downloadSeen = true; });
    await page.click("#backup-data");
    await page.waitForTimeout(500);
    // The live store, not the persisted JSON: with no save since load,
    // the persisted copy still lacks the defaults validateStore added.
    const stamp = await page.evaluate(() => store.settings.lastBackupAt);
    const msg = await text(page, "backup-msg");
    check("export share: a cancelled share stamps nothing and downloads nothing",
      (stamp === "" || stamp === null || stamp === undefined) && !downloadSeen && msg.indexOf("Sharing was cancelled") === 0,
      "stamp=" + JSON.stringify(stamp) + " msg=" + msg.slice(0, 40));
    await ctx.close();
  }

  // ---------- Snapshots: first save of a new day, and the set rolls at 3 ----------
  {
    const live = makeStore({ weightDays: [0] });
    const olderData = JSON.stringify(makeStore({ weightDays: [-9] }));
    const seed = {
      [P.ls]: JSON.stringify(live),
      [P.snap]: JSON.stringify([{ at: noonIsoDaysAgo(1), data: olderData }])
    };
    const { ctx, page } = await newSeededPage(seed);
    await page.click("#water-plus-btn");
    await page.waitForTimeout(300);
    const snaps = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), P.snap);
    check("snapshot: the first save of a new day writes a snapshot",
      snaps.length === 2 && localDayOf(snaps[0].at) === dayStr(0), "count=" + snaps.length + " newest=" + (snaps[0] && snaps[0].at));
    await ctx.close();
  }
  {
    // The set rolls at the copy's retention (3 in the app and the
    // sandbox; the demo keeps 14 by its own design). Seed a full set
    // on earlier days; one save today must keep the count, put today
    // first, and drop the oldest seeded day.
    const live = makeStore({ weightDays: [0] });
    const seeded = [];
    for (let n = 1; n <= P.snapKeep; n++) {
      seeded.push({ at: noonIsoDaysAgo(n), data: JSON.stringify(makeStore({ weightDays: [-10 - n] })) });
    }
    const seed = {
      [P.ls]: JSON.stringify(live),
      [P.snap]: JSON.stringify(seeded)
    };
    const { ctx, page } = await newSeededPage(seed);
    await page.click("#water-plus-btn");
    await page.waitForTimeout(300);
    const snaps = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), P.snap);
    const days = snaps.map((s) => localDayOf(s.at));
    check("snapshot: the set rolls at the retention limit and the oldest day drops off",
      snaps.length === P.snapKeep && days[0] === dayStr(0) && !days.includes(dayStr(-P.snapKeep)),
      "keep=" + P.snapKeep + " days=" + days.join(","));
    await ctx.close();
  }

  // ---------- Recovery: an unreadable main store restores from the snapshot ----------
  {
    const snapStore = makeStore({ weightDays: [0, -1] });
    const seed = {
      [P.ls]: "{this is not json",
      [P.snap]: JSON.stringify([{ at: noonIsoDaysAgo(0), data: JSON.stringify(snapStore) }])
    };
    const { ctx, page } = await newSeededPage(seed);
    const restored = await page.evaluate((ls) => {
      const s = JSON.parse(localStorage.getItem(ls));
      return s && Array.isArray(s.weight) ? s.weight.length : -1;
    }, P.ls);
    const noticeVis = await vis(page, "restore-notice");
    const noticeText = await text(page, "restore-notice-text");
    check("recovery: an unreadable main store is restored from the newest snapshot, and the notice says so",
      restored === 2 && noticeVis && noticeText.indexOf("restored from a backup") !== -1,
      "weights=" + restored + " notice=" + noticeText.slice(0, 60));
    await ctx.close();
  }

  // ---------- Delete flow: snapshots, stamp, and snoozes all wiped ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("dialog", async (d) => { await d.accept(); });
    await page.addInitScript((setup) => {
      try { localStorage.setItem(setup, "1"); } catch {}
    }, P.setup);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await page.click("#water-plus-btn");
    await page.waitForTimeout(250);
    await page.evaluate((P) => {
      const s = JSON.parse(localStorage.getItem(P.ls));
      s.settings.lastBackupAt = new Date().toISOString();
      localStorage.setItem(P.ls, JSON.stringify(s));
      localStorage.setItem(P.snap, JSON.stringify([{ at: new Date().toISOString(), data: JSON.stringify(s) }]));
      localStorage.setItem(P.last, "2026-12-01");
      localStorage.setItem(P.snooze, "2026-12-01");
      localStorage.setItem(P.remSnooze, "2027-01-01");
    }, P);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    await openSettings(page);
    await page.evaluate(() => { document.getElementById("clear-all-data").scrollIntoView(); });
    await page.click("#clear-all-data");
    await page.waitForTimeout(900); // the handler reloads the page
    await page.waitForSelector("#feel-grid [data-feel]", { timeout: 15000 });
    const after = await page.evaluate((P) => ({
      ls: localStorage.getItem(P.ls),
      snap: localStorage.getItem(P.snap),
      last: localStorage.getItem(P.last),
      snooze: localStorage.getItem(P.snooze),
      remSnooze: localStorage.getItem(P.remSnooze)
    }), P);
    let lsEntries = -1;
    if (after.ls) {
      try {
        const s = JSON.parse(after.ls);
        lsEntries = ["water", "protein", "exercise", "injections", "weight", "journal", "sideEffects"]
          .reduce((n, k) => n + (Array.isArray(s[k]) ? s[k].length : 0), 0);
      } catch { lsEntries = -2; }
    } else lsEntries = 0;
    check("delete: snapshots, the stamp, the day marker, and both snoozes are wiped",
      lsEntries === 0 && after.snap === null && after.last === null && after.snooze === null && after.remSnooze === null,
      JSON.stringify({ lsEntries, snap: after.snap, last: after.last, snooze: after.snooze, remSnooze: after.remSnooze }));
    await ctx.close();
  }

  // ---------- Persistent storage: requested, and safe when absent ----------
  {
    const probeInit = () => {
      window.__persistProbe = { persistCalls: 0, persistedResult: null };
      try {
        if (window.StorageManager && StorageManager.prototype.persist && StorageManager.prototype.persisted) {
          const op = StorageManager.prototype.persist;
          const opd = StorageManager.prototype.persisted;
          StorageManager.prototype.persist = function () { window.__persistProbe.persistCalls++; return op.apply(this, arguments); };
          StorageManager.prototype.persisted = function () {
            const r = opd.apply(this, arguments);
            if (r && r.then) r.then((v) => { window.__persistProbe.persistedResult = v; }).catch(() => {});
            return r;
          };
        }
      } catch {}
    };
    const { ctx, page, errors } = await newSeededPage(null, probeInit);
    await page.waitForTimeout(700);
    const probe = await page.evaluate(() => window.__persistProbe);
    check("persist: requested on load when storage is not already persisted",
      !!probe && (probe.persistCalls >= 1 || probe.persistedResult === true) && errors.length === 0,
      JSON.stringify(probe) + " errors=" + errors.length);
    await ctx.close();
  }
  {
    const noStorageInit = () => {
      window.__storageStubbed = false;
      try {
        Object.defineProperty(window.navigator, "storage", { value: undefined, configurable: true });
        window.__storageStubbed = window.navigator.storage === undefined;
      } catch {}
    };
    const { ctx, page, errors } = await newSeededPage(null, noStorageInit);
    const heading = await page.evaluate(() => document.getElementById("today-heading").textContent);
    const stubbed = await page.evaluate(() => window.__storageStubbed);
    check("persist: a browser without navigator.storage loads clean",
      heading.length > 0 && errors.length === 0, "stubbed=" + stubbed + " errors=" + errors.length);
    await ctx.close();
  }

  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  console.log("\n" + passed + "/" + results.length + " backup safety checks passed (" + APP_DIR + ", profile " + PROFILE_NAME + ")");
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error("suite crashed:", e); process.exit(2); });
