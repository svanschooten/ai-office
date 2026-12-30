#!/usr/bin/env bash
# Says which parts of the repository a change touches, as `name=true|false`
# lines for $GITHUB_OUTPUT, so that CI runs only what is relevant.
#
#   node  the daemon, the CLI and what they share: packages/, scripts/, tests/,
#         the root build and test configuration, the Dockerfile, and the web
#         UI's server, which the CLI starts
#   docs  what people read: docs/, skills/, the Markdown in design/ and at the
#         root, and the README of each package. Not other Markdown, such as the
#         templates in packages/core: the office works with those. Where the
#         full tests don't run, any Markdown counts, for its links
#   web   clients/web (the web UI), the contract it builds on and the design
#         tokens it takes its styles from
#   results  benchmarks/, the benchmark results others share
#
# On a push to master, and when the CI setup itself changes, everything runs.
set -euo pipefail

event="${1:-pull_request}"
base="${2:-origin/master}"

if [ "$event" != "pull_request" ]; then
  changed="*"
else
  # A move counts at both ends, and a name is given as it is, not quoted
  changed="$(git -c core.quotePath=false diff --name-only --no-renames \
    "$(git merge-base "$base" HEAD)" HEAD)"
fi

documents='^(docs/|skills/|design/[^/]+\.md$|[^/]+\.md$|(packages/[^/]+|clients/web)/README\.md$)'
code="$(grep -Ev "$documents" <<<"$changed" || true)"

matches() { grep -Eq "$1" <<<"$code"; }

node=false
docs=false
web=false
results=false
if [ "$event" = pull_request ] && matches '^benchmarks/'; then
  results=true
fi
if [ "$changed" = "*" ] || matches '^\.github/(workflows|scripts)/'; then
  node=true
  docs=true
  web=true
else
  if matches '^(packages/|clients/web/(server/|package\.json$)|scripts/|tests/|package(-lock)?\.json$|tsconfig.*\.json$|vitest.*\.ts$|eslint\.config\.mjs$|\.prettierrc|\.fallowrc|Dockerfile$|\.dockerignore$)'; then
    node=true
  fi
  # The full tests check the links of all Markdown too
  if grep -Eq "$documents" <<<"$changed" ||
    { [ "$node" = false ] && grep -Eq '\.md$' <<<"$changed"; }; then
    docs=true
  fi
  # The web UI builds on the contract package
  if matches '^(clients/web/|packages/contract/|package-lock\.json$)'; then
    web=true
  fi
fi

echo "node=$node"
echo "docs=$docs"
echo "web=$web"
echo "results=$results"
