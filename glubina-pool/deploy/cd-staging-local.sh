#!/usr/bin/env bash
set -euo pipefail

directory=$(cd -- "$(dirname -- "$0")" && pwd)
stager=(env -u DOCKER_CONTEXT -u DOCKER_HOST docker --host unix:///var/run/docker.sock compose
    --env-file /dev/null -p glubina-release-lab -f "$directory/compose.yaml"
    run --no-deps --rm -T --pull never)
if [[ $# == 1 && $1 == init ]]; then
    "${stager[@]}" stager init
elif [[ $# == 2 && $1 =~ ^[0-9a-f]{64}$ && -d $2 && ! -L $2 ]]; then
    source_dir=$(realpath -e -- "$2")
    [[ $source_dir != *:* && $source_dir != / ]] || exit 1
    "${stager[@]}" -v "$source_dir:/artifact:ro" stager install "$1"
else
    echo 'Usage: cd-staging-local.sh init | STATIC_MANIFEST_SHA256 BUNDLE_DIRECTORY' >&2
    exit 1
fi
