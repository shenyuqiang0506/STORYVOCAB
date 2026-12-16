FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS api
COPY api ./api
COPY shared ./shared
EXPOSE 3000
CMD ["npm", "run", "api"]

FROM deps AS web
COPY web ./web
COPY shared ./shared
COPY tsconfig.json ./
EXPOSE 5173
CMD ["npm", "run", "web"]

FROM web AS web-build
RUN npm run build

FROM nginx:stable-alpine AS web-static
COPY --from=web-build /app/web/dist /usr/share/nginx/html
COPY deploy/preview.nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/web-assets.inc /etc/nginx/web-assets.inc
COPY deploy/web-logs.conf /etc/nginx/conf.d/00-web-logs.conf
COPY --chmod=755 deploy/retain-assets.sh /docker-entrypoint.d/40-retain-assets.sh
COPY --chmod=755 deploy/web-health.sh /usr/local/bin/web-health
HEALTHCHECK --interval=30s --timeout=6s --start-period=10s --start-interval=2s --retries=3 CMD ["web-health"]
