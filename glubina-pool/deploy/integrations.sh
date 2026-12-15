#!/usr/bin/env bash
set -euo pipefail

archive=$(realpath "$1")
job=$(realpath "$2")
cd -- "$(dirname -- "$0")"
bash test-legacy.sh
project="glubina-integrations-$(date +%s)-$$"
compose=(docker compose -p "$project" -f compose.yaml -f compose.test.yaml)
trap '"${compose[@]}" down --volumes --rmi local' EXIT
"${compose[@]}" --profile tools build
docker run --rm --pull never --network none --read-only \
    --tmpfs /site --tmpfs /staging --tmpfs /tmp \
    -v "$PWD:/tools:ro" --entrypoint python3 "${project}-publisher" -B /tools/test_delivery.py
docker run --rm --pull never --network none --read-only --tmpfs /tmp --user 1000:1000 \
    -v "$PWD:/app/deploy:ro" -v "$PWD/../server/send-form.php:/app/server/send-form.php:ro" \
    -v "$PWD/../../scripts/check_publication.py:/app/check_publication.py:ro" -e PYTHONPATH=/app \
    -v "$PWD/../public/.htaccess:/app/public/.htaccess:ro" \
    --entrypoint python3 "${project}-publisher" -B /app/deploy/test_regru.py
"${compose[@]}" up -d
readarray -t ids < <(python3 -c 'import json,sys; j=json.load(open(sys.argv[1])); print(j["release"]); print(j["sha256"])' "$job")
full=("${compose[@]}" run --rm -T --entrypoint python3 publisher -B /tools/deliver_production.py)
"${full[@]}" init
"${full[@]}" publish "${ids[@]}" < "$archive"
"${compose[@]}" run --rm -T \
    -v "${project}_config:/fixtures/config" -v "${project}_logs:/fixtures/logs" \
    -v "$PWD/test_integrations.py:/tools/test_integrations.py:ro" \
    --entrypoint python3 publisher /tools/test_integrations.py
if [[ ${LAB_BROWSER:-0} == 1 ]]; then
    apache=$("${compose[@]}" ps -q apache)
    docker run --rm --pull never --network "container:$apache" --shm-size=512m \
        -v "${project}_trust:/trust:ro" -e NODE_EXTRA_CA_CERTS=/trust/lab.crt -e LAB_INTERNAL=1 \
        -v "$PWD/test-browser.mjs:/app/test-browser.mjs:ro" -v "$PWD/../node_modules:/app/node_modules:ro" \
        mcr.microsoft.com/playwright:v1.65.2-noble node /app/test-browser.mjs
fi
# Print only a fixed failure message if the synthetic token appears in diagnostics.
if "${compose[@]}" logs php apache | grep 'Lab_secret_fixture_' >/dev/null; then
    echo 'Synthetic credential reached service diagnostics' >&2
    exit 1
fi
