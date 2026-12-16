#!/usr/bin/env bash
# Gets an official image from Docker Hub, or from a mirror of it when Docker
# Hub refuses: GitHub's runners share its limit on downloads ("429 Too Many
# Requests"). The image gets the name it has on Docker Hub, whichever way.
#
#   pull-image.sh node:22-alpine
set -euo pipefail

image="$1"

for wait in 0 15 45; do
  sleep "$wait"
  for source in docker.io/library mirror.gcr.io/library public.ecr.aws/docker/library; do
    if timeout 120 docker pull -q "$source/$image"; then
      docker tag "$source/$image" "$image"
      echo "Got $image from $source"
      exit 0
    fi
  done
done

echo "::error::Could not get $image from Docker Hub or its mirrors"
exit 1
