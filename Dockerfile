# Alles in node_modules ist reines JavaScript. Deshalb reicht ein Bau auf der eigenen Architektur, auch für ARM.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=4600
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE docs/DRITTSOFTWARE.md ./
# ffmpeg wandelt Musik beim Abspielen um und verkleinert Cover.
RUN apk add --no-cache ffmpeg && mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:4600/api/health || exit 1
CMD ["node", "dist/server/index.js"]
