/* v002: barcode reader error naming, standalone verification. Not
   part of the baseline suites (their totals are unchanged); run
   directly:
     node barcode-check.js [dir]
   Defaults: the app copy. The sandbox copies take their own dir.
   The demo is not a target: the demo has no barcode scanner.
   The camera frame and the ZXing reader are stubbed, then the real
   captureBarcodeFrame and startScanCamera run:
   - a decode throwing the shipped reader's not-found error
     (minified class name, message "No MultiFormat Readers were
     able to detect the code.") shows the not-found message
   - a decode throwing an error named NotFoundException shows the
     not-found message
   - a decode resolving null shows the not-found message
   - a reader library that fails to load shows "Camera reader did
     not load"
   - a decode throwing a non-not-found error shows "Camera reader
     did not load"
   - a successful decode fills the number field and routes to
     lookupBarcode
   - startScanCamera with every reader load failing ends on
     "Camera reader did not load", never "Camera is not available
     here" (the camera itself works; a reader failed)
   - v010 (rebuilt): startScanCamera in a BarcodeDetector-less
     browser (the iOS Safari situation) with a real EAN-13 in the
     camera stream actually decodes it and routes to
     lookupBarcode. The shipped scanner chained three readers
     (native BarcodeDetector, html5-qrcode with its own camera
     stream, ZXing on a library-managed stream) and on iPhone no
     reader ever produced a decode. The rebuilt scanner has one
     path on every platform: the app owns the stream, a loop
     draws frames to a canvas, and ZXing decodes the canvas, the
     same call Capture uses. A second live check proves the
     two-decode agreement rule: a code that decodes once, then a
     different code, is not accepted; the same code twice in a
     row is. */
"use strict";
const { chromium } = require("playwright-core");
const http = require("http");
const fs = require("fs");
const path = require("path");

const APP_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", "tracker-app");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".vtt": "text/vtt", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

const NOT_FOUND = "No barcode found in this photo. Hold it steady and try again, or type the number below.";
const DID_NOT_LOAD = "Camera reader did not load. Type the number below, or try again.";
const CAMERA_GONE = "Camera is not available here. Type the barcode number below instead.";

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

