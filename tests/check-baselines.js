/* Run the tracker app and demo suites SEQUENTIALLY (parallel runs crash
   Chrome) and compare pass counts to the recorded baselines.
   The suites exit nonzero unless EVERY check passes, and a set of
   checks are known failures, so a nonzero exit from a suite is NOT
   itself a failure here. The known failures, after the v060 repairs
   (December 20, 2026):
     both suites: three headless-environment checks only. The V000
       speaker button and auto-read checks (the headless Chromium here
       exposes no speech voices, so the spoken array stays empty) and
       the V000 mic hide check (the headless Chromium here exposes
       the SpeechRecognition API the check expects to be absent).
     demo only: the V169 ring type-in block, written against the
       removed add-amount modal sheet; the demo tree carries no such
       sheet, so the block's evaluate reads a missing element.
       (At v063 the ring type-in premise retired in the app suite
       as well, and the V169 macro row slide block joined it; the
       v063 re-base paragraph below carries the current list.)
   Everything else the suites assert now passes: the v060 build
   repaired or re-based, with the adjudication written at each block,
   the fold and card openers (the Water stepper inside its Exact
   amount fold, the Food card behind its header arrow), the retired
   premises (the Today goals card and rings, the donut center, the
   default five-move plan removed at v042, the plan editor's X and
   Reset controls, the per-section Settings Save buttons removed by
   the v034 autosave decision, the effects timeline retired in the
   v059 dead code sweep, the journal chapter class retired in the
   v050 folding conversion, the 20.25px body step retired from the
   type scale), and the V8 delete-wins check, which caught a real
   app defect the build cured (the storage listener now honors the
   delete tombstone). The V168 header lotus check, long a known
   failure, passes on the current header.
   What matters is the pass count:
     app  >= 97/101
     demo >= 86/91
   (Totals: app 101 -> 104 and demo 92 -> 94 at v060, when the
   repaired blocks began recording checks the dead locators had been
   swallowing; earlier, totals rose 98 -> 101 and 88 -> 92 in Dec
   2026, and from 96/86 at v095. The pass bars now stand at the
   verified counts, so any new failure trips this check.)
   v063 re-base (December 23, 2026): the bars move to app 97/101 and
   demo 86/91 on the v063 build's verified counts. The movement, by
   name: the V169 macro row slide block and the V169 ring type-in
   block stand on retired premises (the custom macro bar and the
   add-amount modal sheet, both removed by the v063 control cures);
   each block now records its one failure and its later sub-checks
   no longer record, which is the three-check total drop in each
   suite. The native slider's commit path the slide block guarded
   stands proven by the v063 gate's macro-slider-water-form named
   check in both engines on every tree. Repaired in-suite at v063
   and passing again: V4 (re-based to the access-key-disabled law,
   cure round 12), V166 (the nbspDate glue's non-breaking space
   normalized in the comparison), and the V000 name-sent and
   reply-render checks (the chat setup seeds the AI consent state,
   cure round 14). The remaining failures are the three documented
   headless-environment checks (V000 speaker, V000 auto-read, V000
   mic hide) in each suite, plus the two retired-premise V169
   blocks. Any new failure below these bars trips this check.)
   Exit 0 only when both suites meet their baselines at the expected
   totals; anything else (a crash, a missing count line, a changed
   total, a pass count below baseline) exits 1. */
"use strict";
const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const BASELINES = {
  app: { script: path.join(__dirname, "app", "runTests.js"), args: ["after"], pass: 97, total: 101, pattern: /(\d+)\/(\d+) passed \(after\)/ },
  demo: { script: path.join(__dirname, "demo", "runTests.js"), args: [], pass: 86, total: 91, pattern: /(\d+)\/(\d+) checks passed\./ },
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
