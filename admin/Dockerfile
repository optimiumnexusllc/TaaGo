# Back-office : image unique pour tous les environnements.
# L'URL de l'API est fournie au démarrage (variable API_URL), pas à la construction.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# nginx du dépôt Alpine (correctifs de sécurité publiés plus vite que l'image officielle)
FROM alpine:3.25
ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="taago-admin" \
      org.opencontainers.image.description="Back-office TaaGo" \
      org.opencontainers.image.version=$APP_VERSION
ENV APP_VERSION=$APP_VERSION
RUN apk upgrade --no-cache && apk add --no-cache nginx \
 && mkdir -p /run/nginx /usr/share/nginx/html \
 && ln -sf /dev/stdout /var/log/nginx/access.log && ln -sf /dev/stderr /var/log/nginx/error.log \
 && rm -f /etc/nginx/http.d/default.conf
COPY nginx.conf /etc/nginx/http.d/taago.conf
COPY securite-headers.conf /etc/nginx/securite-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY docker-entrypoint.d/40-app-config.sh /usr/local/bin/app-config.sh
RUN chmod +x /usr/local/bin/app-config.sh && nginx -t
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
STOPSIGNAL SIGQUIT
# écrit config.js à partir des variables d'environnement, puis lance nginx au premier plan
CMD ["/bin/sh", "-c", "/usr/local/bin/app-config.sh && exec nginx -g 'daemon off;'"]
