# Sonocrate

Eigener Musikserver mit Web-App (PWA) und Anfragen an Lidarr. Navidrome geht weiterhin als Quelle. Der Plan samt Apps steht in `docs/VISION.md`. Eigentümer: Lukas. Lizenz: AGPL-3.0-only, neue Pakete müssen dazu passen, der Quellcode-Link in den Einstellungen bleibt. Antworten auf Deutsch, Oberfläche in neun Sprachen, Code-Bezeichner auf Englisch, Kommentare auf Deutsch.

## Befehle

- `npm run dev:eigen`: eigene Bibliothek mit erzeugten Musikdateien. Braucht `ffmpeg`. Admin beim ersten Öffnen selbst anlegen
- `npm run dev:mock`: Mocks, Server und Vite zusammen. Login `demo`/`demo` (Admin) oder `gast`/`gast`. Standard beim Entwickeln.
- `npm run dev`: dasselbe gegen die echten Dienste aus `.env`
- `npm test`, `npm run typecheck`, `npm run build`

- `npm run build:app`: Oberfläche für die Handy-App bauen und nach `android/` kopieren. Braucht Node 24. Die APK baut GitHub Actions
- `npm run build:linux`: Texte und Icons der Linux-App neu erzeugen, nach jeder Änderung an `linux/qml` oder `web/src/lang`

Vor jedem Commit müssen alle drei letzten durchlaufen.

## Aufbau

```
Browser ──/api──> server (Fastify) ──Source──┬─> eigene Bibliothek (server/library)
                         │                   └─> Navidrome
                         └──────/api/v1────────> Lidarr
```

