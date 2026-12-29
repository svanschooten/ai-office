#!/usr/bin/env bash
# Puts the built benchmarks page in a checkout of the website's branch, commits
# and pushes it. Nothing happens when it didn't change.
#
#   site-benchmarks.sh <built page> <checkout of gh-pages>
set -euo pipefail

built="$(realpath "$1")"
cd "$2"

mkdir -p benchmarks
# Not benchmarks-<n>.json: older offices read those of earlier formats
rm -rf benchmarks/assets benchmarks/index.html benchmarks/page.json benchmarks/licenses.md
cp -R "$built/." benchmarks/

git add -A benchmarks
if git diff --cached --quiet; then
  echo "The website has this already."
  exit 0
fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git commit --quiet -m "Update the benchmarks from ${GITHUB_SHA:-a local build}"
git push --quiet
