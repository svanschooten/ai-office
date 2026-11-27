# The AI.Office daemon. See docs/operations.md.
FROM node:22.22.2-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Only the client: the execution sandbox runs on the host's Docker
FROM docker:28-cli AS docker-cli

FROM node:22.22.2-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY config ./config
COPY positions ./positions
COPY templates ./templates
# The embedding model is downloaded to its cache on first use, as whatever
# user the container runs as
RUN ln -s /app/dist/cli/index.js /usr/local/bin/ai-office \
  && chmod 755 dist/cli/index.js \
  && mkdir -p /data node_modules/@huggingface/transformers/.cache \
  && chown node:node /data \
  && chmod 1777 node_modules/@huggingface/transformers/.cache

ENV AI_OFFICE_HOME=/data NODE_ENV=production
USER node
VOLUME /data
EXPOSE 5300
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s \
  CMD ["ai-office", "status", "--quiet"]
CMD ["node", "dist/server.js"]
