# Public entry point of a deployment: serves the built frontend and forwards /api to the private API.
# Everything except /healthz asks for a password, because the application has no accounts yet (D-8).
FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM caddy:2-alpine
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY infra/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh
COPY --from=build /src/dist /srv
CMD ["sh", "/usr/local/bin/web-entrypoint.sh"]
