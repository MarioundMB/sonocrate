# Plattenkiste

Eigener Musikserver mit Web-App für PC, Handy und Tablet. Plattenkiste liest deinen Musikordner ein, streamt ihn und schickt Anfragen für fehlende Alben an **Lidarr**.

- Aufbau wie bei Spotify: Bibliothek links, Inhalt in der Mitte, Player unten. Auf dem Handy mit Leiste unten, Mini-Player und Vollbild-Player
- Start, Suche, Alben, Künstler, Playlists, Lieblingssongs, Genres, Warteschlange, mitlaufende Songtexte
- Klang: Überblenden bis 12 Sekunden, Equalizer mit 13 Voreinstellungen, Lautstärke angleichen, Mono, Sleep-Timer, Autoplay, Song-Radio
- Bedienung über Sperrbildschirm und Medientasten, Scrobbling 
- Eigene Nutzer. Playlists, Favoriten und Hörzähler lassen sich aus Navidrome übernehmen
- Live-Umwandlung in MP3 (128 bis 320 kbit/s) für unterwegs und für Formate, die ein Browser nicht kennt
- Anfragen direkt aus der Suche. Admins schicken sofort ab, alle anderen brauchen eine Freigabe

Wohin die Reise geht: [Plan für Server und Apps](docs/VISION.md).

## Auf dem Server starten

```bash
git clone https://github.com/MarioundMB/Plattenkiste.git
cd Plattenkiste
cp .env.example .env      # MUSIC_PATH und LIDARR_API_KEY eintragen
docker compose up -d --build
```

Danach `http://192.168.0.10:4600` öffnen und **gleich** das Admin-Konto anlegen. Bis dahin könnte das jeder im Netz tun, deshalb erst danach öffentlich freigeben.

Der Musikordner muss für alle lesbar sein (`chmod -R a+rX /pfad/zur/musik`), denn der Container läuft ohne Root-Rechte.

`localhost` in der `.env` meint den Container selbst. Nimm die IP des Servers, oder den Containernamen, wenn alle im selben Docker-Netz sind.

**Als App aufs Handy** geht nur über HTTPS, also über einen Reverse Proxy oder Cloudflare. Dann in der `.env` `COOKIE_SECURE=true` und `TRUST_PROXY=true` setzen. Lidarr muss dafür nicht öffentlich erreichbar sein, nur die Plattenkiste.

**Hardware:** Fast egal. Musik umzuwandeln braucht keine Grafikkarte. Ein einzelner Kern mit 2,3 GHz schafft etwa das Hundertfache der Echtzeit, dazu rund 50 MB RAM je Umwandlung. 10.000 Dateien waren im Test in 5 Sekunden eingelesen, von einer Festplatte dauert es länger.

**Lieber mit Navidrome:** `MUSIC_DIR` weglassen und nur `NAVIDROME_URL` setzen. Dann spielt die App dessen Bibliothek.

## Entwickeln

```bash
npm install
npm run dev:eigen  # eigene Bibliothek mit erzeugten Musikdateien, braucht ffmpeg
npm run dev:mock   # wie mit Navidrome, ganz ohne Dateien
```

Dann `http://localhost:5173` öffnen. Bei `dev:eigen` legst du selbst einen Admin an, bei `dev:mock` geht `demo` / `demo` (Admin) oder `gast` / `gast`. Mit echten Diensten: `.env` ausfüllen und `npm run dev`.

| Befehl | Zweck |
| --- | --- |
| `npm test` | Tests für den Server |
| `npm run typecheck` | Typen prüfen |
| `npm run build` | Fertige Version nach `dist/` |

## Weiterbauen mit Claude Code

`CLAUDE.md` erklärt Aufbau und Regeln, [`docs/ROADMAP.md`](docs/ROADMAP.md) enthält die nächsten Schritte. Zum Beispiel:

> Lies docs/ROADMAP.md und setze Schritt 1 um.
