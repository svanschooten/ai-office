#!/usr/bin/env bash
# Installs the packages as npm would give them, in a folder of their own, and
# starts and stops an office with its web UI from there. Needs a build of both
# (`npm run build && npm run build:web`). Touches no office you have.
set -euo pipefail

try="$(mktemp -d)"
export AI_OFFICE_HOME="$try/home"
export AI_OFFICE_PORT="${AI_OFFICE_PORT:-5393}" AI_OFFICE_WEB_PORT="${AI_OFFICE_WEB_PORT:-5394}"
office="$try/prefix/bin/ai-office"
trap '"$office" stop >/dev/null 2>&1 || true; rm -rf "$try"' EXIT

mkdir "$try/packed"
npm pack --silent --pack-destination "$try/packed" \
  -w packages/core -w packages/contract -w packages/daemon -w packages/cli \
  -w clients/web
npm install --global --prefix "$try/prefix" --no-audit --no-fund \
  "$try"/packed/*.tgz

answers() { curl --silent --fail --max-time 5 --output /dev/null "$1"; }
web="http://127.0.0.1:$AI_OFFICE_WEB_PORT/"

"$office" --version
"$office" start --web
"$office" status
answers "$web" || { echo "The web UI doesn't answer" >&2; exit 1; }
"$office" stop
if answers "$web"; then
  echo 'The web UI still answers after stop' >&2
  exit 1
fi
echo 'Installed, started and stopped'