- `server/source.ts`: Schnittstelle beider Musikquellen. Beide antworten in Subsonic-Form, die Oberfläche kennt den Unterschied nicht
- `server/library/`: `scanner.ts` (Dateien und Tags), `db.ts` (SQLite), `folders.ts` (Musikordner, in der App gewählt. `MUSIC_DIR` ist nur ein Startwert), `library.ts` (Antworten), `media.ts` (Streaming, ffmpeg, Cover), `users.ts`, `import.ts` (Übernahme aus Navidrome)
- `server/app.ts`: alle Routen. `navidrome.ts` und `lidarr.ts`: Clients. `session.ts`: verschlüsseltes Cookie. `store.ts`: Anfragen in SQLite (`node:sqlite`)
- `server/musicbrainz.ts`: Künstler- und Albumseiten vor der Anfrage (`/api/discover`). Höchstens eine Abfrage je Sekunde, sonst sperrt MusicBrainz alle, deshalb Warteschlange und 14 Tage Zwischenspeicher. `scripts/musicbrainz-live.ts` prüft gegen den echten Dienst, auf GitHub im Ablauf „MusicBrainz live“, dort auch mit eigener Songliste
- `server/deezer.ts`: zweite Datenbank für alles, was MusicBrainz nicht kennt (Regionales, etwa Rumänisches). IDs tragen „dz-“ davor und gehen nie an Lidarr. `/api/discover/match` sucht das passende Album bei MusicBrainz, erst mit dessen ID wird angefragt. Hat Lidarr das Plugin Tubifarry mit Deezer und MetaMix (`knowsDeezer()`), geht das Album sonst als „123@deezer“ direkt hin (`addFromDeezer()`). Bisher nur gegen den Mock getestet. Künstlerseiten und Sammelanfragen legen beide zusammen (`everything()` in `app.ts`), aber nur, wenn mindestens eine Veröffentlichung übereinstimmt. Eine Anfrage mit „dz-“ löst der Server selbst auf, 422 heißt: Lidarr kennt es nicht
- `server/library/online.ts`: ergänzt fehlende Cover, Künstlerbilder und Songtexte. `server/web-sources.ts`: die Abfragen dazu. In Tests immer `ONLINE=false` oder eigene Quellen
- `server/library/chosen.ts`: von Hand gewählte und automatisch berichtigte Bilder, liegen in `data/bilder/gewaehlt` und gehen vor. Cover-IDs bekommen dann `~<Stand>` angehängt, damit der Browser neu lädt, `~0` ist immer das Original. `coverArt` deshalb nur über `chosen.coverId()` ausgeben
- `server/library/names.ts`: Künstler mit mehreren Namen. `resolve()` beim Gruppieren im Scanner, `shown()` für Anzeigen, `all()` für Suchen bei anderen Diensten. Album-IDs entstehen weiter aus dem Namen in der Datei, damit Favoriten und Cover das Zusammenlegen überleben. `chosen()` ist die Zuordnung von Hand zu MusicBrainz oder Deezer und geht vor jeder automatischen
- `server/library/credits.ts`: Mitwirkende. `lineOf()` führt Datei und Datenbank zusammen, `rebuild()` im Scanner schreibt daraus `song_artists` (alle Künstler je Song, `shown = 0`: steht schon im Titel). Nachgeschlagen wird im Hintergrund, zuerst bei MusicBrainz (`credits()`), dann bei Deezer (nur Künstler). Producer stehen nur unter „Mitwirkende“, außer sie sind offiziell als Künstler genannt. `songs.artist` und `artistId` bleiben, was in der Datei steht. Alle hinter den Kulissen stehen in `song_people` und haben eine Künstlerseite mit `albumCount = 0`. In der Oberfläche öffnet `ArtistLink` bei mehreren Künstlern die Auswahl (`PeoplePicker`)
- `server/library/inbox.ts`: räumt fertige Downloads in den Musikordner ein. Wartet, bis ein Ordner ruht, überspringt Vorhandenes und merkt sich jede Datei in `inbox_files`. Vorhandenes erkennt `twin()` am Inhalt, am Ton oder an den Angaben. Fehlt der Künstler, rät `guess.ts` aus Ordner- und Dateiname
- `server/playlist-file.ts` liest exportierte Playlists, `server/library/transfers.ts` gleicht sie ab und setzt später angekommene Songs an ihren Platz. Sammelanfragen laufen nacheinander im Hintergrund. Kennt MusicBrainz einen Song nicht, wird immer Deezer gefragt. Kann Lidarr das Album trotzdem nicht laden, steht es in `transfer_songs.deezer`
- `web/src/lib/cover-art.ts`: zeichnet Playlist-Bilder auf dem Gerät, `PlaylistCover.tsx` ist der Editor dazu. Gespeichert wird über `chosen.ts` mit der Playlist-ID, das darf jeder Besitzer
- `web/src/lib/audio.ts`: zwei Decks und die Klangkette (Angleichung, Blende, EQ, Mono). `player.ts`: Warteschlange und Steuerung. Nur diese beiden fassen Audio-Elemente an
- `web/src/lib/quality.ts`: Tonqualität „Automatisch“. `measure()` in `player.ts` misst vor jedem Songwechsel mit einem Probestück (`buffered` taugt dafür nicht, Chrome zeigt immer nur 1,5 s). Die Wiedergabe geht beim Stocken im laufenden Song tiefer und erst beim nächsten Song wieder höher
- `CrashLog.java`: Grund des letzten Absturzes, steht in der App unter Einstellungen. `MainActivity` baut die Oberfläche neu auf, wenn ihr Prozess wegbricht
- `web/src/lib/settings.ts`: Klang- und Anzeigeeinstellungen je Gerät. `motion.ts`: fliegende Cover, Wischgesten, Bass-Puls
- `web/src/lib/i18n.ts`: Sprachen. Jeder sichtbare Text läuft durch `tr('Deutscher Text {0}', wert)`, der deutsche Text ist der Schlüssel, die Übersetzungen stehen in `web/src/lang/`, je Sprache eine Datei, geladen wird nur die eigene. Neuer Text heißt: in alle Dateien eintragen. Bei Polnisch und Rumänisch trennt `||` die Form für wenige von der für viele. Welche Sprachen es gibt, steht in `languages.ts`, das prüft auch der Server. Android selbst zeigt nur, was in `Words.java` steht. Der Server antwortet immer deutsch, `trServer()` übersetzt in `api.ts`. `tests/i18n.test.ts` meldet fehlende Übersetzungen. Beim Wechsel lädt die Seite neu, deshalb darf `tr()` auch in Konstanten stehen
- `web/src/pages/Settings.tsx`: Einstellungen als Liste von Bereichen (`/einstellungen/:section?`), erreichbar über das Profilbild. Ab 800 px Fläche steht der Bereich daneben. Neue Einstellungen in den passenden Bereich, `DownloadSettings` steht in `Downloads.tsx`. `ConnectionSwitch.tsx`: Schalter Online/Offline mit den Kabeln
- `web/src/pages/Setup.tsx`: Einrichtung nach dem ersten Start (`/einrichtung`), solange `wizard` in `/api/me` steht. Benutzt dieselben Karten wie die Server-Seite. Schritt 1, das Konto, steht in `Login.tsx`
- `server/library/invites.ts`: Einladungen. In der Datenbank steht nur der Abdruck des Tokens, jede gilt einmal, sieben Tage und nur solange der Einladende Admin ist. `use()` muss in derselben Transaktion laufen wie das Anlegen des Kontos. `web/src/lib/invite.ts`: Link `/einladung#<Token>` und `sonocrate://einladung` für die App, `web/src/pages/Invite.tsx` die Seite dazu. Sie spricht nur mit dem Server aus der Einladung und schickt nie eine vorhandene Anmeldung mit. `server/app-file.ts`: die APK, die ein Admin für Eingeladene ablegt
- `server/library/profiles.ts`: Anzeigename und Profilbild. Das Bild liegt in `chosen` unter `us-<Abdruck>` und kommt wie ein Cover. `server/jellyfin.ts`: Jeder verbindet sein eigenes Jellyfin-Konto (Quick Connect oder Passwort), die Adresse legt nur ein Admin fest. Gespeichert wird nur das Token, verschlüsselt. `pending` heißt: Das Bild muss noch hin. Geht es Jellyfin gerade schlecht, darf Sonocrate nie darauf warten. Bisher nur gegen `mocks/jellyfin.ts` getestet, der nach dem Quellcode von 10.11 gebaut ist
- `web/src/lib/api.ts`: Typen und Aufrufe. `queries.ts`: alle React-Query-Hooks. `ui.ts`: Menü, Toasts, Herzen
- `web/src/lib/offline.ts`: Downloads in IndexedDB (Listen, Musik, Cover), Warteschlange und Abgleich. `net.ts`: ob der Server zu erreichen ist (`isOffline()`). Offline laden `fetchAlbum`, `fetchPlaylist` und `fetchStarred` aus den Downloads, `player.ts` überspringt alles andere. Decks warten bei lokalen Songs auf `deck.ready`
- `web/src/lib/cache.ts`: Zwischenspeicher für gehörte und folgende Songs (eigene IndexedDB, am längsten nicht Gehörtes geht zuerst, Regeln in `cache-rules.ts`). Das Vorausladen steht in `player.ts`: unterwegs nur der nächste Song kurz vor Schluss, im WLAN drei und der laufende. Downloads gehen immer vor
- `web/src/lib/live.ts`: hält eine Verbindung zu `/api/events` und lädt Ansichten neu, sobald sich `library.version` ändert (`touch()`)
- `server/devices.ts`: Abspielen auf anderen Geräten. Der Server vermittelt über `/api/events` (`event: geraet`, nur mit `?device=`), jeder Nutzer sieht nur seine Geräte. Im Demokonto aus, das teilen sich Fremde. Im Client: `connect.ts` (Liste, Wechsel, Stand melden), `player.ts` (`far()`, `mirror()`, `obey()`). Beim Steuern spiegelt `usePlayer` das andere Gerät, und `player.*` schickt Befehle. Ist es hier seit einer Minute still, liest `watchAlong()` von selbst beim spielenden Gerät mit. Neue Knöpfe deshalb in `local` und in `away` eintragen
- `server/speakers/`: Lautsprecher im WLAN. `cast.ts` (Google Cast), `dlna.ts`, `scan.ts` (Suche im Heimnetz), `speakers.ts` (Warteschlange läuft auf dem Server weiter). Verbunden wird nur mit dem, was ein Admin freigegeben hat. Musik holen sie über `/api/speaker/<Zufall>`, nie mit einem Anmelde-Token. Bisher nur gegen `mocks/speakers.ts` getestet
- `OutputsPlugin.java`: Bluetooth und Kabel am Handy. Umschalten kann nur die Auswahl von Android selbst
- `server/local.ts`: kurzer Weg im Heimnetz. Der Server unterschreibt eine Zufallszahl, erst danach schickt die App ihre Token an die lokale Adresse (`findRoute()` in `server.ts`). Diese Prüfung nie überspringen
- `web/src/lib/server.ts`: `isApp`, gespeicherte Server, Token und Adressen der Handy-App. `native.ts`: Brücke zu Android, wird nur in der App geladen
- `.github/workflows/image.yml`: baut bei jedem Push auf `main` das Docker-Image, probiert es aus und legt es unter `ghcr.io/marioundmb/sonocrate` ab und kopiert es zu Docker Hub. Neue Version: `version` in `package.json` anheben, dann Tag `v1.2.3`. `README.md` ist Englisch, `README.de.md` ausführlich auf Deutsch, `docs/DOCKERHUB.md` die Seite bei Docker Hub (von Hand einfügen). Port, `/media` und `/data` stehen auch in Hearths App Store, Änderungen dort nachziehen
- `android/`: Capacitor-Projekt. `PlaybackService.java` hält die Wiedergabe im Hintergrund am Leben, den Ton macht die Oberfläche
- `linux/`: native Linux-App in QML, ohne Browser. `qml/` ist der gemeinsame Kern, `ubuntu-touch/` und `desktop/` (Flatpak, C++ nur für MPRIS) sind die Hüllen. Sie läuft mit Qt 5.15 (Ubuntu Touch) und Qt 6, deshalb nur, was beide können. Den Ton machen `qt5/Backend.qml` und `qt6/Backend.qml` mit denselben Funktionen. `i18n.js` und `icons.js` erzeugt `build.ts`, Texte laufen durch `tr("…")`, Eigenes steht in `texts.ts`. Größen in Punkten, die Hülle skaliert. Bisher nur im virtuellen Bildschirm getestet, nicht auf einem Handy
- `demo/`: Demo-Server als eigenes Image (Tag `demo`). `synth.c` errechnet die Musik beim Bauen, `albums.txt` ist die Liste. Im Demo-Modus gibt es keine Einrichtung und kein Admin-Konto, `fillDemo()` legt nach jedem Zurücksetzen Beispiele hin
- `docs/STORES.md`: Weg in die Stores samt Texten. `scripts/android-schluessel.sh` erzeugt den Signaturschlüssel, er liegt nur in den Secrets von GitHub
- `web/src/pages/`, `web/src/components/`: Oberfläche. `styles.css`: ein Stylesheet, Farben als Variablen oben
- `mocks/`: nachgebautes Navidrome und Lidarr für Entwicklung und Tests

