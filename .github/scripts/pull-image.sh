#!/usr/bin/env bash
# Gets an image from Docker Hub, or from a mirror of it when Docker Hub
# refuses: GitHub's runners share its limit on downloads ("429 Too Many
# Requests"). Whichever way, it is then known by the given name.
#
#   pull-image.sh library/node:22-alpine node:22-alpine
#   pull-image.sh semgrep/semgrep:1.2.3@sha256:... semgrep
#
# A digest holds for the mirrors too: they can't give another image.
set -euo pipefail

image="$1"
name="$2"

for wait in 0 15 45; do
  sleep "$wait"
  # Amazon's has the official images only
  for source in docker.io mirror.gcr.io public.ecr.aws/docker; do
    if timeout 180 docker pull -q "$source/$image"; then
      docker tag "$source/$image" "$name"
      echo "Got $name from $source"
      exit 0
    fi
  done
done

echo "::error::Could not get $image from Docker Hub or its mirrors"
exit 1