async function main() {
  const { server, port } = await serve();
  const base = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(base + "/", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.captureBarcodeFrame === "function" && typeof window.startScanCamera === "function");

  /* Frame stub: a "ready" camera frame on #scan-video, a no-op
     drawImage (a frameless video would throw before the reader is
     reached), and a lookupBarcode recorder. */
  await page.evaluate(() => {
    window.__lookups = [];
    window.lookupBarcode = (code) => { window.__lookups.push(code); };
    const v = document.getElementById("scan-video");
    Object.defineProperty(v, "videoWidth", { value: 640, configurable: true });
    Object.defineProperty(v, "videoHeight", { value: 480, configurable: true });
    CanvasRenderingContext2D.prototype.drawImage = function () {};
  });

  const runCapture = async (setup) => page.evaluate(async (setupSrc) => {
    const setupFn = new Function(setupSrc);
    setupFn();
    document.getElementById("scan-status").textContent = "";
    document.getElementById("scan-barcode-input").value = "";
    window.__lookups = [];
    await window.captureBarcodeFrame();
    return {
      status: document.getElementById("scan-status").textContent,
      input: document.getElementById("scan-barcode-input").value,
      lookups: window.__lookups.slice(),
    };
  }, setup);

  let r = await runCapture(`
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() {
        const e = new Error("No MultiFormat Readers were able to detect the code.");
        e.name = "e";
        throw e;
      }
    } };
  `);
  check("capture: shipped not-found error shape shows not-found", r.status === NOT_FOUND, JSON.stringify(r.status));

  r = await runCapture(`
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() {
        const e = new Error("No code detected.");
        e.name = "NotFoundException";
        throw e;
      }
    } };
  `);
  check("capture: NotFoundException-named throw shows not-found", r.status === NOT_FOUND, JSON.stringify(r.status));

  r = await runCapture(`
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() { return null; }
    } };
  `);
  check("capture: decode resolving null shows not-found", r.status === NOT_FOUND, JSON.stringify(r.status));

  r = await runCapture(`
    window.ZXingBrowser = undefined;
    window.loadScriptLocalFirst = async () => { throw new Error("script load failed"); };
  `);
  check("capture: reader library load failure shows did-not-load", r.status === DID_NOT_LOAD, JSON.stringify(r.status));

  r = await runCapture(`
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() { throw new TypeError("Cannot read properties of undefined (reading 'data')"); }
    } };
  `);
  check("capture: non-not-found decode error shows did-not-load", r.status === DID_NOT_LOAD, JSON.stringify(r.status));

  r = await runCapture(`
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() { return { getText: () => "3017620422003" }; }
    } };
  `);
  check("capture: successful decode routes to lookupBarcode", r.lookups.length === 1 && r.lookups[0] === "3017620422003" && r.input === "3017620422003", JSON.stringify(r));

  /* startScanCamera: fresh page so no reader globals exist, the
     fake camera provides a real stream, and every reader load is
     made to fail. The final status must blame the reader, never
     the camera. */
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => typeof window.startScanCamera === "function");
  const finalStatus = await page.evaluate(async () => {
    window.loadScriptLocalFirst = async () => { throw new Error("script load failed"); };
    const status = document.getElementById("scan-status");
    window.startScanCamera();
    const want = "Camera reader did not load. Type the number below, or try again.";
    for (let i = 0; i < 100; i++) {
      if (status.textContent === want) break;
      await new Promise((res) => setTimeout(res, 150));
    }
    const text = status.textContent;
    try { await window.stopScanCamera(); } catch {}
    return text;
  });
  check("start: reader load failure ends on did-not-load", finalStatus === DID_NOT_LOAD, JSON.stringify(finalStatus));
  check("start: reader load failure never blames the camera", finalStatus !== CAMERA_GONE, JSON.stringify(finalStatus));

  /* v010: the detection loop in a BarcodeDetector-less browser.
     A fresh page (no stubbed reader globals), a canvas stream
     carrying a real EAN-13 as the camera, and the real
     startScanCamera. The decode must reach lookupBarcode. */
  const page2 = await browser.newPage();
  page2.on("pageerror", (e) => pageErrors.push(String(e)));
  await page2.goto(base + "/", { waitUntil: "load" });
  await page2.waitForFunction(() => typeof window.startScanCamera === "function");
  const live = await page2.evaluate(async () => {
    try { delete window.BarcodeDetector; } catch {}
    if ("BarcodeDetector" in window && window.BarcodeDetector) {
      try { Object.defineProperty(window, "BarcodeDetector", { value: undefined, configurable: true }); } catch {}
    }
    const L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
    const G = ["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
    const R = ["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
    const PARITY = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
    const code = "3017620422003";
    let bits = "101";
    const parity = PARITY[Number(code[0])];
    for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? L : G)[Number(code[i])];
    bits += "01010";
    for (let i = 7; i <= 12; i++) bits += R[Number(code[i])];
    bits += "101";
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 640, 480);
    const moduleW = 4, startX = (640 - bits.length * moduleW) / 2;
    ctx.fillStyle = "#000";
    for (let i = 0; i < bits.length; i++) if (bits[i] === "1") ctx.fillRect(startX + i * moduleW, 140, moduleW, 200);
    const stream = canvas.captureStream(15);
    navigator.mediaDevices.getUserMedia = async () => stream;
    window.__liveLookups = [];
    window.lookupBarcode = (c) => { window.__liveLookups.push(c); };
    window.startScanCamera();
    const t0 = Date.now();
    while (Date.now() - t0 < 20000 && !window.__liveLookups.length) {
      await new Promise((r) => setTimeout(r, 250));
    }
    const found = window.__liveLookups.slice();
    try { await window.stopScanCamera(); } catch {}
    return found;
  });
  check("live: BarcodeDetector-less scan decodes a real barcode", live.length === 1 && live[0] === "3017620422003", JSON.stringify(live));
  await page2.close();

  /* v010 agreement rule: the loop accepts a code only after two
     consecutive decodes agree. A stubbed reader deals the
     sequence A, B, B, B...: A alone must not be accepted, B is
     accepted once its second decode lands, and the lookup fires
     exactly once. The fake-device camera supplies the stream;
     the stub ignores the frames entirely. */
  const page3 = await browser.newPage();
  page3.on("pageerror", (e) => pageErrors.push(String(e)));
  await page3.goto(base + "/", { waitUntil: "load" });
  await page3.waitForFunction(() => typeof window.startScanCamera === "function");
  const agreed = await page3.evaluate(async () => {
    const seq = ["1111111111111", "3017620422003"];
    let calls = 0;
    window.ZXingBrowser = { BrowserMultiFormatReader: class {
      async decodeFromCanvas() {
        calls++;
        const text = seq[Math.min(calls - 1, seq.length - 1)];
        return { getText: () => text };
      }
    } };
    window.__agreeLookups = [];
    window.lookupBarcode = (c) => { window.__agreeLookups.push(c); };
    window.startScanCamera();
    const t0 = Date.now();
    while (Date.now() - t0 < 15000 && !window.__agreeLookups.length) {
      await new Promise((r) => setTimeout(r, 200));
    }
    const found = window.__agreeLookups.slice();
    const callsAtAccept = calls;
    try { await window.stopScanCamera(); } catch {}
    return { found, callsAtAccept };
  });
  check("live: a code is accepted only after two agreeing decodes", agreed.found.length === 1 && agreed.found[0] === "3017620422003" && agreed.callsAtAccept >= 3, JSON.stringify(agreed));
  await page3.close();

  check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));

  const passed = results.filter((x) => x.ok).length;
  console.log("\nbarcode-check: " + passed + "/" + results.length + " passed for " + APP_DIR);
  await browser.close();
  server.close();
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.error("BARCODE CHECK FAILED TO RUN:", e); process.exit(1); });
