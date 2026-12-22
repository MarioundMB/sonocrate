import { describe, expect, it } from 'vitest'
import { choose, levels, lower, Meter } from '../web/src/lib/quality.ts'

describe('Automatische Tonqualität', () => {
  const flac = { bitRate: 950 }
  it('nimmt das Beste, was sicher läuft', () => {
    expect([null, 20_000, 1000, 400, 200, 10].map((k) => choose(flac, k))).toEqual([0, 0, 320, 192, 128, 96])
    // Eine kleine MP3 wird durch Umwandeln nicht besser.
    expect(levels({ bitRate: 192 })).toEqual([0, 128, 96])
    expect(levels({ bitRate: 96 })).toEqual([0])
    expect(choose({ bitRate: 320 }, 400)).toBe(192)
  })
  it('geht beim Stocken immer mindestens eine Stufe tiefer, bis es nicht mehr geht', () => {
    expect(lower(flac, 0, null)).toBe(320)
    // Die Schätzung war zu gut. Trotzdem darf es nicht bei derselben Stufe bleiben.
    expect(lower(flac, 320, 5000)).toBe(192)
    expect(lower(flac, 0, 200)).toBe(128)
    expect(lower(flac, 0, 20)).toBe(96)
    expect(lower(flac, 96, 20)).toBeNull()
    expect(lower({ bitRate: 192 }, 0, null)).toBe(128)
  })
  it('lernt aus dem Laden und erholt sich wieder', () => {
    const m = new Meter()
    m.add(125_000, 1000)
    expect(m.kbit).toBe(1000)
    m.add(25_000, 1000)
    expect(choose(flac, m.kbit)).toBe(128)
    // Ein einzelner guter Wert reicht für den Sprung, weil er weit darüber liegt.
    m.add(400_000, 100)
    expect(choose(flac, m.kbit)).toBe(0)
    m.stalled(950)
    expect(choose(flac, m.kbit)).toBe(320)
    m.reset()
    expect(choose(flac, m.kbit)).toBe(0)
  })
})
