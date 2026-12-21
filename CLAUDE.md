# Plattenkiste

Musik-App (PWA) für Navidrome mit Anfragen an Lidarr. Ziel ist ein eigener Musikserver ohne Navidrome mit Apps, siehe `docs/VISION.md`. Eigentümer: Lukas. Antworten und Oberfläche auf Deutsch, Code-Bezeichner auf Englisch, Kommentare auf Deutsch.

## Befehle

- `npm run dev:mock`: Mocks, Server und Vite zusammen. Login `demo`/`demo` (Admin) oder `gast`/`gast`. Standard beim Entwickeln.
- `npm run dev`: dasselbe gegen die echten Dienste aus `.env`
- `npm test`, `npm run typecheck`, `npm run build`

Vor jedem Commit müssen alle drei letzten durchlaufen.

## Aufbau

```
Browser ──/api──> server (Fastify) ──/rest──> Navidrome
                         └──────/api/v1─────> Lidarr
```

- `server/app.ts`: alle Routen. `navidrome.ts` und `lidarr.ts`: Clients. `session.ts`: verschlüsseltes Cookie. `store.ts`: Anfragen in SQLite (`node:sqlite`)
- `web/src/lib/audio.ts`: zwei Decks und die Klangkette (Angleichung, Blende, EQ, Mono). `player.ts`: Warteschlange und Steuerung. Nur diese beiden fassen Audio-Elemente an
- `web/src/lib/settings.ts`: Klang- und Anzeigeeinstellungen je Gerät. `motion.ts`: fliegende Cover, Wischgesten, Bass-Puls
- `web/src/lib/api.ts`: Typen und Aufrufe. `queries.ts`: alle React-Query-Hooks. `ui.ts`: Menü, Toasts, Herzen
- `web/src/pages/`, `web/src/components/`: Oberfläche. `styles.css`: ein Stylesheet, Farben als Variablen oben
- `mocks/`: nachgebautes Navidrome und Lidarr für Entwicklung und Tests

## Regeln

- **Keine Zugangsdaten im Browser.** Lidarr-Key, Subsonic-Token und Salt bleiben auf dem Server. Der Browser spricht nur mit `/api`.
- **Neue Subsonic-Aufrufe freigeben:** in `navidrome.ts` unter `READ` oder `WRITE` eintragen. Alles Schreibende läuft per POST, sonst kann ein fremder Link es auslösen.
- **Rechte auf dem Server prüfen** (`requireUser`, `requireAdmin`). Einen Knopf auszublenden reicht nicht.
- Von Lidarr-Anfragen kommt nur `kind` und die MusicBrainz-ID aus dem Browser. Alles Weitere holt der Server frisch bei Lidarr.
- Eine Album-Anfrage darf nie die ganze Diskografie auslösen (`addOptions.monitor: 'none'`).
- Neuer Endpunkt heißt: Mock ergänzen und Test schreiben.
- Neue Pakete nur, wenn es ohne deutlich aufwendiger wäre.

## Gestaltung

- Aufbau und Bedienung wie bei Spotify, aber eigener Name, eigenes Logo, eigene Akzentfarbe. Keine Logos, Icons, Schriften oder Bilder von Spotify einbauen.
- Akzentfarbe nur für Abspielen, aktive Zustände und Freigaben.
- Handy zuerst prüfen (390 px), dann 900 px und 1440 px. Umbruch bei 760 px. Tippflächen auf dem Handy mindestens 40 px.
- Jede Ansicht braucht Lade-, Fehler- und Leerzustand (`Loading`, `ErrorNote`, `Empty`).
- Texte kurz und in Du-Form.

## Bewegung

- Drei Kurven für alles: `--ease` zum Ankommen, `--spring` für Antippen, `linear` nur für Dauerläufer. Alle `@keyframes` stehen im Abschnitt „Bewegung“ in `styles.css`.
- Nur `transform`, `opacity`, `translate`, `scale` animieren. Nichts, was das Layout neu berechnet.
- Leitmotiv ist die Schallplatte: Sie rutscht aus der Hülle (`Record`), die Platten im Logo tanzen. Neue Ideen sollen dazu passen.
- Jede Bewegung muss bei „Animationen aus“ und bei „Bewegung reduzieren“ im System stillstehen. In JS vorher `calm()` fragen.

## Stolperfallen

- Die Klangkette entsteht erst, wenn Blende, EQ, Angleichung oder Mono an sind. Danach bleibt sie bis zum Neuladen. Auf dem iPhone kann die Musik mit Klangkette bei gesperrtem Bildschirm stoppen. Das ist noch nicht auf einem echten Gerät geprüft.
- Während einer Blende laufen zwei Elemente. Wer springt, spult oder pausiert, muss vorher `settle()` rufen.

- Umgewandelte Streams (Tonqualität unter „Original“) kann man nicht per Range spulen. `player.ts` lädt sie mit `timeOffset` neu, die angezeigte Zeit ist `offset + currentTime`.
- Navidrome meldet Fehler mit HTTP 200 und JSON, auch bei `stream`. Der Proxy macht daraus echte Statuscodes.
- Klassennamen in `styles.css` gelten überall. Vor einem neuen Namen kurz suchen, ob es ihn schon gibt.
- Service Worker und Installation funktionieren nur über HTTPS oder auf `localhost`.
- Navidrome und Lidarr wurden bisher nur gegen die Mocks getestet. Weicht der echte Dienst ab, zuerst den Mock angleichen, dann den Code.
