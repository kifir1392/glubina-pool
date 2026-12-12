#!/usr/bin/env bash
set -euo pipefail

archive=$(realpath "$1")
job=$(realpath "$2")
cd -- "$(dirname -- "$0")"
project="glubina-integrations-$(date +%s)-$$"
compose=(docker compose -p "$project" -f compose.yaml -f compose.test.yaml)
trap '"${compose[@]}" down --volumes --rmi local' EXIT
"${compose[@]}" --profile tools build
"${compose[@]}" up -d
readarray -t ids < <(python3 -c 'import json,sys; j=json.load(open(sys.argv[1])); print(j["release"]); print(j["sha256"])' "$job")
"${compose[@]}" run --rm -T publisher receive forms < "$archive"
"${compose[@]}" run --rm -T publisher publish forms "${ids[@]}"
"${compose[@]}" run --rm -T \
    -v "${project}_config:/fixtures/config" -v "${project}_logs:/fixtures/logs" \
    -v "$PWD/test_integrations.py:/tools/test_integrations.py:ro" \
    --entrypoint python3 publisher /tools/test_integrations.py
# Print only a fixed failure message if the synthetic token appears in diagnostics.
if "${compose[@]}" logs php apache | grep 'Lab_secret_fixture_' >/dev/null; then
    echo 'Synthetic credential reached service diagnostics' >&2
    exit 1
fi
