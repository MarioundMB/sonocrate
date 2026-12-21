# Software anderer im Docker-Image

- **ffmpeg** (GPL-2.0-or-later) kommt unverändert aus dem Paket von Alpine Linux. Quellcode und Bauanleitung: https://gitlab.alpinelinux.org/alpine/aports unter `community/ffmpeg`, Original: https://ffmpeg.org. Sonocrate ruft es als eigenes Programm auf.
- **Alpine Linux** und seine Pakete: Lizenzen und Quellen unter https://pkgs.alpinelinux.org. Die installierten Pakete zeigt `apk info -L`.
- **Node.js** (MIT und weitere): https://github.com/nodejs/node/blob/main/LICENSE
- **npm-Pakete** (MIT, ISC, BSD-3-Clause, BlueOak-1.0.0): Die Lizenztexte liegen im Image unter `/app/node_modules/<paket>`.
- **Schrift Figtree** (OFL-1.1): `/app/node_modules/@fontsource-variable/figtree/LICENSE`
