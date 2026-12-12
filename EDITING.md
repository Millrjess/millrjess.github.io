# Editing millerwebcare.com — the guide

Repository: `Millrjess/millrjess.github.io` (this repo)
Canonical seed commit: `50c2d53` — the tree at that commit matches production
byte for byte (1,081 files, verified by archive diff against the verified
live deploy snapshot `deploy-snapshot-2026-12-12-table-render-fix`,
Cloudflare Pages production deployment `abce743c`).

## 1. Hosting law: GitHub is the filing cabinet, never the host

Read this first, because everything else follows from it.

- The site is hosted on **Cloudflare Pages** (project `millrjess`), exactly as
  it stands today, and it is deployed by the standing direct-upload method:
  a snapshot tree is hashed into a manifest and uploaded through the
  Cloudflare connector scripts. That does not change.
- This GitHub repository is **source storage and an editing surface only**.
  The repository is the filing cabinet. Nothing in this repository hosts
  anything.
- Nothing here enables GitHub Pages, and no domain, DNS record, or deployment
  points at GitHub. The old `millrjess.github.io` address is not the site;
  `millerwebcare.com` served from Cloudflare Pages is the site.
- An edit in this repository changes nothing live until a deploy runs through
  the standing process in section 5. A commit is not a publish.

## 2. Source of truth law

- This repository is the canonical source for the site from 2026-12-12
  forward.
- Team deployments pull from this repository: every deploy snapshot is an
  export of a recorded commit on `main`, and the deploy record names the
  commit SHA it was taken from.
- Any change the team makes to the site lands as a commit in this repository
  in the same run. No side trees, no drift: if production and this repository
  ever disagree, production was deployed from a snapshot, the snapshot's
  commit is found, and the repository is reconciled before any new work.
- Jessica's own edits follow the same law: edit here, commit, then the deploy
  travels the standing road (section 5).

## 3. How the tree maps to the live site

The site root is the repository root. There is no build step: the tree is the
site, published as-is by Cloudflare Pages.

- `index.html` is the home page. Each top-level directory holding an
  `index.html` is one page at that path: `about/` is
  `millerwebcare.com/about/`, `services/` holds the service pages,
  `services/ai-adoption/` is the AI Adoption page, and so on.
- `404.html` is the not-found page. `_headers` carries the response header
  rules (a Pages special file; it travels outside the asset manifest).
- `assets/` holds images (`assets/img/`), presentations and PDFs
  (`assets/presentations/`), and other shared files.
- `optical-engineering-bench/` and `quantum-computing-model/` are the two
  interactive model pages.
- `tracker/`, `tracker-app/`, `tracker-demo/`, `tracker-sandbox/` are the
  tracker trees. They obey the version law in section 6 and are never casual
  edits.
- `tests/` holds the test suites. `videos/` holds video files.
- `wrangler.toml` names the Pages project. It is configuration, not a page.

## 4. The two editing routes

### Route A: the GitHub web editor (browser, phone included)

1. Open https://github.com/Millrjess/millrjess.github.io and sign in.
2. Navigate to the file. For a page, that is usually the `index.html` inside
   the page's folder (see section 3).
3. Tap the pencil icon (Edit this file). On a phone the same flow works in
   the mobile browser; for a bigger editing surface, open the same address
   with `github.dev` in place of `github.com` and a full editor opens in the
   browser with the same sign-in.
4. Make the edit. Plain paste for whole-file replacement: select all, delete,
   paste. Never use find-and-replace with regular expressions on prices or
   amounts; the web editor interprets `$` in replacement text and corrupts
   figures (the November 16, 2026 lesson).
5. Under "Commit changes", write a clear message that says what changed and
   why. Commit to `main` for a routine fix, or to a new branch when the
   change deserves a review pass first.
6. The edit is now source, not live. Ask Sam or the team to deploy, or follow
   section 5. For the console route, the Team Console Editor (section 7)
   queues the deploy request for you at save time.

### Route B: a local clone on your own machine

