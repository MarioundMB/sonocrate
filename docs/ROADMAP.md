# Roadmap

Das große Ziel, ein eigener Server ohne Navidrome samt Apps, steht in [VISION.md](VISION.md). Hier stehen die kleineren Schritte. Reihenfolge ist ein Vorschlag. Jeder Schritt ist einzeln machbar und endet mit grünen Tests.

## 1. Gegen die echten Dienste prüfen

Bisher lief alles nur gegen `mocks/`. Mit ausgefüllter `.env` durchgehen:

- [ ] Anmelden, abspielen, spulen, Lautstärke, nächster Song
- [ ] Tonqualität auf 192 kbit/s stellen und spulen
- [ ] Cover, Songtexte, Playlists anlegen, füllen und löschen
- [ ] Album eines **neuen** Künstlers anfragen. In Lidarr darf danach nur dieses eine Album überwacht sein
- [ ] Album eines **vorhandenen** Künstlers anfragen
- [ ] Status wechselt über „Lädt herunter“ zu „Verfügbar“
- [ ] Als Nicht-Admin anfragen und als Admin freigeben

## 2. Player

- [x] Überblenden bis 12 Sekunden, sonst Wechsel ohne Pause
- [x] Equalizer mit 6 Bändern und Voreinstellungen, Mono, Lautstärke-Angleichung (ReplayGain)
- [x] Autoplay, Song-Radio, Sleep-Timer, private Sitzung
- [x] Warteschlange per Ziehen sortieren
- [ ] Auf iPhone und Android mit gesperrtem Bildschirm prüfen, mit und ohne Klangkette
- [ ] Automix: Tempo und Tonart erkennen und Übergänge anpassen
- [ ] Auf anderen Geräten weiterhören und fernsteuern (wie Spotify Connect)
- [ ] Gemeinsam hören
- [ ] Warteschlange zwischen Geräten übernehmen (`savePlayQueue`, `getPlayQueue`)

## 3. Bibliothek

- [ ] Playlist umbenennen, beschreiben, Songs per Ziehen sortieren
- [ ] Alben und Künstler nach dem ersten Schwung nachladen, lange Songlisten virtualisieren
- [ ] Sortierung und Suche in der linken Spalte

## 4. Anfragen

- [ ] Benachrichtigung (Web Push), wenn eine Anfrage verfügbar oder abgelehnt ist
- [ ] Lücken auf der Künstlerseite zeigen: Alben, die Lidarr kennt, die aber fehlen
- [ ] Nach fertigem Download einen Scan in Navidrome anstoßen
- [ ] Link von der fertigen Anfrage zum Album

## 5. Offline

- [ ] Alben und Playlists zum Offline-Hören speichern (Cache Storage, mit Anzeige des Platzes)
- [ ] Android-App als Hülle (Capacitor), falls die PWA im Hintergrund nicht zuverlässig genug ist
