# Vision

Plattenkiste ist ein eigener Musikserver mit Apps, so wie Jellyfin für Filme. Der Server (A und B) steht, als Nächstes kommen die Apps (C).

```
                 ┌──────────── Plattenkiste-Server (Docker) ────────────┐
Musikordner ───> │ Scanner ─> Bibliothek (SQLite) ─> API ─> Web-App      │ <── Browser
Lidarr <───────> │ Anfragen        Streaming / ffmpeg                    │ <── Android-App, iOS-App
                 └──────────────────────────────────────────────────────┘
                                                                  Adresse gibt jeder selbst ein
```

## Grundsätze

- **Ein Container, ein Ordner.** Musikordner einbinden, starten, Admin anlegen, fertig.
- **Kein Server ist fest eingebaut.** Die Apps fragen beim ersten Start nach der Adresse und merken sich mehrere Server.
- **Eine Oberfläche.** Web, Android und iOS nutzen denselben Code aus `web/`.
- **Nur lesen.** Der Musikordner wird schreibgeschützt eingebunden. Dateien verändert Plattenkiste nie.
- **Umstieg ohne Verlust.** Playlists, Favoriten und Hörzähler lassen sich aus Navidrome übernehmen.

## Warum das gut passt

Die Oberfläche spricht nur mit `/api`. Dahinter steht die Schnittstelle `Source`, entweder mit der eigenen Bibliothek oder mit Navidrome.

## Etappen

### A. Bibliothek und Streaming
- [x] Schnittstelle `Source` aus `navidrome.ts` herausziehen, `MUSIC_DIR` gesetzt heißt eigene Bibliothek
- [x] Scanner: Tags lesen (Paket `music-metadata`), Cover und Songtexte aus Datei und Ordner, nur Geändertes neu einlesen
- [x] SQLite: Künstler, Alben, Songs, Genres, Suche ohne Akzente
- [x] Original ausliefern mit Range, umwandeln mit `ffmpeg` samt `timeOffset`
- [x] Cover verkleinern und zwischenspeichern

### B. Nutzer und persönliche Daten
- [x] Einrichtung beim ersten Start, Nutzerverwaltung, Passwörter mit `scrypt`
- [x] Favoriten, Playlists, Verlauf, Zähler, „Zuletzt gehört“
- [x] Ähnliche Songs für Radio und Autoplay: erst nach Genre, Jahr und Künstler
- [x] Import aus Navidrome über die vorhandenen Lesezugriffe
- [ ] Lautheit selbst messen, wenn ReplayGain in den Dateien fehlt
- [ ] Künstlerbilder und Biografien, optional über Last.fm oder MusicBrainz
- [ ] Neue Dateien sofort bemerken statt alle 15 Minuten, vor allem nach einem Lidarr-Download
- [ ] Playlists teilen (die Datenbank kann es schon, der Knopf fehlt)

### C. Apps
- [ ] Anmeldung per Token zusätzlich zum Cookie, je Gerät widerrufbar
- [ ] Serveradresse einstellbar: `api.ts` und alle Medien-URLs laufen über eine Basisadresse
- [ ] Capacitor-Projekt für Android, danach iOS. Startbildschirm „Mit Server verbinden“, mehrere Server
- [ ] Wiedergabe im Hintergrund über den Mediendienst des Systems, Sperrbildschirm, Kopfhörertasten
- [ ] Tablet-Ansicht im Querformat, Offline-Speicher
- [ ] Android Auto, später CarPlay

### D. Offen für andere Apps
- [ ] Optional: Subsonic-kompatible API, damit auch Symfonium und andere Clients funktionieren

## Offene Fragen

- iOS braucht zum Bauen einen Mac und für den App Store ein Entwicklerkonto. Bis dahin ist auf dem iPhone die Web-App der Weg.
- Android erlaubt unverschlüsselte Verbindungen (`http://192.168…`) nur mit Ausnahme. Für unterwegs ist HTTPS Pflicht.
