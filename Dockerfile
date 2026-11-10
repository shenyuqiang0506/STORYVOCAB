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
