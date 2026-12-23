# Sonocrate

[English](README.md) · **Deutsch**

![Sonocrate am PC und auf dem Handy](docs/images/hero.jpg)

Eigener Musikserver mit Web-App für PC, Handy und Tablet. Sonocrate liest deinen Musikordner ein, streamt ihn und schickt auf Wunsch Anfragen für fehlende Alben an **Lidarr**.

- Aufbau wie bei Spotify: Bibliothek links, Inhalt in der Mitte, Player unten. Auf dem Handy mit Leiste unten, Mini-Player und Vollbild-Player
- Start, Suche, Alben, Künstler, Playlists, Lieblingssongs, Genres, Warteschlange, mitlaufende Songtexte
- Klang: Überblenden bis 12 Sekunden, Equalizer mit 13 Voreinstellungen, Lautstärke angleichen, Mono, Sleep-Timer, Autoplay, Song-Radio
- Bedienung über Sperrbildschirm und Medientasten, Scrobbling 
- Eigene Nutzer. Playlists, Favoriten und Hörzähler lassen sich aus Navidrome übernehmen
- Live-Umwandlung in MP3 (128 bis 320 kbit/s) für unterwegs und für Formate, die ein Browser nicht kennt
- Künstler und Alben ansehen, die dir noch fehlen: komplette Diskografie und Titellisten aus MusicBrainz
- Playlists von Spotify, Apple Music, YouTube Music und anderen übernehmen (CSV, TXT, M3U). Fehlende Alben lassen sich gesammelt anfragen und landen später am richtigen Platz
- Songs wischen: rechts in die Warteschlange, links zu den Lieblingssongs
- Anfragen direkt aus der Suche. Admins schicken sofort ab, alle anderen brauchen eine Freigabe

Wohin die Reise geht: [Plan für Server und Apps](docs/VISION.md).

## Auf dem Server starten

**Mit Hearth:** App Store öffnen, bei Sonocrate auf Install, die Platte mit deiner Musik angeben. Den Ordner darin wählst du danach in Sonocrate.

**Als fertiges Image:** `ghcr.io/marioundmb/sonocrate:latest` für PC und ARM. `latest` ist immer der neueste Stand, feste Versionen heißen zum Beispiel `1.0.1` oder `1.0`. Daten nach `/data` (der Ordner muss der Nutzer-ID 1000 gehören), Port 4600, dazu die Platte mit deiner Musik, etwa nach `/media`. Den Musikordner darin wählst du in der App. Mitgelieferte Software anderer: [Übersicht](docs/DRITTSOFTWARE.md).

**Selbst bauen:**

```bash
git clone https://github.com/MarioundMB/Sonocrate.git
cd Sonocrate
cp .env.example .env      # MUSIC_PATH eintragen
docker compose up -d --build
```

Danach `http://192.168.0.10:4600` öffnen und **gleich** das Admin-Konto anlegen. Bis dahin könnte das jeder im Netz tun, deshalb erst danach öffentlich freigeben.

Der Musikordner muss für alle lesbar sein (`chmod -R a+rX /pfad/zur/musik`), denn der Container läuft ohne Root-Rechte.

`localhost` in der `.env` meint den Container selbst. Nimm die IP des Servers, oder den Containernamen, wenn alle im selben Docker-Netz sind.

**Als App aufs Handy** geht nur über HTTPS, also über einen Reverse Proxy oder Cloudflare. Dann in der `.env` `COOKIE_SECURE=true` und `TRUST_PROXY=true` setzen. Lidarr muss dafür nicht öffentlich erreichbar sein, nur Sonocrate.

**Musikordner wählen:** Am einfachsten bindest du die ganze Platte ein, zum Beispiel `/mnt/raid:/raid:ro`. Welche Ordner darin Musik enthalten, wählst du als Admin unter „Server und Nutzer“ bei „Musikordner“. Mehrere sind möglich. `MUSIC_DIR` ist nur ein Startwert für den ersten Ordner und kann fehlen.

**Lidarr verbinden:** In der App als Admin oben rechts auf dein Profilbild, dann „Server und Nutzer“. Adresse und API-Key eintragen, prüfen, speichern. Ohne Lidarr sind Anfragen überall ausgeblendet. Alternativ geht es weiter über die `.env`; was in der App steht, geht vor.

**Umstieg von „Plattenkiste“:** Vorher den alten Container stoppen (`docker compose down`, ohne `-v`), dann die Daten einmal kopieren. Den genauen Namen des alten Volumes zeigt `docker volume ls`.

```bash
docker volume create sonocrate-data
docker run --rm -v plattenkiste_plattenkiste-data:/alt:ro -v sonocrate-data:/neu alpine cp -a /alt/. /neu/
```

