#!/usr/bin/env bash
set -euo pipefail

[[ $# == 2 && $1 =~ ^[0-9a-f]{40}$ ]] || {
    echo 'Usage: ci-release.sh COMMIT_SHA NEW_ARTIFACT_DIRECTORY' >&2
    exit 1
}
commit=$1
mkdir -- "$2"
artifact=$(realpath -- "$2")
cd -- "$(dirname -- "$0")/.."

python3 deploy/release.py build out server/send-form.php "$commit" "$artifact/release.tar.gz" > "$artifact/job.json"
scanner=ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
if ! docker run --rm --network none --read-only \
    --mount "type=bind,source=$artifact/release.tar.gz,target=/input/release.tar.gz,readonly" \
    "$scanner" dir /input --max-archive-depth 2 --max-decode-depth 2 --redact=100 --no-banner >/dev/null 2>&1; then
    echo 'Release secret scan failed. Artifact upload is blocked.' >&2
    exit 1
fi

bash deploy/integrations.sh "$artifact/release.tar.gz" "$artifact/job.json"
summary=$(python3 - "$artifact/job.json" <<'PY'
import json
from pathlib import Path
import sys

job = json.loads(Path(sys.argv[1]).read_text())
print("### Verified Glubina release")
print(f'- Release ID: `{job["release"]}`')
print(f'- Archive SHA-256: `{job["sha256"]}`')
PY
)
printf '%s\n' "$summary"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY"
fi
