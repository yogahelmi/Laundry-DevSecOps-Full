# ==========================================
# STAGE 1: Build Vue 3 + Vite Application
# ==========================================
FROM node:24-alpine AS build

WORKDIR /app

# Install dependencies using the lockfile
COPY package*.json ./
RUN npm ci

# Copy application source code
COPY . .

# Generate production assets
RUN npm run build


# ==========================================
# STAGE 2: Nginx Production Runtime
# ==========================================
# mainline (1.31.x): stable 1.30.6 image ships nginx CVEs fixed only in 1.30.7+
FROM nginxinc/nginx-unprivileged:mainline-alpine AS runtime

# Upgrade operating system packages.
# APK_REFRESH changes on every CI run so this layer is never served from a
# stale build cache (otherwise already-fixed CVEs reappear in the image).
USER root
ARG APK_REFRESH=manual
RUN echo "apk refresh: ${APK_REFRESH}" \
    && apk update \
    && apk upgrade --no-cache \
    && rm -rf /var/cache/apk/*

# Copy Nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY proxy_common.inc /etc/nginx/conf.d/proxy_common.inc

# Copy compiled frontend assets
COPY --from=build --chown=101:101 /app/dist/ /usr/share/nginx/html/

# Run as unprivileged user
USER 101:101

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
