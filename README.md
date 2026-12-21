# Plattenkiste

Musik-App für den Browser und das Handy (PWA). Sie spielt die Bibliothek aus **Navidrome** und schickt Anfragen für fehlende Alben an **Lidarr**.

- Aufbau wie bei Spotify: Bibliothek links, Inhalt in der Mitte, Player unten. Auf dem Handy mit Leiste unten, Mini-Player und Vollbild-Player
- Start, Suche, Alben, Künstler, Playlists, Lieblingssongs, Genres, Warteschlange, mitlaufende Songtexte
- Klang: Überblenden bis 12 Sekunden, Equalizer mit 13 Voreinstellungen, Lautstärke angleichen, Mono, Sleep-Timer, Autoplay, Song-Radio
- Bedienung über Sperrbildschirm und Medientasten, Scrobbling über Navidrome
- Anmeldung mit dem Navidrome-Konto. Der Lidarr-Key bleibt auf dem Server
- Anfragen direkt aus der Suche. Admins schicken sofort ab, alle anderen brauchen eine Freigabe

Wohin die Reise geht: [ein eigener Musikserver ohne Navidrome, mit Apps](docs/VISION.md).

## Auf dem Server starten

```bash
git clone https://github.com/MarioundMB/Plattenkiste.git
cd Plattenkiste
cp .env.example .env      # Adressen und LIDARR_API_KEY eintragen
docker compose up -d --build
```

Danach läuft die App auf `http://192.168.0.10:4600`.

`localhost` in der `.env` meint den Container selbst. Nimm die IP des Servers, oder den Containernamen, wenn alle im selben Docker-Netz sind.

**Als App aufs Handy** geht nur über HTTPS, also über einen Reverse Proxy oder Cloudflare. Dann in der `.env` `COOKIE_SECURE=true` und `TRUST_PROXY=true` setzen. Navidrome und Lidarr müssen dafür nicht öffentlich erreichbar sein, nur die Plattenkiste.

## Entwickeln

```bash
npm install
npm run dev:mock   # erfundene Musik, kein echter Server nötig
```

Dann `http://localhost:5173` öffnen und mit `demo` / `demo` (Admin) oder `gast` / `gast` anmelden. Mit echten Diensten: `.env` ausfüllen und `npm run dev`.

| Befehl | Zweck |
| --- | --- |
| `npm test` | Tests für den Server |
| `npm run typecheck` | Typen prüfen |
| `npm run build` | Fertige Version nach `dist/` |

## Weiterbauen mit Claude Code

`CLAUDE.md` erklärt Aufbau und Regeln, [`docs/ROADMAP.md`](docs/ROADMAP.md) enthält die nächsten Schritte. Zum Beispiel:

> Lies docs/ROADMAP.md und setze Schritt 1 um.