**Bilder und Songtexte:** Fehlende Cover und Künstlerbilder lädt Sonocrate nach (Cover Art Archive, Lidarr, Wikimedia), Songtexte kommen bei Bedarf von [LRCLIB](https://lrclib.net). Dabei gehen Titel, Künstler und Album an diese Dienste. Auf Wunsch legt Sonocrate die Bilder als `cover.jpg` und `artist.jpg` neben die Musik. Dafür darf der Ordner nicht mit `:ro` eingebunden sein und muss für die Nutzer-ID 1000 beschreibbar sein. Zeigt ein Album das falsche Cover, tauschst du es auf der Albumseite über „Cover ändern“ aus. Auf Wunsch vergleicht Sonocrate auch alle Cover einmal mit den offiziellen und berichtigt eindeutig falsche. Beides ändert nur die Anzeige, nie deine Dateien. 

**Einrichtung und Sprache:** Beim ersten Öffnen legst du dein Admin-Konto an, danach führt Sonocrate durch Musikordner, Downloads, Lidarr, Internet, Heimnetz, Nutzer und Klang. Alles lässt sich überspringen und auf der Server-Seite nachholen. Die Oberfläche gibt es auf Deutsch, Englisch, Französisch, Italienisch, Niederländisch, Polnisch, Portugiesisch, Rumänisch und Spanisch, umstellen kannst du sie auf jedem Gerät in den Einstellungen.

**Einladungen:** Auf der Server-Seite unter „Nutzer“ erstellst du einen Link. Auf einem Android-Handy öffnet er die App, dort legt die eingeladene Person Name, E-Mail und Passwort selbst fest. Legst du die APK dort ab, bietet dein Server sie allen an, die sie noch nicht haben.

**Profil und Jellyfin:** Unter Profilbild, Profil stellst du Bild und Anzeigename ein, beides erscheint auf allen Geräten. Trägt ein Admin unter „Server und Nutzer“ die Adresse von Jellyfin ein, kann jeder sein Konto dort verbinden, am einfachsten per Quick Connect. Name und Bild kommen dann von Jellyfin, und ein neues Bild ändert sich auf beiden Seiten.

**Zwischenspeicher:** Gehörte Songs bleiben eine Weile auf dem Gerät, die nächsten lädt Sonocrate im Voraus. Grenze und Leeren stehen unter „Downloads & Offline“.

**Mitwirkende:** Sonocrate schlägt im Hintergrund nach, wer an einem Song beteiligt ist (MusicBrainz, sonst Deezer). Jeder Künstler ist einzeln antippbar, Producer und Songwriter stehen im Songmenü unter „Mitwirkende“. Abschalten lässt sich das auf der Server-Seite.

**Downloads einsortieren:** Unter „Server und Nutzer“ wählst du einen Download-Ordner. Sonocrate sieht alle fünf Minuten nach und legt fertige Musik als `Künstler/Album (Jahr)` in deinen Musikordner. Lidarr hat dabei Vorrang: Erst nach 15 Minuten Ruhe greift Sonocrate zu, und was schon da ist, wird übersprungen. Danach verschwindet der Download, auch wenn es den Song schon gab. Gelöscht wird nur, was nachweislich in der Bibliothek liegt, und nie eine Fassung in besserer Qualität. Wer Torrents weiter teilt, schaltet das ab. Beide Ordner müssen für die Nutzer-ID 1000 beschreibbar sein.

**Direkt im Heimnetz:** Ist das Handy im selben Netz wie der Server, spricht die App direkt mit ihm statt über das Internet. Die Adresse erkennt Sonocrate, sobald ein Admin es einmal über die IP-Adresse öffnet, oder du trägst sie unter „Server und Nutzer“ ein.

**Offline hören:** Alben, Playlists, Lieblingssongs und einzelne Songs lassen sich aufs Gerät laden. Ohne Verbindung läuft Sonocrate damit weiter. Im Browser geht das nur über HTTPS, in der Handy-App immer.

**Tonqualität „Automatisch“:** Spielt das Original, solange die Verbindung reicht. Stockt es, geht es von selbst stufenweise bis 96 kbit/s herunter und beim nächsten Song wieder hoch.

**Auf anderen Geräten abspielen:** Über den Geräteknopf im Player zieht die Musik an derselben Stelle auf ein anderes Gerät um, und du steuerst sie von überall. Dazu gehören Handys samt verbundener Bluetooth-Box, Browser und Lautsprecher im WLAN (Google Cast und DLNA). Die Lautsprecher gibt ein Admin unter „Server“ frei.

**Falscher Künstler?** Unter „Bearbeiten“ und „Zuordnen“ legst du fest, wer gemeint ist. Danach stimmt auch „Was fehlt mir?“.

**Zweite Datenbank:** Was MusicBrainz nicht kennt, findet die Suche bei Deezer, mit allen Alben und Titellisten. Von dort kommen auch fehlende Cover und Künstlerbilder. Laden kann Lidarr nur, was bei MusicBrainz steht. Fehlt ein Album dort, führt ein Knopf zum vorausgefüllten Eintrag. Mit dem Lidarr-Plugin Tubifarry (Deezer und MetaMix eingeschaltet) gehen auch reine Deezer-Alben direkt. Auf jeder Künstlerseite lassen sich alle fehlenden Singles, EPs oder Alben auf einmal anfragen.

**Playlist-Bilder:** Auf jeder eigenen Playlist gestaltest du ein Bild aus Mustern, Farben, Covern und Schrift oder lädst ein Foto hoch.

**Künstler mit mehreren Namen:** Steht jemand unter altem und neuem Namen in der Bibliothek, legst du beide auf der Künstlerseite unter „Künstler bearbeiten“ zusammen. Songs, Alben, Suche und Playlist-Übertragung kennen danach alle Namen. Das geht jederzeit zurück, die Dateien bleiben unverändert.

Bilder und Texte sind einstellbar unter „Server und Nutzer“, ganz aus mit `ONLINE=false`.

**Hardware:** Fast egal. Musik umzuwandeln braucht keine Grafikkarte. Ein einzelner Kern mit 2,3 GHz schafft etwa das Hundertfache der Echtzeit, dazu rund 50 MB RAM je Umwandlung. 10.000 Dateien waren im Test in 5 Sekunden eingelesen, von einer Festplatte dauert es länger.

**Lieber mit Navidrome:** `MUSIC_DIR` weglassen und `NAVIDROME_URL` setzen. Dann spielt die App dessen Bibliothek.

## Android-App

Beim ersten Start fragt die App nach der Adresse deines Servers. Fest eingebaut ist keiner, mehrere lassen sich speichern.

GitHub baut die Installationsdatei: unter **Actions > Android-App** den letzten Lauf öffnen und `Sonocrate-Android` herunterladen. Das ist eine Testversion, noch nichts für den Play Store. Selbst bauen: `npm run build:app` (Node 24), dann den Ordner `android` in Android Studio öffnen.

## Linux-App

Eine kleine native App (Qt, kein Browser darin) für Linux-Handys und PCs, mit Medientasten, mitlaufenden Songtexten und Warteschlange. Unter **Actions > Linux-App** den neuesten Lauf öffnen und das Paket für Ubuntu Touch 24.04 (`.click`) oder für alles andere (`.flatpak`, `aarch64` für Handys, `x86_64` für PCs) herunterladen. Downloads, Anfragen und Server-Einstellungen kann sie noch nicht.

[Datenschutzerklärung](docs/PRIVACY.md#datenschutzerklärung-der-sonocrate-apps) für alle Apps. Wie sie in die Stores kommen, steht in [docs/STORES.md](docs/STORES.md).

## Demo-Server

Zum Ausprobieren ohne eigene Musik, mit 40 erzeugten Songs darin:

```
docker run -d --name sonocrate-demo -p 4601:4600 marioundmb/sonocrate:demo
```

Auf der Anmeldeseite steht „Demo ausprobieren“. Ein Admin-Konto gibt es nicht, und niemand kann eines anlegen. Was Besucher ändern, wird jede Stunde zurückgesetzt. Für einen öffentlichen Server nimm `docker-compose.demo.yml`, dort sind auch Rechte, Speicher und Prozessor begrenzt.

Die Musik entsteht beim Bauen aus `demo/synth.c`, Künstler und Alben sind erfunden, alles steht unter CC0. Wer eigene Musik einbindet, darf nur nehmen, was er öffentlich streamen darf. Bei CC BY musst du Künstler und Lizenz nennen: Trag beides in den Copyright-Tag der Dateien ein, dann steht es unter dem Album.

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

## Lizenz

Copyright (C) 2026 [MarioundMB](https://github.com/MarioundMB)

Sonocrate ist freie Software unter der [GNU Affero General Public License, Version 3](LICENSE) (AGPL-3.0-only). Du darfst es nutzen, ändern und weitergeben. Gibst du eine geänderte Version weiter oder bietest sie anderen über ein Netzwerk an, musst du ihnen deren Quellcode unter derselben Lizenz geben. Es gibt keine Garantie.
