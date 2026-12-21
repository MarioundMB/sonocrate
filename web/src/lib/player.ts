import { create } from 'zustand'
import { coverUrl, ndWrite, streamUrl, type Song } from './api'
import { toast } from './ui'

/** `key` unterscheidet denselben Song an zwei Stellen der Warteschlange. */
export interface QueueItem { key: number; song: Song }
type Repeat = 'off' | 'all' | 'one'

interface PlayerState {
  queue: QueueItem[]
  index: number
  playing: boolean
  time: number
  volume: number
  shuffle: boolean
  repeat: Repeat
  /** 0 = Original, sonst kbit/s */
  bitRate: number
  /** Woraus gerade gespielt wird, z. B. "/album/xyz" */
  source: string | null
}

const STORAGE = 'plattenkiste.player'
let nextKey = 1
const wrap = (songs: Song[]): QueueItem[] => songs.map((song) => ({ key: nextKey++, song }))

function restore(): Partial<PlayerState> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? '{}')
    return { ...raw, queue: wrap(raw.queue ?? []) }
  } catch {
    return {}
  }
}

export const usePlayer = create<PlayerState>(() => ({
  queue: [], index: 0, time: 0, volume: 0.8, shuffle: false, repeat: 'off', bitRate: 0, source: null,
  ...restore(),
  playing: false,
}))
const get = usePlayer.getState
const set = usePlayer.setState

export const useCurrent = () => usePlayer((s) => s.queue[s.index]?.song)
const current = () => get().queue[get().index]?.song

function persist() {
  const { queue, index, volume, shuffle, repeat, bitRate, source } = get()
  try {
    // Sehr lange Warteschlangen würden den Speicher sprengen.
    const from = Math.max(0, index - 50)
    localStorage.setItem(STORAGE, JSON.stringify({
      queue: queue.slice(from, from + 300).map((q) => q.song), index: index - from, volume, shuffle, repeat, bitRate, source,
    }))
  } catch { /* Speicher voll oder gesperrt */ }
}

// --- Audio ----------------------------------------------------------------

const audio = new Audio()
audio.preload = 'auto'
audio.volume = get().volume
let loadedKey = 0
/** Umgewandelte Streams lassen sich nicht spulen. Sie starten neu ab dieser Sekunde. */
let offset = 0
let activeBitRate = 0
let scrobbled = false
let errors = 0

function load(startAt = 0, bitRate = get().bitRate) {
  const item = get().queue[get().index]
  if (!item) return
  if (item.key !== loadedKey) {
    loadedKey = item.key
    scrobbled = false
  }
  activeBitRate = bitRate
  offset = bitRate ? Math.floor(startAt) : 0
  audio.src = streamUrl(item.song.id, bitRate, offset)
  if (!bitRate && startAt) audio.currentTime = startAt
  set({ time: startAt })
  updateMediaSession(item.song)
}

async function start() {
  try {
    await audio.play()
  } catch (err) {
    // Abgebrochen durch einen schnellen Songwechsel ist kein Fehler.
    if ((err as Error).name === 'NotAllowedError') set({ playing: false })
  }
}

function go(index: number, play = true) {
  set({ index, time: 0 })
  load()
  if (play) void start()
  persist()
}

function advance(auto: boolean) {
  const { queue, index, repeat } = get()
  if (auto && repeat === 'one') {
    scrobbled = false
    load()
    return void start()
  }
  if (index + 1 < queue.length) return go(index + 1)
  if (repeat === 'all' && queue.length) return go(0)
  if (auto) go(index, false)
}

audio.addEventListener('playing', () => {
  errors = 0
  set({ playing: true })
  const song = current()
  if (song && !scrobbled) void ndWrite('scrobble', { id: song.id, submission: 'false' }).catch(() => {})
})
audio.addEventListener('pause', () => set({ playing: false }))
audio.addEventListener('ended', () => advance(true))
audio.addEventListener('timeupdate', () => {
  const song = current()
  if (!song) return
  const time = offset + audio.currentTime
  set({ time })
  if (!scrobbled && song.duration > 30 && time > Math.min(song.duration / 2, 240)) {
    scrobbled = true
    void ndWrite('scrobble', { id: song.id, submission: 'true' }).catch(() => {})
  }
})
audio.addEventListener('error', () => {
  const song = current()
  if (!song || !audio.src) return
  // Formate wie ALAC spielt nicht jeder Browser. Dann wandelt Navidrome um.
  if (!activeBitRate) {
    load(get().time, 320)
    return void start()
  }
  set({ playing: false })
  toast(`„${song.title}“ lässt sich nicht abspielen`)
  if (++errors < 3 && get().index + 1 < get().queue.length) advance(false)
})

