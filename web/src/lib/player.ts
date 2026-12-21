import { create } from 'zustand'
import { coverUrl, nd, ndWrite, streamUrl, type Song } from './api'
import { isOffline, probe } from './net'
import { hasLocal, localAudio } from './offline'
import { activeServer, isApp, isDirectRoute, onRoute } from './server'
import { crossfade, decks, prepareDeck, setFade, wake, type Deck } from './audio'
import { settings } from './settings'
import { toast, toastError } from './ui'

/** `key` unterscheidet denselben Song an zwei Stellen der Warteschlange. */
export interface QueueItem {
  key: number; song: Song
  /** Von Hand eingereiht. Kommt vor dem Rest des Albums oder der Playlist. */
  queued?: boolean
}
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
  /** Richtung des letzten Wechsels, für die Animation */
  direction: 1 | -1
  /** Läuft gerade eine Überblendung? */
  fading: boolean
  /** Sleep-Timer: Zeitpunkt in ms oder Ende des laufenden Songs */
  sleep: number | 'song' | null
}

// Songs gelten nur für ihren Server, deshalb merkt sich die App die Warteschlange je Server.
const STORAGE = `sonocrate.player${isApp ? `:${activeServer()?.url}` : ''}`
let nextKey = 1
const wrap = (songs: Song[]): QueueItem[] => songs.map((song) => ({ key: nextKey++, song }))

function restore(): Partial<PlayerState> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? localStorage.getItem('plattenkiste.player') ?? '{}')
    return { ...raw, queue: wrap(raw.queue ?? []) }
  } catch {
    return {}
  }
}

export const usePlayer = create<PlayerState>(() => ({
  queue: [], index: 0, volume: 0.8, shuffle: false, repeat: 'off', bitRate: 0, source: null,
  ...restore(),
  playing: false, time: 0, direction: 1, fading: false, sleep: null,
}))
const get = usePlayer.getState
const set = usePlayer.setState

export const useCurrent = () => usePlayer((s) => s.queue[s.index]?.song)
const item = () => get().queue[get().index]
const current = () => item()?.song
/** Platz hinter dem laufenden Song und allem, was schon von Hand eingereiht ist */
const afterQueued = () => {
  const { queue, index } = get()
  let at = index + 1
  while (queue[at]?.queued) at++
  return at
}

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

// --- Decks ------------------------------------------------------------------

let active: 0 | 1 = 0
const deck = () => decks[active]
const idle = () => decks[active === 0 ? 1 : 0]
let fadeTimer: ReturnType<typeof setTimeout> | undefined
let scrobbled = false
let announced = 0
let errors = 0
let extendedFor = 0

// --- Stelle im Song ----------------------------------------------------------

/** Eigener kleiner Eintrag, denn er ändert sich ständig und die Warteschlange kann lang sein. */
const PLACE = `${STORAGE}:stelle`
interface Place { id: string; time: number; at: number }
let placed: Place = { id: '', time: 0, at: 0 }
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }

/** Wohin die Stelle gespeichert wird. Die Handy-App hängt sich hier mit einem Speicher ein, der auch hartes Beenden übersteht. */
export const placeSavers: ((raw: string) => void)[] = [(raw) => { try { localStorage.setItem(PLACE, raw) } catch { /* Speicher voll oder gesperrt */ } }]
export const placeKey = PLACE

/** Übernimmt eine gespeicherte Stelle, wenn sie zum aktuellen Song passt und noch nichts läuft. */
export function takePlace(raw: string | null) {
  try {
    const p = JSON.parse(raw ?? 'null') as Place | null
    const song = current()
    if (!p || !song || p.id !== song.id || p.at <= placed.at || decks.some((d) => d.key)) return
    placed = p
    set({ time: p.time < song.duration - 5 ? Math.max(0, p.time) : 0 })
  } catch { /* unlesbar, dann von vorn */ }
}
function savePlace() {
  const song = current()
  if (!song || !deck().key) return
  placed = { id: song.id, time: get().time, at: Date.now() }
  const raw = JSON.stringify(placed)
  for (const save of placeSavers) save(raw)
}
takePlace(read(PLACE))
usePlayer.subscribe((s, old) => {
  const id = s.queue[s.index]?.song.id
  if (id !== placed.id || s.playing !== old.playing || Math.abs(s.time - placed.time) >= 3) savePlace()
})
addEventListener('pagehide', savePlace)
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlace() })

