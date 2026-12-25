# One image per app: docker build --build-arg APP=piolet -t piolet .   (or APP=doctor)
FROM node:24-alpine AS build
ARG APP
RUN npm install -g pnpm@12.16.1
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/${APP} ./apps/${APP}
RUN pnpm install --frozen-lockfile --filter "@agents/${APP}..." \
 && pnpm --filter "@agents/${APP}..." build \
 && pnpm --filter "@agents/${APP}" deploy --prod --legacy /out \
 && cp -r apps/${APP}/dist apps/${APP}/prisma apps/${APP}/prisma.config.ts /out/ \
 && if [ -d apps/${APP}/fixtures ]; then cp -r apps/${APP}/fixtures /out/; fi

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
# Cloud Run sets PORT. Migrations run as a separate job (prisma migrate deploy), not at start.
CMD ["node", "dist/main.js"]
