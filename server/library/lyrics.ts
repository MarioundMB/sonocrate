export interface Lyrics { synced: boolean; lang: string; line: { start?: number; value: string }[] }

/** Liest LRC mit Zeitmarken oder einfachen Text. */
export function parseLyrics(text: string): Lyrics | null {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const offset = Number(/^\[offset:\s*([+-]?\d+)\]/im.exec(text)?.[1] ?? 0)
  const timed: { start: number; value: string }[] = []
  for (const row of rows) {
    const marks = [...row.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)]
    if (!marks.length) continue
    const value = row.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim()
    for (const m of marks)
      timed.push({ start: Math.max(0, Math.round((Number(m[1]) * 60 + Number(m[2]!.replace(':', '.'))) * 1000) - offset), value })
  }
  if (timed.length) return { synced: true, lang: 'xxx', line: timed.sort((a, b) => a.start - b.start) }
  const line = rows.filter((r) => !/^\[\w+:.*\]$/.test(r)).map((r) => ({ value: r.trim() }))
  return line.some((l) => l.value) ? { synced: false, lang: 'xxx', line } : null
}
