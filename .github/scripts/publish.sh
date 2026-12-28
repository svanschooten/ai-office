#!/usr/bin/env bash
# Publishes the workspace packages to npm in dependency order, so that no
# package goes up before the ones it depends on. Every package still to be
# published is packed in a dry run first; a version already on npm is skipped,
# so a run that failed halfway can simply be run again.
set -euo pipefail

# Lowest first: each depends only on packages before it
order=(packages/core packages/contract packages/daemon clients/web packages/cli)

# Without its build the web UI would go up as an empty package
if [ ! -f clients/web/dist/index.html ]; then
  echo "Build the web UI first: npm run build:web" >&2
  exit 1
fi

pending=()
for dir in "${order[@]}"; do
  name="$(node -p "require('./$dir/package.json').name")"
  version="$(node -p "require('./$dir/package.json').version")"
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "$name@$version is already published, skipping"
  else
    pending+=("$dir")
  fi
done

for dir in "${pending[@]}"; do
  npm publish --dry-run --workspace "$dir" --access public
done

for dir in "${pending[@]}"; do
  npm publish --workspace "$dir" --access public
done