## Regeln

- **Keine Zugangsdaten im Browser.** Lidarr-Key, Subsonic-Token und Salt bleiben auf dem Server. Der Browser spricht nur mit `/api`.
- **Adressen nie selbst bauen.** Alles läuft über `api`, `coverUrl` und `streamUrl`, sonst findet die Handy-App den Server nicht.
- **Zwei Token in der App:** `app` steht nur im Authorization-Kopf, `media` steckt in Bild- und Audioadressen und darf nichts außer Cover und Songs öffnen. Cookies gelten nie von fremden Adressen aus.
- **Lidarr** kommt aus der `.env` oder aus `settings` in der Datenbank (dort verschlüsselt). Der Schlüssel geht nie an den Browser zurück. Ohne Lidarr oder mit `DEMO=true` darf nirgends etwas von Anfragen auftauchen.
- **Neue Subsonic-Aufrufe freigeben:** in `source.ts` unter `READ` oder `WRITE` eintragen und in `library.ts` umsetzen. Alles Schreibende läuft per POST, sonst kann ein fremder Link es auslösen.
- **Rechte auf dem Server prüfen** (`requireUser`, `requireAdmin`). Einen Knopf auszublenden reicht nicht.
- Von Lidarr-Anfragen kommt nur `kind` und die MusicBrainz-ID aus dem Browser. Alles Weitere holt der Server frisch bei Lidarr.
- Lidarr übergeht `searchForNewAlbum`, wenn der Künstler neu ist. Deshalb stößt `lookForFinished()` die Suche für jedes Album ohne `lastSearchTime` einmal selbst an, höchstens 15 je Runde.
- Lidarrs Profil „Standard“ blendet Singles und EPs aus. Einzeln angefragt bleiben sie trotzdem, weil sie als von Hand hinzugefügt gelten. Alle auf einmal: `POST /api/discover/artist/:id/request`.
- Eine Album-Anfrage darf nie die ganze Diskografie auslösen (`addOptions.monitor: 'none'`).
- Neuer Endpunkt heißt: Mock ergänzen und Test schreiben.
- Neue Pakete nur, wenn es ohne deutlich aufwendiger wäre.