1. One time: `git clone https://github.com/Millrjess/millrjess.github.io.git`
2. Each session: `git pull` first, so the clone starts from the canonical
   tree.
3. Edit files in any code editor.
4. `git add -A && git commit -m "what changed and why"` and `git push`.
5. The push is source, not live. Deploy through section 5, or hand the commit
   to the team and the deploy runs in the same pass.

## 5. From an edit to production: the standing deploy

Every deploy, whoever made the edit, runs the same road:

1. Take the deploy snapshot as an export of `main` at a recorded commit SHA
   into `~/workspace/site-build/deploy-snapshot-<date>-<name>/`.
2. Build the upload and deploy scripts from the standing pair
   (`pages-upload-*.py`, `pages-deploy-*.py` in
   `~/workspace/site-build/pages-deploy-<run>/`): the upload script hashes
   every file (blake3 manifest), uploads the files missing from the Pages
   asset store, and the deploy script creates the production deployment on
   the `millrjess` Pages project. `_headers`, `_redirects`, and
   `_routes.json` travel as separate deployment parts, never as manifest
   assets.
3. The hold set check runs before any deployment is created (section 6 of
   this guide is the tracker law; the hold set itself is in section 5.1).
4. Verify live after the deployment (section 8).

### 5.1 The hold set

The deploy scripts exclude a fixed set of paths from the asset manifest on
every run. The standing scripts name 34 hold paths; with the special root
files handled outside the manifest, the team refers to the protected set as
the 36-path hold set. Held paths keep their live state no matter what the
snapshot tree holds, and they change only through the team process that owns
the list itself. The current list, verbatim from the standing deploy scripts:

- `README.md`
- `wrangler.toml`
- `assets/img/case-studies/media-generation-last-upload-handles.json`
- `assets/img/case-studies/media-generation-parish-giving-mockup-1795446675.json`
- `assets/img/case-studies/media-generation-parish-giving-mockup-1795446722.json`
- `assets/img/case-studies/media-generation-parish-homepage-mockup-1795446678.json`
- `assets/img/case-studies/media-generation-parish-homepage-mockup-1795446720.json`
- `assets/img/media-generation-ai-defense-strategy-home-1795384654.json`
- `assets/img/media-generation-ai-defense-strategy-home-shield-1795385144.json`
- `assets/img/media-generation-website-security-playbook-home-1795384310.json`
- `assets/presentations/Foodie_Explorer_Executive.pptx`
- `assets/presentations/New_Chapter_Executive.pptx`
- `tests/app/runTests.js`
- `tests/backup-safety-check.js`
- `tests/barcode-check.js`
- `tests/cloud-steps45.test.mjs`
- `tests/custom-lists-check.js`
- `tests/demo/runTests.js`
- `tests/fatsecret-search.test.mjs`
- `tests/meal-planner-check.js`
- `tests/plate-app.test.mjs`
- `tests/plate-scan.test.mjs`
- `tests/play-bridge.test.mjs`
- `tests/routine-test.js`
- `tests/smoke-stability-check.js`
- `tracker-app/README.md`
- `tracker-app/deploy-github-fetcher.py`
- `tracker-app/worker.js`
- `tracker-app/worker.live-current.js`
- `tracker-sandbox/README.md`
- `tracker-sandbox/screenshot.png`
- `tracker-sandbox/worker.js`
- `tracker-sandbox/wrangler.toml`
- `case-study-glp-1-tracker/index.html`

Special root files outside the manifest: `_headers`, `_redirects`,
`_routes.json`.

`EDITING.md` (this guide) joins the hold set in the deploy scripts from the
next deploy forward, the same treatment `README.md` already has: repository
documentation is never served as a site asset.

Why the set exists, in one line per family: repository and project
configuration (`README.md`, `wrangler.toml`) is not site content; the
media-generation JSON files are generation records, not pages; the two
PowerPoint files are working masters whose published form is the PDF beside
them; the test suites and the tracker worker files are code that runs
elsewhere and is never served; `case-study-glp-1-tracker/index.html` is
held because its live state is owned by a separate decision.