/** `remote`: vom Server, auch wenn der Song heruntergeladen ist */
function loadInto(d: Deck, q: QueueItem, startAt = 0, bitRate = get().bitRate, remote = false) {
  d.key = q.key
  const turn = ++d.turn
  if (d.url) URL.revokeObjectURL(d.url)
  d.url = undefined
  if (!remote && hasLocal(q.song.id)) {
    d.bitRate = 0
    d.offset = 0
    prepareDeck(d, q.song)
    d.ready = localAudio(q.song.id).then((blob) => {
      if (d.turn !== turn) return
      d.ready = null
      if (!blob) return loadInto(d, q, startAt, bitRate, true)
      d.url = URL.createObjectURL(blob)
      d.el.src = d.url
      if (startAt) d.el.currentTime = startAt
    })
    // Der vorige Song auf diesem Deck soll nicht weiterlaufen.
    d.el.pause()
    return
  }
  d.ready = null
  d.bitRate = bitRate
  d.offset = bitRate ? Math.floor(startAt) : 0
  prepareDeck(d, q.song)
  d.el.src = streamUrl(q.song.id, bitRate, d.offset)
  if (!bitRate && startAt) d.el.currentTime = startAt
}

const playDeck = (d: Deck): Promise<void> => (d.ready ? d.ready.then(() => d.el.play()) : d.el.play())

/** Beendet eine laufende Blende sofort. Nur das aktive Deck bleibt übrig. */
function settle() {
  clearTimeout(fadeTimer)
  idle().el.pause()
  if (get().fading) setFade(deck(), 1)
  set({ fading: false })
}

function load(startAt = 0, bitRate = get().bitRate, remote = false) {
  const q = item()
  if (!q) return
  settle()
  if (deck().key !== q.key) scrobbled = false
  loadInto(deck(), q, startAt, bitRate, remote)
  set({ time: startAt })
  updateMediaSession(q.song)
}

/** Zählt Start und Pause. Wer während des Ladens pausiert, will nicht, dass es gleich losgeht. */
let intent = 0
async function start() {
  const mine = ++intent
  const d = deck()
  try {
    if (d.ready) await d.ready
    if (mine !== intent || d !== deck()) return
    await d.el.play()
  } catch (err) {
    // Abgebrochen durch einen schnellen Songwechsel ist kein Fehler.
    if ((err as Error).name === 'NotAllowedError') set({ playing: false })
  }
}

/** Übergibt an das andere Deck, mit Blende oder ohne Pause. */
function handOver(index: number, seconds: number) {
  const q = get().queue[index]!
  settle()
  const from = deck()
  const to = idle()
  if (to.key !== q.key) loadInto(to, q)
  active = active === 0 ? 1 : 0
  scrobbled = false
  set({ index, time: 0, direction: 1 })
  updateMediaSession(q.song)
  persist()
  const fading = seconds > 0 && crossfade(from, to, seconds)
  set({ fading })
  if (fading) fadeTimer = setTimeout(settle, seconds * 1000 + 80)
  intent++
  playDeck(to).then(() => { if (!fading) from.el.pause() }).catch((err: Error) => {
    if (err.name !== 'NotAllowedError' || deck() !== to) return
    // iOS gibt das zweite Deck manchmal nicht frei. Dann übernimmt das erste.
    active = active === 0 ? 1 : 0
    load()
    void start()
  })
}

function go(index: number, play = true) {
  const direction = index < get().index ? -1 : 1
  const q = get().queue[index]
  if (!q) return
  if (play && idle().key === q.key) handOver(index, 0)
  else {
    set({ index, time: 0 })
    load()
    if (play) void start()
    persist()
  }
  set({ direction })
}

/** Ohne Verbindung läuft nur Heruntergeladenes. Alles andere wird übersprungen. */
const playable = (i: number) => !isOffline() || hasLocal(get().queue[i]!.song.id)
const upcoming = () => {
  const { queue, index, repeat } = get()
  for (let i = index + 1; i < queue.length; i++) if (playable(i)) return i
  if (repeat === 'all') for (let i = 0; i <= index && i < queue.length; i++) if (playable(i)) return i
  return -1
}
const before = () => {
  for (let i = get().index - 1; i >= 0; i--) if (playable(i)) return i
  return -1
}

/** Autoplay: hängt ähnliche Songs an, bevor die Warteschlange ausläuft. */
async function extend() {
  const q = get().queue.at(-1)
  if (!q || extendedFor === q.key) return
  extendedFor = q.key
  const known = new Set(get().queue.map((x) => x.song.id))
  const fresh = (list: Song[] = []) => list.filter((s) => !known.has(s.id))
  const similar = await nd<{ similarSongs2: { song?: Song[] } }>('getSimilarSongs2', { id: q.song.artistId ?? q.song.id, count: 30 }).catch(() => null)
  let songs = fresh(similar?.similarSongs2.song)
  if (songs.length < 5) {
    const random = await nd<{ randomSongs: { song?: Song[] } }>('getRandomSongs', { size: 20 }).catch(() => null)
    songs = [...songs, ...fresh(random?.randomSongs.song)]
  }
  if (get().queue.at(-1) !== q) return
  set({ queue: [...get().queue, ...wrap(songs.slice(0, 15))] })
  persist()
}

