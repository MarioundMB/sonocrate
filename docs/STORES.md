# In die App-Stores

Was fertig ist, was du selbst tun musst und die Texte zum Einfügen.

| Store | Datei | Woher |
| --- | --- | --- |
| Samsung Galaxy Store, Huawei AppGallery | `Sonocrate-Store.apk` | Actions > Android-App > Artifact `Sonocrate-Store` (nach Schritt 1) |
| OpenStore (Ubuntu Touch) | `sonocrate.click` | Actions > Linux-App > Artifact `Sonocrate-Ubuntu-Touch` |
| Andere Linux-Handys und PCs, ohne Store | `Sonocrate-….flatpak` | Actions > Linux-App. Handys: `aarch64`, PCs: `x86_64` |

**Flathub geht nicht.** Dort sind Paketbeschreibungen verboten, die mit KI entstanden sind, und mit KI geschriebener Code muss angegeben werden ([Regeln](https://docs.flathub.org/docs/for-app-authors/requirements)).

## 1. Schlüssel anlegen (einmalig)

Am PC oder Mac im Projektordner:

```
bash scripts/android-schluessel.sh
```

Danach bei GitHub unter *Settings > Secrets and variables > Actions* die beiden Secrets `ANDROID_KEY` und `ANDROID_KEY_PASSWORD` anlegen und den Ablauf *Android-App* neu starten.

- Den Ordner doppelt sichern. **Ohne den Schlüssel lässt sich die App in den Stores nie wieder aktualisieren.**
- Den Schlüssel nie in das Repo legen und niemandem schicken.
- Wer die bisherige Testversion hat, muss sie vorher deinstallieren. Android nimmt keine Updates mit anderem Schlüssel an.

## 2. Demo-Server für die Prüfer

Beide Stores öffnen die App und brauchen einen Server mit Testkonto, sonst sehen sie nur das Adressfeld. Dafür gibt es `docker-compose.demo.yml`: eigener Ordner, eigene Daten, keine Anfragen. Er muss über HTTPS im Internet stehen und darf **nur Musik enthalten, die du zeigen darfst**, etwa mit Creative-Commons-Lizenz. Deine eigene Sammlung gehört dort nicht hin.

## 3. Datenschutzerklärung

Adresse zum Eintragen: `https://github.com/MarioundMB/sonocrate/blob/main/docs/PRIVACY.md`

Als Kontakt steht dort bisher nur GitHub. Trag vorher Namen und E-Mail-Adresse ein, unter denen du als Anbieter auftreten willst.

## 4. Samsung Galaxy Store

1. Mit einem Samsung-Konto beim [Seller Portal](https://seller.samsungapps.com) anmelden und den *Commercial Seller Status* beantragen, den brauchst du auch für kostenlose Apps. Samsung rät dabei zu einer E-Mail-Adresse mit eigener Domain.
2. *Add New Application > Android*, APK hochladen.
3. Icon `docs/store/icon-512.png`, Bilder `docs/store/en-*.jpg` und `de-*.jpg`, Texte von unten.
4. Bei *Data Safety* die Angaben aus der Datenschutzerklärung übernehmen.
5. Im Feld für die Prüfer den Text aus Abschnitt 7 eintragen.

## 5. Huawei AppGallery

1. Bei [HUAWEI Developers](https://developer.huawei.com) anmelden und als Privatperson ausweisen.
2. In AppGallery Connect eine neue App anlegen: Android (APK), Handy, kostenlos.
3. Icon `docs/store/icon-216.png` oder `icon-512.png`, je nachdem, was das Formular verlangt. Bilder und Texte wie oben.
4. Adresse der Datenschutzerklärung und Testkonto eintragen.

Die App braucht keine Google-Dienste und läuft deshalb auch auf Huawei-Handys mit EMUI. Auf HarmonyOS ab Version 5 („NEXT“) laufen keine Android-Apps mehr.

## 6. OpenStore

1. Auf [open-store.io](https://open-store.io) anmelden, *Submit App*, Name `sonocrate.marioundmb`.
2. `sonocrate.click` hochladen, Icon und `docs/store/linux-handy.jpg` dazu.

Vorher einmal auf einem echten Gerät oder von jemandem mit Ubuntu Touch ausprobieren lassen, vor allem die Wiedergabe bei gesperrtem Bildschirm.

## 7. Texte

**Name:** Sonocrate
**Kategorie:** Musik & Audio · **Preis:** kostenlos · **Alter:** ab 0
**Support:** https://github.com/MarioundMB/sonocrate/issues

### Deutsch

Kurz (höchstens 80 Zeichen):

> Deine Musik von deinem eigenen Server. Ohne Werbung, ohne Abo.

Lang:

> Sonocrate spielt deine Musiksammlung von deinem eigenen Server, zu Hause und unterwegs.
>
> WICHTIG: Du brauchst einen Sonocrate-Server. Er ist kostenlos, quelloffen und läuft mit Docker auf fast jedem Rechner. Musik ist nicht enthalten.
>
> • Alben, Künstler, Playlists und Lieblingssongs
> • Mitlaufende Songtexte
> • Downloads für unterwegs
> • Übergänge, Equalizer, gleiche Lautstärke für alle Songs und Sleep-Timer
> • Tonqualität passt sich der Verbindung an
> • Wiedergabe an andere Geräte und Lautsprecher weitergeben
> • Eigene Konten für Familie und Freunde
> • Neun Sprachen
>
> Keine Werbung, kein Tracking, kein Abo. Die App spricht nur mit deinem Server.
>
> Quellcode und Anleitung: github.com/MarioundMB/sonocrate (AGPL-3.0)

### Englisch

Short (80 characters at most):

> Your music from your own server. No ads, no subscription.

Long:

> Sonocrate plays your music collection from your own server, at home and on the go.
>
> IMPORTANT: You need a Sonocrate server. It is free, open source and runs with Docker on almost any computer. No music is included.
>
> • Albums, artists, playlists and liked songs
> • Synced lyrics
> • Downloads for offline listening
> • Crossfade, equalizer, volume normalization and sleep timer
> • Audio quality adapts to your connection
> • Hand playback over to other devices and speakers
> • Separate accounts for family and friends
> • Nine languages
>
> No ads, no tracking, no subscription. The app only talks to your server.
>
> Source code and setup guide: github.com/MarioundMB/sonocrate (AGPL-3.0)

### Für die Prüfer

> Sonocrate is a client for a self-hosted music server, similar to Jellyfin or Plex. For your review we run a demo server with freely licensed music.
>
> 1. Open the app and enter this address: https://DEINE-DEMO-ADRESSE
> 2. Tap "Connect", then "Try the demo". No password is needed.
>
> The app contains no music, no ads and no purchases. Users connect it to their own server with their own files.