// --- Steuerung ------------------------------------------------------------

const shuffled = <T,>(list: T[]) => {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

export const player = {
  play(songs: Song[], start = 0, source: string | null = null) {
    if (!songs.length) return
    let queue = wrap(songs)
    let index = start
    if (get().shuffle) {
      const first = queue[start]!
      queue = [first, ...shuffled(queue.filter((q) => q !== first))]
      index = 0
    }
    set({ queue, source })
    go(index)
  },
  playShuffled(songs: Song[], source: string | null = null) {
    set({ shuffle: true })
    player.play(songs, Math.floor(Math.random() * songs.length), source)
  },
  toggle() {
    if (!current()) return
    if (get().playing) return audio.pause()
    if (get().queue[get().index]!.key !== loadedKey) load()
    void start()
  },
  next: () => advance(false),
  prev() {
    if (get().time > 3 || get().index === 0) return player.seek(0)
    go(get().index - 1)
  },
  jump: (index: number) => go(index),
  seek(time: number) {
    const song = current()
    if (!song) return
    const t = Math.min(Math.max(0, time), Math.max(0, song.duration - 1))
    if (activeBitRate) {
      const wasPlaying = get().playing
      load(t, activeBitRate)
      if (wasPlaying) void start()
    } else {
      if (get().queue[get().index]!.key !== loadedKey) load(t)
      audio.currentTime = t
      set({ time: t })
    }
  },
  playNext(songs: Song[]) {
    if (!current()) return player.play(songs)
    const queue = [...get().queue]
    queue.splice(get().index + 1, 0, ...wrap(songs))
    set({ queue })
    persist()
    toast('Kommt als Nächstes')
  },
  enqueue(songs: Song[]) {
    if (!current()) return player.play(songs)
    set({ queue: [...get().queue, ...wrap(songs)] })
    persist()
    toast('In der Warteschlange')
  },
  remove(key: number) {
    const { queue, index } = get()
    const at = queue.findIndex((q) => q.key === key)
    if (at < 0 || at === index) return
    set({ queue: queue.filter((q) => q.key !== key), index: at < index ? index - 1 : index })
    persist()
  },
  setVolume(volume: number) {
    audio.volume = volume
    set({ volume })
    persist()
  },
  /** Mischt nur, was noch kommt. Der laufende Song bleibt. */
  toggleShuffle() {
    const { shuffle, queue, index } = get()
    set({
      shuffle: !shuffle,
      queue: shuffle ? queue : [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1))],
    })
    persist()
  },
  cycleRepeat() {
    set({ repeat: ({ off: 'all', all: 'one', one: 'off' } as const)[get().repeat] })
    persist()
  },
  setBitRate(bitRate: number) {
    const { time, playing } = get()
    set({ bitRate })
    persist()
    if (!current()) return
    load(time)
    if (playing) void start()
  },
  reset() {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    loadedKey = 0
    set({ queue: [], index: 0, time: 0, playing: false, source: null })
    persist()
  },
}

// --- Sperrbildschirm und Medientasten ---------------------------------------

function updateMediaSession(song: Song) {
  if (!('mediaSession' in navigator)) return
  const src = coverUrl(song.coverArt, 640)
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.title, artist: song.artist, album: song.album,
    artwork: src ? [{ src: new URL(src, location.href).href, sizes: '640x640' }] : [],
  })
}
if ('mediaSession' in navigator) {
  const on = (action: MediaSessionAction, fn: MediaSessionActionHandler) => {
    try { navigator.mediaSession.setActionHandler(action, fn) } catch { /* Aktion unbekannt */ }
  }
  on('play', () => player.toggle())
  on('pause', () => audio.pause())
  on('nexttrack', () => player.next())
  on('previoustrack', () => player.prev())
  on('seekto', (e) => e.seekTime !== undefined && player.seek(e.seekTime))
  usePlayer.subscribe((s, old) => {
    if (s.playing !== old.playing) navigator.mediaSession.playbackState = s.playing ? 'playing' : 'paused'
    if (Math.floor(s.time) === Math.floor(old.time)) return
    const duration = s.queue[s.index]?.song.duration ?? 0
    if (duration) navigator.mediaSession.setPositionState?.({ duration, position: Math.min(s.time, duration) })
  })
}
