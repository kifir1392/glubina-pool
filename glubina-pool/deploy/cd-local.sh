#!/usr/bin/env bash
set -euo pipefail

fail() { printf '%s\n' "$1" >&2; exit 1; }

operation=${1:-}
release=${2:-}
case "$operation" in
    publish) [[ $# == 4 ]] || fail 'Usage: cd-local.sh publish RELEASE_ID CI_SHA256 ARCHIVE' ;;
    rollback) [[ $# == 2 ]] || fail 'Usage: cd-local.sh rollback RELEASE_ID' ;;
    *) fail 'Choose publish or rollback.' ;;
esac
[[ -t 0 ]] || fail 'Interactive operator approval is required.'
[[ $release =~ ^[0-9a-f]{7,40}-[0-9a-f]{64}$ ]] || fail 'Invalid release ID.'

if [[ $operation == publish ]]; then
    digest=$3
    archive=$4
    [[ $digest =~ ^[0-9a-f]{64}$ ]] || fail 'Invalid archive SHA-256 from the CI summary.'
    [[ -f $archive && ! -L $archive ]] || fail 'Archive must be a regular file.'
    actual=$(sha256sum < "$archive")
    [[ ${actual%% *} == "$digest" ]] || fail 'Archive SHA-256 differs from the CI summary.'
fi

printf 'Target: local Docker lab glubina-release-lab\nOperation: %s\nRelease: %s\n' "$operation" "$release"
if [[ $operation == publish ]]; then
    printf 'CI SHA-256: %s\n' "$digest"
fi
printf 'Confirm by typing "%s %s": ' "$operation" "$release"
IFS= read -r approval
[[ $approval == "$operation $release" ]] || fail 'Approval did not match. No operation started.'

directory=$(cd -- "$(dirname -- "$0")" && pwd)
compose=(env -u DOCKER_CONTEXT -u DOCKER_HOST docker --host unix:///var/run/docker.sock compose
    --env-file /dev/null -p glubina-release-lab -f "$directory/compose.yaml")
if [[ $operation == publish ]]; then
    attempt="ci-$(date +%s)-$(cat /proc/sys/kernel/random/uuid)"
    "${compose[@]}" run --rm -T --pull never publisher receive "$attempt" < "$archive"
    "${compose[@]}" run --rm -T --pull never publisher publish "$attempt" "$release" "$digest"
else
    "${compose[@]}" run --rm -T --pull never publisher rollback "$release"
fi
