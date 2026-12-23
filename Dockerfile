# Alles in node_modules ist reines JavaScript. Deshalb reicht ein Bau auf der eigenen Architektur, auch für ARM.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# npm und yarn braucht nur der Bau. Im fertigen Image wären sie bloß eine Angriffsfläche mehr.
FROM node:24-alpine AS runtime
# ffmpeg wandelt Musik beim Abspielen um und verkleinert Cover.
RUN apk upgrade --no-cache && apk add --no-cache ffmpeg \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn* \
  && mkdir /data && chown node:node /data

# Alles in eine Schicht, sonst steckt das Gelöschte weiter in den Schichten darunter.
FROM scratch
COPY --from=runtime / /
WORKDIR /app
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin NODE_ENV=production DATA_DIR=/data PORT=4600
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE docs/DRITTSOFTWARE.md ./
USER node
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:4600/api/health || exit 1
CMD ["node", "dist/server/index.js"]
