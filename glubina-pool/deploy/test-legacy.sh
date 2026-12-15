#!/usr/bin/env bash
# Disposable loopback only. No live configuration or host ports.
set -euo pipefail
cd -- "$(dirname -- "$0")"
work=$(mktemp -d)
server=
cleanup() {
    if [[ -n $server ]]; then docker stop -t 1 "$server" >/dev/null; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$work/old/leads" "$work/site/releases/new/public" "$work/shared/"{config,logs}
git show 0f98fcc9559e6c2ba7456d09c0f1e25016a8333f:glubina-pool/server/send-form.php > "$work/old/send-form.php"
echo "60c3b7e8bd6f1a2703af084b47f191e4423d9ee1f963e5cf480ac8078b7a65ff  $work/old/send-form.php" | sha256sum -c -
cp ../server/send-form.php "$work/site/releases/new/public/"
printf '%s\n' '<?php $TG_BOT_TOKEN = $TG_CHAT_ID = "";' > "$work/old/tg-config.php"
printf '%s\n' '{"chat_id":"0","token":"disabled"}' > "$work/shared/config/telegram.json"
chmod 700 "$work/shared/"{config,logs}
chmod 600 "$work/shared/config/telegram.json"
printf '%s\n' '#!/bin/sh' 'cat >/dev/null' 'echo mail >> /fixture/deliveries' > "$work/mail-stub.sh"
ln -s old "$work/current"
server=$(docker run --rm -d --network none --read-only --tmpfs /tmp --user "$(id -u):$(id -g)" \
    -v "$work:/fixture" -v "$work/mail-stub.sh:/lab/mail-stub.sh:ro" \
    -v "$PWD/lab.ini:/usr/local/etc/php/conf.d/lab.ini:ro" -v "$PWD/legacy-router.php:/router.php:ro" \
    -e GLUBINA_LAB=1 -e GLUBINA_SHARED=/fixture/shared php:8.3.37-fpm php -S 127.0.0.1:8080 /router.php)
docker run --rm --network "container:$server" --shm-size=512m \
    -v "$work:/fixture" -v "$PWD/../node_modules:/app/node_modules:ro" \
    -v "$PWD/test-legacy.mjs:/app/test-legacy.mjs:ro" \
    mcr.microsoft.com/playwright:v1.65.2-noble node /app/test-legacy.mjs
