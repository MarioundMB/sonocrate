# Roadmap

Reihenfolge ist ein Vorschlag. Jeder Schritt ist einzeln machbar und endet mit grünen Tests.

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

- [ ] Nahtlose Übergänge: nächsten Song in einem zweiten Audio-Element vorladen
- [ ] ReplayGain (Werte stehen in der OpenSubsonic-Antwort)
- [ ] Autoplay: am Ende der Warteschlange ähnliche Songs anhängen (`getSimilarSongs2`)
- [ ] Warteschlange per Ziehen sortieren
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
