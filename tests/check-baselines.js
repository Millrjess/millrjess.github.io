/* Run the tracker app and demo suites SEQUENTIALLY (parallel runs crash
   Chrome) and compare pass counts to the recorded baselines.
   The suites exit nonzero unless EVERY check passes, and a set of
   checks are known failures, so a nonzero exit from a suite is NOT
   itself a failure here. The known failures, after the Dec 2026
   locator repairs:
     both suites: the V000 voice checks (speaker, auto-read, talking
       voice: empty spoken array, no headless voices) and the mic hide
       check (the headless Chromium here exposes the SpeechRecognition
       API the check expects to be absent); checks premised on the
       retired Today goals card (V165 shape) and on a header lotus
       (V168 header); checks premised on the default five-move
       movement plan removed at v042 (the V168 movement family and
       the V169 plan picker family: the counts and controls they
       assert, 37 exercises, #movement-plan-x, #movement-plan-reset,
       no longer exist; the editor now opens with 38 exercises and
       none checked);
     demo only: the V169 ring type-in block (written against the
       removed add-amount modal sheet) and the V169 macro bar role
       check (the bar is a deliberate accessible slider).
   What matters is the pass count:
     app  >= 72/101
     demo >= 60/92
   (Totals: app 98 -> 101 and demo 88 -> 92 in Dec 2026, when the
   repaired V165 and V166 blocks began recording checks the dead
   #goals-water-add, #goals-exercise-add, and #water-plus-1 locators
   had been swallowing. Earlier, totals rose from 96/86 at v095.
   Pass bars are unchanged.)
   Exit 0 only when both suites meet their baselines at the expected
   totals; anything else (a crash, a missing count line, a changed
   total, a pass count below baseline) exits 1. */
"use strict";
const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const BASELINES = {
  app: { script: path.join(__dirname, "app", "runTests.js"), args: ["after"], pass: 72, total: 101, pattern: /(\d+)\/(\d+) passed \(after\)/ },
  demo: { script: path.join(__dirname, "demo", "runTests.js"), args: [], pass: 60, total: 92, pattern: /(\d+)\/(\d+) checks passed\./ },
};

function runSuite(name, cfg) {
  return new Promise((resolve) => {
    console.log("\n===== " + name + " suite: node " + path.relative(ROOT, cfg.script) + " " + cfg.args.join(" ") + " =====\n");
    const child = spawn("node", [cfg.script, ...cfg.args], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { process.stdout.write(d); out += d.toString(); });
    child.stderr.on("data", (d) => { process.stderr.write(d); out += d.toString(); });
    child.on("error", (err) => resolve({ name, ok: false, reason: "could not start suite: " + err.message }));
    child.on("close", (code) => {
      const m = out.match(cfg.pattern);
      if (!m) {
        resolve({ name, ok: false, reason: "no pass-count line in output (suite exit code " + code + "); the suite may have crashed" });
        return;
      }
      const passed = Number(m[1]);
      const total = Number(m[2]);
      const failing = (out.match(/^Failing: (.*)$/m) || [])[1] || "";
      resolve({ name, ok: passed >= cfg.pass && total === cfg.total, passed, total, baseline: cfg.pass + "/" + cfg.total, failing, exitCode: code });
    });
  });
}

async function main() {
  const results = [];
  // Sequential on purpose: running both at once crashes Chrome.
  results.push(await runSuite("app", BASELINES.app));
  results.push(await runSuite("demo", BASELINES.demo));

  console.log("\n===== BASELINE CHECK =====");
  let allOk = true;
  for (const r of results) {
    if (r.passed === undefined) {
      console.log(r.name + ": FAILED — " + r.reason);
      allOk = false;
      continue;
    }
    const status = r.ok ? "OK" : "BELOW BASELINE";
    console.log(r.name + ": " + r.passed + "/" + r.total + " passed (baseline " + r.baseline + ") — " + status + " (suite exit code " + r.exitCode + ")");
    if (r.failing) console.log(r.name + " failing: " + r.failing);
    if (!r.ok) allOk = false;
  }
  if (allOk) {
    console.log("Both suites meet their baselines.");
  } else {
    console.log("Baseline check FAILED. If a total changed, update the baselines in tests/check-baselines.js; if a pass count fell, a new failure appeared.");
  }
  process.exit(allOk ? 0 : 1);
}

main();
