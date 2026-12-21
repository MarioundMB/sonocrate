# Vision: Plattenkiste ohne Navidrome

Plattenkiste wird ein eigener Musikserver, so wie Jellyfin für Filme. Navidrome ist danach nicht mehr nötig.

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

Die Oberfläche spricht schon heute nur mit `/api` und nie direkt mit Navidrome. `server/navidrome.ts` ist damit eine austauschbare Quelle. Die eigene Bibliothek kommt als zweite Quelle mit denselben Antworten daneben, die Oberfläche merkt keinen Unterschied. Navidrome bleibt als Option, bis die eigene alles kann.

## Etappen

### A. Bibliothek und Streaming
- [ ] Schnittstelle `Source` aus `navidrome.ts` herausziehen, Auswahl über `SOURCE=navidrome|eigen`
- [ ] Scanner: Tags lesen (Paket `music-metadata`), Cover und Songtexte aus Datei und Ordner, nur Geändertes neu einlesen
- [ ] SQLite: Künstler, Alben, Songs, Genres, Volltextsuche (FTS5)
- [ ] Original ausliefern mit Range, umwandeln mit `ffmpeg` samt `timeOffset`
- [ ] Cover verkleinern und zwischenspeichern

### B. Nutzer und persönliche Daten
- [ ] Einrichtung beim ersten Start, Nutzerverwaltung, Passwörter mit `scrypt`
- [ ] Favoriten, Playlists, Verlauf, Zähler, „Zuletzt gehört“
- [ ] Ähnliche Songs für Radio und Autoplay: erst nach Genre, Jahr und Künstler, später optional Last.fm
- [ ] Import aus Navidrome über die vorhandenen Lesezugriffe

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
