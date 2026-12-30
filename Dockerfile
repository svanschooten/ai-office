# The AI.Office daemon. See docs/operations.md.
FROM node:22.22.2-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/tsconfig.json packages/core/
COPY packages/contract/package.json packages/contract/tsconfig.json packages/contract/
COPY packages/daemon/package.json packages/daemon/tsconfig.json packages/daemon/
COPY packages/cli/package.json packages/cli/tsconfig.json packages/cli/
# The lockfile names every workspace, so npm ci needs the web UI's
# package.json, and the CLI depends on it. The web UI is hosted on its own,
# not in this image: its dependencies, all for its build, are pruned, and its
# links removed
COPY clients/web/package.json clients/web/
# Without the files for NVIDIA cards, 272 MB that the office doesn't use
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci
COPY packages ./packages
RUN npm run build && npm prune --omit=dev \
  && rm -f node_modules/@svanschooten/ai-office-web node_modules/.bin/ai-office-web

# Only the client: the execution sandbox runs on the host's Docker
FROM docker:28-cli AS docker-cli

FROM node:22.22.2-bookworm-slim
# nftables sets the rules of a sandbox that may reach the internet only
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git nftables \
  && rm -rf /var/lib/apt/lists/*
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
# node_modules links the workspace packages to packages/*, so these stay
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/contract/dist ./packages/contract/dist
COPY --from=build /app/packages/daemon/dist ./packages/daemon/dist
COPY --from=build /app/packages/cli/dist ./packages/cli/dist
COPY package.json ./
COPY packages/core/package.json packages/core/
COPY packages/contract/package.json packages/contract/
COPY packages/daemon/package.json packages/daemon/
COPY packages/cli/package.json packages/cli/
COPY packages/cli/benchmark ./packages/cli/benchmark
COPY packages/core/benchmarks ./packages/core/benchmarks
COPY packages/core/config ./packages/core/config
COPY packages/core/positions ./packages/core/positions
COPY packages/core/playbooks ./packages/core/playbooks
COPY packages/core/templates ./packages/core/templates
# The embedding model is downloaded to its cache on first use, as whatever
# user the container runs as
RUN ln -s /app/packages/cli/dist/index.js /usr/local/bin/ai-office \
  && chmod 755 packages/cli/dist/index.js \
  && mkdir -p /data node_modules/@huggingface/transformers/.cache \
  && chown node:node /data \
  && chmod 1777 node_modules/@huggingface/transformers/.cache

ENV AI_OFFICE_HOME=/data NODE_ENV=production
USER node
VOLUME /data
EXPOSE 5300
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s \
  CMD ["ai-office", "status", "--quiet"]
CMD ["node", "packages/daemon/dist/server.js"]
