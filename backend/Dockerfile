FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="taago-api" \
      org.opencontainers.image.description="API TaaGo (NestJS)" \
      org.opencontainers.image.version=$APP_VERSION
ENV NODE_ENV=production APP_VERSION=$APP_VERSION UPLOAD_DIR=/data/uploads
# correctifs de sécurité du système ; npm/yarn retirés (inutiles à l'exécution, surface d'attaque en moins)
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data/uploads && chown -R node /data
USER node
EXPOSE 3000
# start-period : laisse le temps aux migrations de s'exécuter au premier démarrage
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 CMD wget -qO- http://127.0.0.1:3000/health/ready || exit 1
CMD ["node", "dist/main.js"]
