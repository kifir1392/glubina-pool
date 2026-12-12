#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
project="glubina-acceptance-$(date +%s)-$$"
compose=(docker compose -p "$project" -f compose.yaml -f compose.test.yaml)
trap '"${compose[@]}" down --volumes --rmi local' EXIT
"${compose[@]}" --profile tools build
"${compose[@]}" up -d
"${compose[@]}" run --rm -T -v "$(realpath ../server/send-form.php):/inputs/send-form.php:ro" \
    --entrypoint python3 publisher /tools/test_release.py
"${compose[@]}" exec -T php sh -ec '
    php -v | head -1
    test "$(stat -c %a /shared/logs)" = 700
    grep -q "Synthetic Home A" /shared/logs/leads.log
    grep -q "Synthetic Calculator B" /shared/logs/leads.log
    test "$(grep -c "\"mail\":\"ok\".*\"telegram\":\"skip\"" /shared/logs/leads.log)" = 2
    if touch /shared/config/must-fail 2>/dev/null; then exit 1; fi
    if touch /site/current/must-fail 2>/dev/null; then exit 1; fi
'
"${compose[@]}" exec -T apache sh -ec '
    test ! -e /shared/config
    test ! -e /shared/logs
    if touch /site/current/must-fail 2>/dev/null; then exit 1; fi
'
