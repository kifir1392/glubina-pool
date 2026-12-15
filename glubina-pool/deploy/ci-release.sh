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
summary=$(python3 - "$artifact" "$commit" <<'PY'
import json
from pathlib import Path
import sys

sys.path.insert(0, "deploy")
from static_bundle import build

artifact = Path(sys.argv[1])
job = json.loads((artifact / "job.json").read_text())
if not job["release"].startswith(sys.argv[2] + "-"):
    sys.exit("Unexpected release commit")
checksum = build(artifact, artifact / "staging", job["release"], job["sha256"])
print("### Verified Glubina release")
print(f'- Release ID: `{job["release"]}`')
print(f'- Archive SHA-256: `{job["sha256"]}`')
print(f'- Staging static.json SHA-256: `{checksum}`')
PY
)
tar -cf "$artifact/executor.tar" -C "$PWD/deploy" regru.py release.py delivery_guard.py static_bundle.py \
    -C "$PWD/../scripts" check_publication.py -C "$PWD/public" --transform='s|^\.htaccess$|production.htaccess|' .htaccess
summary+=$'\n'"- Executor SHA-256: $(sha256sum "$artifact/executor.tar" | cut -d' ' -f1)"
node deploy/test-static-browser.mjs "$artifact/staging"
printf '%s\n' "$summary"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY"
fi