- **Im Musikordner wird nie etwas geändert oder gelöscht.** Zwei Ausnahmen, beide nur, wenn ein Admin sie einschaltet, und beide überschreiben nie: `online.ts` legt neue `cover.jpg` und `artist.jpg` an, `inbox.ts` neue Songs aus dem Download-Ordner. Im Download-Ordner löscht nur `tidy()` in `inbox.ts`, und nur, was nachweislich noch einmal in der Bibliothek liegt. Diese Prüfungen nie abschwächen. Verschwundene Dateien bekommen `missing = 1` und bleiben in der Datenbank, damit Playlists und Favoriten überleben.
- Song-IDs sind zufällig und bleiben beim Umbenennen erhalten. Album- und Künstler-IDs entstehen aus dem Namen.
- `transaction()` nur mit synchronem Inhalt benutzen.
- Dateipfade kommen immer aus der Datenbank, nie aus der Anfrage. Ausnahme: `folders.ts`, wo ein Admin Musikordner auswählt.
- In `songs.path` stehen volle Pfade. Fällt ein Musikordner aus, bleiben seine Songs stehen und die anderen laufen weiter.

## Gestaltung

- Aufbau und Bedienung wie bei Spotify, aber eigener Name, eigenes Logo, eigene Akzentfarbe. Keine Logos, Icons, Schriften oder Bilder von Spotify einbauen.
- Akzentfarbe nur für Abspielen, aktive Zustände und Freigaben.
- Handy zuerst prüfen (390 px), dann 900 px und 1440 px. Umbruch bei 760 px. Tippflächen auf dem Handy mindestens 40 px.
- Jede Ansicht braucht Lade-, Fehler- und Leerzustand (`Loading`, `ErrorNote`, `Empty`).
- Texte kurz und in Du-Form. Neue Texte immer mit `tr()` und gleich in allen Sprachen dazu.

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
- Unter der Leiste „Keine Verbindung“ ist `--top` größer, damit Klebendes darunter bleibt. Den echten Rand der Statuszeile liefert `--safe-top`.
- `PlaybackService` nie mit `stopService` beenden, sondern über `finish()`. Wer ihn stoppt, bevor er `startForeground` gerufen hat, lässt die App abstürzen.
- QML mit Qt 5: Funktionen in `modelData` sind `undefined`, stattdessen in der Liste selbst nachschlagen. Namen wie `top` oder `data` gehören schon `Item`. `token` in `Client.qml` immer zuletzt setzen, damit geht die App los.
- Klassennamen in `styles.css` gelten überall. Vor einem neuen Namen kurz suchen, ob es ihn schon gibt.
- Service Worker und Installation funktionieren nur über HTTPS oder auf `localhost`.
- Vor einem `await` keine Variable festhalten, die sich währenddessen ändert (`liste.push(await x())` hat im Scanner schon Songs verschluckt).
- Navidrome und Lidarr wurden bisher nur gegen die Mocks getestet. Weicht der echte Dienst ab, zuerst den Mock angleichen, dann den Code.
