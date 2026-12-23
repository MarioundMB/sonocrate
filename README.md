<div align="center">

<img src="web/public/icon-192.png" width="88" alt="">

# Sonocrate

**Your music, your server.** A self-hosted music server with a web player, an Android app and Lidarr requests.

[Quick start](#quick-start) · [Android app](#android-app) · [Development](#development) · [Deutsch](README.de.md)

![Sonocrate on desktop and phone](docs/images/hero.jpg)

</div>

## What you get

- **Feels familiar.** Home, search, playlists, liked songs, queue and synced lyrics, on desktop and phone
- **Sounds right.** Crossfade, 6-band equalizer, volume normalization, mono, sleep timer, autoplay and song radio
- **Works anywhere.** Automatic quality adapts to your connection, downloads play offline, and at home the app talks to your server directly
- **Starts instantly.** Songs you have played stay cached on your device and the next ones load ahead
- **Any device.** Move playback between phone, browser, Google Cast and DLNA speakers and control it from everywhere
- **Brings your music along.** Import playlists from Spotify, Apple Music, YouTube Music and others. Missing songs slip into place once they arrive
- **Finds what is missing.** Browse full discographies and request albums or single songs through Lidarr. Entirely optional
- **Keeps things tidy.** Fills in missing covers, artist pictures, lyrics and credits, and can sort finished downloads into your library
- **Made for sharing.** Every listener gets their own account, optionally with name and picture synced with Jellyfin. Send an invitation link and they set it up themselves
- **Respects your files.** Sonocrate never changes or overwrites your music. It only adds files if you turn that on

![Home, album and search on a phone](docs/images/phone.jpg)

## Quick start

```yaml
services:
  sonocrate:
    image: ghcr.io/marioundmb/sonocrate:latest
    container_name: sonocrate
    restart: unless-stopped
    ports:
      - "4600:4600"
    volumes:
      - sonocrate-data:/data
      - /path/to/your/music:/music
volumes:
  sonocrate-data:
```

Then open `http://your-server:4600` **right away** and create the admin account. A short setup takes you through music folders, downloads, Lidarr, users and sound. Until that account exists, anyone on your network could create it, so only expose Sonocrate to the internet afterwards.

The image runs on PCs and ARM boards (amd64 and arm64). It is also on Docker Hub as [`marioundmb/sonocrate`](https://hub.docker.com/r/marioundmb/sonocrate). `latest` is always the newest state, fixed versions look like `1.0.1` or `1.0`.

| Setting | |
| --- | --- |
| `/data` | Database and pictures. Has to be writable for user ID 1000. The named volume above takes care of that |
| `/music` | Your music, readable for user ID 1000. Mount any folders you like and pick them in the setup |
| Read-only | Add `:ro` to the music folder if Sonocrate should never write to it. Sorting in downloads needs write access |
| `COOKIE_SECURE=true` | Set this when you only use HTTPS |
| `TRUST_PROXY=true` | Set this behind a reverse proxy |
| `ONLINE=false` | Never fetch pictures, lyrics or credits from the internet |

All other options are in [`.env.example`](.env.example). Using [Hearth](https://github.com/MarioundMB/Hearth)? Sonocrate is in its App Store.

**Already using Navidrome?** Import your playlists, favourites and play counts, or leave `MUSIC_DIR` unset and set `NAVIDROME_URL` to use Sonocrate as a player for it.

## Android app

The app connects to any Sonocrate server and adds background playback, lock screen controls and offline listening. It is still a test build: open the latest run under **Actions > Android-App** and download `Sonocrate-Android`. You need to be signed in to GitHub for that.

On an iPhone or PC, install Sonocrate from the browser. That needs HTTPS.

## Demo

Try it without your own music. 40 generated songs are included:

```
docker run -d --name sonocrate-demo -p 4601:4600 marioundmb/sonocrate:demo
```

Open `http://localhost:4601` and choose "Try the demo". There is no admin account, and changes are reset every hour.

## Linux app

A small native app (Qt, no browser inside) for Linux phones and desktops, with media keys, synced lyrics and queue. Open the latest run under **Actions > Linux-App** and download the package for Ubuntu Touch 24.04 (`.click`) or for everything else (`.flatpak`, `aarch64` for phones, `x86_64` for PCs). It does not do downloads, requests or server settings yet.

[Privacy policy](docs/PRIVACY.md) for all apps.

## Good to know

- Covers, artist pictures and credits come from MusicBrainz, the Cover Art Archive, Deezer and Wikimedia, lyrics from [LRCLIB](https://lrclib.net). Song, artist and album names are sent to these services. You can turn each of them off
- Transcoding is audio only and needs no graphics card
- The interface is available in Dutch, English, French, German, Italian, Polish, Portuguese, Romanian and Spanish. Spotted a clumsy translation? Every language is [one file](web/src/lang)
- Third-party software in the image: [overview](docs/DRITTSOFTWARE.md)

A detailed manual is available [in German](README.de.md).

## Development

```bash
npm install
npm run dev:eigen   # own library with generated music, needs ffmpeg
npm run dev:mock    # no files needed, sign in with demo / demo
```

Open `http://localhost:5173`. Before every commit, run `npm test`, `npm run typecheck` and `npm run build`. Structure and rules are explained in [`CLAUDE.md`](CLAUDE.md) (German).

## License

Copyright (C) 2026 [MarioundMB](https://github.com/MarioundMB)

Sonocrate is free software under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only). You may use, change and share it. If you pass on a modified version or offer it to others over a network, you have to make its source code available to them under the same license. There is no warranty.
