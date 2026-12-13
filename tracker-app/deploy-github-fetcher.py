# Title: GitHub Fetcher Worker Deploy Script. Author: Jessica A. Miller.
# Copyright: © 2026 Jessica A. Miller. All rights reserved.
# Description: Deploys the live github-fetcher Worker code through the system Cloudflare
# connector, with bindings named explicitly in the upload metadata so the AI binding and
# the RATE_LIMITS and USERS KV namespaces survive the upload.
# Keywords: New Chapter GLP-1 Tracker, GLP-1 tracker, Cloudflare Worker, deploy, github-fetcher, Jessica A. Miller

"""Deploy the LIVE github-fetcher Worker code (worker.live-current.js)
through the system Cloudflare connector (/opt/hatch/bin/cloudflare
execute), the same route as the cybersecurity-agent and notify-worker
deploy scripts.

Why a separate live file: through November 2026 the repo worker.js
ran AHEAD of the live github-fetcher Worker, and worker.live-current.js
held the live code (downloaded from the API on November 27, 2026, plus
the millrjess.pages.dev origin line). The December dashboard deploy
closed that gap: on December 4, 2026 the live script's SHA-256 was
read back through the API and matched worker.live-current.js byte for
byte, and worker.js and worker.live-current.js are now kept identical.
Edit worker.js, copy it over worker.live-current.js, run the mock
suites (they test both files), then deploy with this script. The
pre-change November live code is
worker.live-pre-pages-origin-2026-11-27.js in this folder.

Bindings are named explicitly in the metadata so they survive the
upload: the AI binding and the RATE_LIMITS and USERS KV namespaces
(namespace ids read from the live Worker settings on November 27,
2026). Observability is declared in the metadata for the same reason:
on December 2, 2026, uploads without it reset Workers Logs to off,
which silently erased the Play bridge error logging twice before the
cause was found. Secrets are not touched by a script upload (the
website-agent-notify deploy of November 27, 2026 proved the
RESEND_API_KEY secret survives), so ADMIN_SECRET, AUTH_TOKEN, and
STRIPE_WEBHOOK_SECRET stay as they are. The live compatibility date
(2024-09-23, read from the live settings; the wrangler.toml date is
NOT the live one) is named so the upload does not change it. No
migration is sent: the Worker has no Durable Objects.

Do NOT run wrangler deploy from the repo config: the wrangler.toml
names a different Worker (new-chapter-companion) and would spin up a
duplicate.

Run: python3 deploy-github-fetcher.py
"""
import json
import subprocess
import sys

ACCOUNT_ID = "e2dfc253036c1eb5c4b90d010d554202"
SCRIPT = "github-fetcher"
WORKER_FILE = "worker.js"  # v043: worker.live-current.js retired with the plate scanner; worker.js is the one production file (plate route 410)
RATE_LIMITS_KV = "63359c5ce451493fa117aad1f107bbe6"
USERS_KV = "bd073e34848941cb97c36dd0490f984e"
COMPATIBILITY_DATE = "2024-09-23"

with open(WORKER_FILE, "r", encoding="utf-8") as handle:
    worker_code = handle.read()

js = (
    "async () => {\n"
    "  const code = " + json.dumps(worker_code) + ";\n"
    "  const metadata = { main_module: \"worker.js\", "
    "observability: { enabled: true, logs: { enabled: true, "
    "invocation_logs: true, persist: true, head_sampling_rate: 1 } }, "
    "compatibility_date: \"" + COMPATIBILITY_DATE + "\", bindings: "
    "[{ type: \"ai\", name: \"AI\" }, "
    "{ type: \"kv_namespace\", name: \"RATE_LIMITS\", "
    "namespace_id: \"" + RATE_LIMITS_KV + "\" }, "
    "{ type: \"kv_namespace\", name: \"USERS\", "
    "namespace_id: \"" + USERS_KV + "\" }] };\n"
    "  const form = new FormData();\n"
    "  form.append(\"metadata\", new Blob([JSON.stringify(metadata)], "
    "{ type: \"application/json\" }));\n"
    "  form.append(\"worker.js\", new Blob([code], "
    "{ type: \"application/javascript+module\" }), \"worker.js\");\n"
    "  return cloudflare.request({ method: \"PUT\", "
    "path: `/accounts/${accountId}/workers/scripts/" + SCRIPT + "`, "
    "body: form });\n"
    "}"
)

args = {"account_id": ACCOUNT_ID, "code": js}
result = subprocess.run(
    ["/opt/hatch/bin/cloudflare", "execute",
     "--arguments-json", json.dumps(args)],
    capture_output=True, text=True, timeout=900,
)
print(result.stdout)
print(result.stderr, file=sys.stderr)
sys.exit(result.returncode)
