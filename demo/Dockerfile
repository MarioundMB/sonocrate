# Fertiger Demo-Server samt Musik: `docker run -p 4601:4600 marioundmb/sonocrate:demo`
# Die Musik errechnet synth.c beim Bauen, deshalb liegen keine Tondateien im Repo.
ARG BASE=ghcr.io/marioundmb/sonocrate:latest
FROM --platform=$BUILDPLATFORM alpine:3 AS music
RUN apk add --no-cache gcc musl-dev ffmpeg
COPY . /demo
RUN sh /demo/build.sh /music

FROM ${BASE}
COPY --from=music /music /music
# TRUST_PROXY: Ohne die echte Adresse der Besucher würden acht falsche Passwörter alle aussperren.
ENV DEMO=true MUSIC_DIR=/music ONLINE=false SCAN_MINUTES=0 TRUST_PROXY=true
