#!/bin/sh
# Baut den Musikordner der Demo: sh build.sh <Zielordner>. Braucht gcc und ffmpeg.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"; out="$1"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
gcc -O3 -ffast-math -o "$work/synth" "$here/synth.c" -lm
seed=100
grep -v '^#' "$here/albums.txt" | while IFS='|' read -r style artist album year genre songs; do
  dir="$out/$artist/$year - $album"
  mkdir -p "$dir"
  cp "$here/covers/$album.jpg" "$dir/cover.jpg"
  n=0
  echo "$songs" | tr ';' '\n' | while read -r title; do
    n=$((n + 1))
    "$work/synth" "$style" $((seed + n)) "$work/a.wav" > /dev/null
    ffmpeg -nostdin -v error -y -i "$work/a.wav" -c:a libmp3lame -b:a 160k -id3v2_version 3 \
      -metadata title="$title" -metadata artist="$artist" -metadata album_artist="$artist" -metadata album="$album" \
      -metadata date="$year" -metadata genre="$genre" -metadata track="$n/4" \
      -metadata copyright="CC0 1.0. Generated for the Sonocrate demo, the artist is fictional." "$dir/0$n - $title.mp3"
    [ ! -f "$here/lyrics/$title.lrc" ] || cp "$here/lyrics/$title.lrc" "$dir/0$n - $title.lrc"
  done
  seed=$((seed + 10))
done
