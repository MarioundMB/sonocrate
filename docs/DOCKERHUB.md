# Sonocrate

**Your music, your server.** A self-hosted music server with a web player, an Android app and Lidarr requests.

![Sonocrate on desktop and phone](https://raw.githubusercontent.com/MarioundMB/sonocrate/main/docs/images/hero.jpg)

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

![Home, album and search on a phone](https://raw.githubusercontent.com/MarioundMB/sonocrate/main/docs/images/phone.jpg)

## Quick start

```yaml
services:
  sonocrate:
    image: marioundmb/sonocrate:latest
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

## Settings

| Setting | |
| --- | --- |
| `/data` | Database and pictures. Has to be writable for user ID 1000. The named volume above takes care of that |
| `/music` | Your music, readable for user ID 1000. Mount any folders you like and pick them in the setup |
| Read-only | Add `:ro` to the music folder if Sonocrate should never write to it. Sorting in downloads needs write access |
| `COOKIE_SECURE=true` | Set this when you only use HTTPS |
| `TRUST_PROXY=true` | Set this behind a reverse proxy |
| `ONLINE=false` | Never fetch pictures, lyrics or credits from the internet |

## Tags

- `latest`: newest state, rebuilt every week with security updates
- `1.0.1`, `1.0`: fixed versions

Available for amd64 and arm64. The same image is on GitHub as `ghcr.io/marioundmb/sonocrate`.

Source code, Android app and issues: [github.com/MarioundMB/sonocrate](https://github.com/MarioundMB/sonocrate)

License: [AGPL-3.0-only](https://github.com/MarioundMB/sonocrate/blob/main/LICENSE)
