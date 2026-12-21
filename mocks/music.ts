import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ARTISTS } from './navidrome.ts'

const FORMATS = [['flac', ['-c:a', 'flac']], ['mp3', ['-c:a', 'libmp3lame', '-b:a', '192k']], ['m4a', ['-c:a', 'aac', '-b:a', '128k']], ['opus', ['-c:a', 'libopus', '-b:a', '96k']]] as const
const COLORS = ['0xc2410c', '0x0f766e', '0x7c3aed', '0x1d4ed8', '0xbe185d', '0x4d7c0f', '0xb45309', '0x0e7490']
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])

/** Legt echte Dateien mit Tags, Covern und Songtexten an. Die Musik ist erfunden, ein Album je Format. */
export function makeMusic(root: string, seconds = 24) {
  let n = 0
  for (const [artist, genre, albums] of ARTISTS) for (const [album, year, tracks] of albums) {
    const [ext, codec] = FORMATS[n % FORMATS.length]!
    const dir = join(root, artist, `${year} - ${album}`)
    mkdirSync(dir, { recursive: true })
    ffmpeg('-f', 'lavfi', '-i', `color=${COLORS[n % COLORS.length]}:s=800x800,drawbox=x=${100 + (n * 61) % 300}:y=200:w=300:h=400:color=${COLORS[(n + 3) % COLORS.length]}:t=fill`, '-frames:v', '1', join(dir, 'cover.jpg'))
    tracks.forEach((title, i) => {
      const file = join(dir, `${String(i + 1).padStart(2, '0')} ${title}.${ext}`)
      if (existsSync(file)) return
      const f = 196 * 2 ** (((n * 5 + i * 3) % 12) / 12)
      const meta = Object.entries({ title, artist, album, album_artist: artist, date: String(year), genre, track: `${i + 1}/${tracks.length}`, REPLAYGAIN_TRACK_GAIN: `${-9 + (i % 6)}.00 dB`, REPLAYGAIN_TRACK_PEAK: '0.700000' })
      ffmpeg('-f', 'lavfi', '-i', `aevalsrc='0.12*(sin(${f}*6.283*t)+0.6*sin(${f * 1.26}*6.283*t)+0.5*sin(${f * 1.5}*6.283*t))':s=44100:d=${seconds}`, ...codec, ...meta.flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), file)
      if (i === 0) writeFileSync(file.replace(/\.\w+$/, '.lrc'), `[ti:${title}]\n[00:01.00]Beispielzeile eins aus „${title}“\n[00:05.00]Hier steht sonst dein Songtext\n[00:09.50]Er läuft mit der Musik mit\n`)
    })
    n++
  }
}