function stopAtEnd() {
  set({ sleep: null, playing: false, time: 0 })
  load()
}

async function advance(auto: boolean) {
  const { repeat, index } = get()
  if (auto && get().sleep === 'song') return stopAtEnd()
  if (auto && repeat === 'one') {
    load()
    scrobbled = false
    return void start()
  }
  if (upcoming() < 0 && settings().autoplay && repeat === 'off') await extend()
  const next = upcoming()
  if (next >= 0) return go(next)
  if (auto) {
    go(index, false)
    set({ playing: false })
  }
}

function tick(d: Deck) {
  const song = current()
  if (!song) return
  const time = d.offset + d.el.currentTime
  set({ time })
  if (!scrobbled && !settings().privat && song.duration > 30 && time > Math.min(song.duration / 2, 240)) {
    scrobbled = true
    void ndWrite('scrobble', { id: song.id, submission: 'true' }).catch(() => {})
  }
  const length = !d.bitRate && Number.isFinite(d.el.duration) ? d.el.duration : song.duration
  const left = length - time
  const { repeat, sleep, fading, queue } = get()
  if (d.el.paused || repeat === 'one' || sleep === 'song' || fading) return
  const next = upcoming()
  const fade = settings().crossfade
  if (left < fade + 15) {
    if (next < 0) { if (settings().autoplay && repeat === 'off') void extend(); return }
    if (idle().key !== queue[next]!.key) loadInto(idle(), queue[next]!)
  }
  if (next >= 0 && fade > 0 && left <= fade && left > 0.4 && length > fade * 2)
    handOver(next, Math.max(0.3, left - 0.1))
}

for (const d of decks) {
  const mine = (fn: () => void) => () => { if (d === deck()) fn() }
  d.el.volume = get().volume
  d.el.addEventListener('playing', mine(() => {
    errors = 0
    set({ playing: true })
    if (announced === d.key || settings().privat) return
    announced = d.key
    void ndWrite('scrobble', { id: d.song!.id, submission: 'false' }).catch(() => {})
  }))
  // Am Songende meldet der Browser kurz "pause". Das wäre nur ein Flackern in der Oberfläche.
  d.el.addEventListener('pause', mine(() => { if (!d.el.ended && !d.ready) set({ playing: false }) }))
  d.el.addEventListener('ended', mine(() => void advance(true)))
  d.el.addEventListener('timeupdate', mine(() => tick(d)))
  d.el.addEventListener('error', () => {
    if (!d.el.getAttribute('src')) return
    if (d !== deck()) { d.key = 0; return }
    const song = current()
    if (!song) return
    // Vielleicht ist nur der Weg zum Server weggebrochen. Dann hat onRoute den Song schon neu geladen.
    const { turn } = d
    if (isDirectRoute() && !d.url) void probe().then(() => { if (d.turn === turn && d === deck()) failed(d, song) })
    else failed(d, song)
  })
}
function failed(d: Deck, song: Song) {
  // Formate wie ALAC spielt nicht jeder Browser. Dann wandelt der Server um.
  if (!d.bitRate && !isOffline()) {
    load(get().time, 320, true)
    return void start()
  }
  set({ playing: false })
  toast(`„${song.title}“ lässt sich nicht abspielen`)
  if (++errors < 3 && upcoming() >= 0) void advance(false)
}

/**
 * Aus dem WLAN gegangen: Die alte Adresse antwortet nicht mehr. Der Song läuft an derselben Stelle über das Internet weiter.
 * Andersherum bleibt der laufende Song, wo er ist, erst der nächste kommt über das Heimnetz.
 */
onRoute((home) => {
  if (home) return
  if (!idle().url) idle().key = 0
  const d = deck()
  if (!d.key || d.url || d.ready) return
  const { playing, time } = get()
  load(time, d.bitRate)
  if (playing) void start()
})

/** iOS erlaubt Ton pro Element erst nach einem Tippen. Das zweite Deck wird dabei mit freigeschaltet. */
let unlocked = false
function unlock() {
  wake()
  if (unlocked) return
  unlocked = true
  const d = idle()
  if (d.key) return
  const silence = new Uint8Array(46)
  silence.set([82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0, 2, 0, 16, 0, 100, 97, 116, 97, 2, 0, 0, 0])
  const url = URL.createObjectURL(new Blob([silence], { type: 'audio/wav' }))
  d.el.src = url
  d.el.play().catch(() => {}).finally(() => URL.revokeObjectURL(url))
}

// --- Sleep-Timer ------------------------------------------------------------

