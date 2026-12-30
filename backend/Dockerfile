# Stage 1: every package, installed once. It depends on the package files alone, so a schema or
# code change reuses it. The npm cache lives outside the image and is reused by the next build.
FROM node:26-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts

# Stage 2: the same packages without the development ones, for the runtime image. Also depends on
# the package files alone, so the large node_modules layer only changes when packages change and a
# code-only deploy sends just the small dist layer.
FROM deps AS prod-deps
RUN npm prune --omit=dev --ignore-scripts

# Stage 3: build
FROM deps AS builder
COPY prisma.config.ts ./
COPY prisma ./prisma/
RUN npx prisma generate

COPY tsconfig*.json nest-cli.json ./
COPY src ./src/
# Compile only: the type check runs in lint and CI, and it is the slowest part of the build.
RUN npx tsc -p tsconfig.build.json --noCheck --incremental false

# Stage 4: runtime
FROM node:26-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5010
RUN apk add --no-cache openssl

# prisma and dotenv are production dependencies: the entrypoint runs "prisma migrate deploy"
COPY package*.json ./
COPY --from=prod-deps /app/node_modules ./node_modules

COPY prisma.config.ts ./
COPY prisma ./prisma/
RUN npx prisma generate

COPY --from=builder /app/dist ./dist
# Noto Sans Ethiopic, for Ge'ez text in PDF reports (SIL Open Font License, see OFL.txt).
COPY assets ./assets/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# The app only writes uploaded files. Changing the owner of all of /app would copy every package
# into a new layer (about 500 MB), so only the uploads folder belongs to the node user.
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p uploads && chown node:node uploads

ARG APP_VERSION=0.1.0
ARG APP_COMMIT=dev
ENV APP_VERSION=$APP_VERSION \
    APP_COMMIT=$APP_COMMIT

USER node
EXPOSE 5010

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5010) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["docker-entrypoint.sh"]
# telemetry.js is loaded first; it does nothing unless OTEL_EXPORTER_OTLP_ENDPOINT is set.
CMD ["node", "--import", "./dist/telemetry.js", "dist/main.js"]
