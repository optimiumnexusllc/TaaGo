# Back-office : image unique pour tous les environnements.
# L'URL de l'API est fournie au démarrage (variable API_URL), pas à la construction.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.29-alpine
ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="taago-admin" \
      org.opencontainers.image.description="Back-office TaaGo" \
      org.opencontainers.image.version=$APP_VERSION
ENV APP_VERSION=$APP_VERSION
# correctifs de sécurité du système (OpenSSL, Brotli…) à chaque construction
RUN apk upgrade --no-cache
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.d/40-app-config.sh /docker-entrypoint.d/40-app-config.sh
RUN chmod +x /docker-entrypoint.d/40-app-config.sh && chown nginx /usr/share/nginx/html /usr/share/nginx/html/config.js
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