const SLEEP_FADE_MS = 10_000
const applyVolume = (factor = 1) => { for (const d of decks) d.el.volume = get().volume * factor }
setInterval(() => {
  const { sleep } = get()
  if (typeof sleep !== 'number') return
  const left = sleep - Date.now()
  if (left > SLEEP_FADE_MS) return
  if (left > 0) return applyVolume(left / SLEEP_FADE_MS)
  settle()
  deck().el.pause()
  set({ sleep: null })
  applyVolume()
}, 250)

// --- Steuerung --------------------------------------------------------------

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
    if (isOffline()) {
      const first = songs[start]
      songs = songs.filter((s) => hasLocal(s.id))
      if (!songs.length) return toast('Offline geht nur, was du heruntergeladen hast')
      start = Math.max(0, songs.indexOf(first!))
    }
    unlock()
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
  /** Song-Radio: der Song und danach ähnliche. */
  async radio(song: Song) {
    unlock()
    try {
      const r = await nd<{ similarSongs2: { song?: Song[] } }>('getSimilarSongs2', { id: song.artistId ?? song.id, count: 40 })
      const similar = (r.similarSongs2.song ?? []).filter((s) => s.id !== song.id)
      set({ shuffle: false })
      player.play([song, ...similar])
      toast(similar.length ? `Radio zu „${song.title}“` : 'Navidrome kennt dazu keine ähnlichen Songs')
    } catch (err) { toastError(err) }
  },
  toggle() {
    if (!current()) return
    unlock()
    if (get().playing || deck().ready) {
      intent++
      set({ playing: false })
      settle()
      return deck().el.pause()
    }
    // Nach dem Öffnen steht hier noch die Stelle vom letzten Mal.
    if (item()!.key !== deck().key) load(get().time)
    void start()
  },
  pause() {
    intent++
    settle()
    deck().el.pause()
  },
  next() { unlock(); void advance(false) },
  prev() {
    unlock()
    if (get().time > 3 || before() < 0) return player.seek(0)
    go(before())
  },
  /** Sofort zum vorigen Song, ohne erst an den Anfang zu springen. Fürs Wischen. */
  back() {
    unlock()
    if (before() < 0) return player.seek(0)
    go(before())
  },
  jump(index: number) {
    if (!playable(index)) return toast('Dieser Song ist nicht heruntergeladen')
    unlock()
    go(index)
  },
  seek(time: number) {
    const song = current()
    if (!song) return
    settle()
    const d = deck()
    const t = Math.min(Math.max(0, time), Math.max(0, song.duration - 1))
    if (d.bitRate) {
      const wasPlaying = get().playing
      load(t, d.bitRate)
      if (wasPlaying) void start()
    } else {
      if (item()!.key !== d.key) load(t)
      if (d.ready) void d.ready.then(() => { d.el.currentTime = t })
      else d.el.currentTime = t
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
    const queue = [...get().queue]
    queue.splice(afterQueued(), 0, ...wrap(songs).map((q) => ({ ...q, queued: true })))
    set({ queue })
    persist()
    toast('Zur Warteschlange hinzugefügt')
  },
  remove(key: number) {
    const { queue, index } = get()
    const at = queue.findIndex((q) => q.key === key)
    if (at < 0 || at === index) return
    set({ queue: queue.filter((q) => q.key !== key), index: at < index ? index - 1 : index })
    persist()
  },
  /** Verschiebt einen Eintrag hinter dem laufenden Song. */
  move(from: number, to: number) {
    const { queue, index } = get()
    const target = Math.min(Math.max(to, index + 1), queue.length - 1)
    if (from <= index || from === target) return
    const next = [...queue]
    next.splice(target, 0, ...next.splice(from, 1))
    set({ queue: next })
    persist()
  },
  setVolume(volume: number) {
    set({ volume })
    applyVolume()
    persist()
  },
  setSleep(sleep: number | 'song' | null) {
    applyVolume()
    set({ sleep: typeof sleep === 'number' ? Date.now() + sleep * 60_000 : sleep })
  },
  /** Mischt nur, was noch kommt. Der laufende Song bleibt. */
  toggleShuffle() {
    const { shuffle, queue } = get()
    set({
      shuffle: !shuffle,
      queue: shuffle ? queue : [...queue.slice(0, afterQueued()), ...shuffled(queue.slice(afterQueued()))],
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
    idle().key = 0
    if (!current()) return
    load(time)
    if (playing) void start()
  },
  reset() {
    settle()
    for (const d of decks) {
      d.key = 0
      d.turn++
      d.ready = null
      d.el.pause()
      d.el.removeAttribute('src')
      d.el.load()
    }
    set({ queue: [], index: 0, time: 0, playing: false, source: null, sleep: null })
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
  on('pause', () => player.pause())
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
