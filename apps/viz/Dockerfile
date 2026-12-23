# The viewer, built to static files
FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# nginx serves them, and passes /api (its WebSocket included) to the server
FROM nginxinc/nginx-unprivileged:stable-alpine-slim
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-server-proxy.conf /etc/nginx/server-proxy.conf
COPY --from=build /src/dist/code-viz/browser /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s \
    CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