## 6. The tracker version law

The tracker trees are not edited casually, in this repository or anywhere
else.

- `tracker-app/`, `tracker-demo/`, and `tracker-sandbox/` move together.
  Every tracker change ships to all three trees in the same run, with
  matching version bumps. A change that lands in one tree alone is a defect.
- App touchpoints: `CACHE_NAME` in `tracker-app/sw.js`; the `?v=` values on
  `app.js` and `styles.css` in `tracker-app/index.html`;
  `tracker-app/version.json`; `APP_VERSION` in `tracker-app/app.js`.
- Demo touchpoints (the demo has no service worker and no version.json):
  `APP_VERSION` in `tracker-demo/app.js` and the `?v=` values in
  `tracker-demo/index.html`, including `demo-seed.js`.
- Sandbox touchpoints: `CACHE_NAME` in the sandbox `sw.js`
  (`new-chapter-tracker-v000-features-NN`); the sandbox `index.html` keeps
  the constant `?v=000-features`; sandbox `APP_VERSION` is the constant
  `v000-features`. The sandbox source also lives outside this repository at
  `~/workspace/sandbox/tracker-app-v000-features/`; edit the source and sync
  the repository copy, and a clean sweep diffs source against copy.
- Never use `toISOString()` for entry dates in tracker code; the function
  returns UTC and stamps evening entries as tomorrow. Use local date
  components.
- Tracker releases follow their own gates (suites, rendered checks, the
  independent review, Jessica's phone) before any deploy. The repository
  records tracker source; the tracker release process decides when tracker
  source deploys.

## 7. The Team Console Editor

The Team Console (https://workforce.millerwebcare.com/console) carries an
Editor section wired to this repository through the GitHub API, under the
same Cloudflare Access sign-in as every console surface.

- The Editor lists the repository's files in a tree and opens a file into a
  code editor pane. Saving writes one commit to this repository with the
  commit message shown in the surface.
- A save is the Editor's only write. There is no deploy button: a save
  queues a deploy request into the team ledger, and the deploy then runs
  section 5 with its hold set check and live verification, the same road as
  every team edit.
- Files in the tracker trees and every hold set path are listed read only,
  with the reason shown. The gate is enforced by the console's server side,
  not only by the surface.
- The master kill switch governs the Editor like every console surface:
  switch off, no saves.

## 8. Verification after any deploy

A deploy is not done when the deployment is created. The run verifies:

1. Fetch the changed live pages from `millerwebcare.com` and compare them
   byte for byte against the snapshot files.
2. Read `tracker-app/version.json` live and confirm the tracker version the
   deploy intended.
3. Render the changed pages at phone widths 320, 360, 390, and 430 in the
   WebKit leg (`~/workspace/webkit-leg/`): no element wider than the
   viewport, no clipped control, no horizontal scrolling.
4. Confirm the hold set paths were not in the deployment manifest.
5. Write the deploy record: snapshot name, the repository commit SHA the
   snapshot was taken from, the Pages deployment id, and the verification
   results.

## 9. Rollback

- Source rollback: `git revert <commit>` on `main` (or a revert of the seed
  range for a full return), then take the snapshot from the reverted tree
  and redeploy through section 5. History is never rewritten; a revert is a
  new commit.
- Emergency rollback: the Cloudflare Pages project keeps prior production
  deployments; rolling production back to the previous deployment restores
  the live site immediately. The repository is then reconciled to match
  (a revert commit) in the same incident, so source and production agree
  again before any new work.
- The pre-seed state of this repository is preserved on the branch
  `archive/local-main-pre-seed-2026-12-12` (the local v101 line,
  commit `cc565a9`), and production before the seed is preserved in the
  deploy snapshots under `~/workspace/site-build/`.

---

© 2026 Jessica A. Miller. This guide is part of the millerwebcare.com source
repository and follows the source of truth law it states.
