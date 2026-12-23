import { describe, expect, it } from 'vitest'
import { autoLimit, evict, goodEnough, mark, type Cached } from '../web/src/lib/cache-rules.ts'

const flac = { duration: 200, bitRate: 900, suffix: 'flac' }
const entry = (id: string, at: number, bytes = 10, level = 0): Cached => ({ id, at, bytes, level, mark: mark(flac) })

describe('Zwischenspeicher', () => {
  it('wirft zuerst weg, was am längsten nicht zu hören war', () => {
    const all = [entry('neu', 3), entry('alt', 1), entry('mittel', 2)]
    expect(evict(all, 30)).toEqual([])
    expect(evict(all, 25)).toEqual(['alt'])
    expect(evict(all, 5, new Set(['alt']))).toEqual(['mittel', 'neu'])
    expect(evict(all, 0)).toHaveLength(3)
  })
  it('nimmt nur, was mindestens so gut klingt wie vom Server', () => {
    expect(goodEnough(entry('a', 1), flac, 0)).toBe(true)
    expect(goodEnough(entry('a', 1, 10, 192), flac, 0)).toBe(false)
    expect(goodEnough(entry('a', 1, 10, 192), flac, 320)).toBe(false)
    expect(goodEnough(entry('a', 1, 10, 192), flac, 128)).toBe(true)
    expect(goodEnough(undefined, flac, 128)).toBe(false)
    // Apple Lossless kommt immer umgewandelt, besser wird es nicht.
    const alac = { duration: 200, bitRate: 900, suffix: 'm4a' }
    expect(goodEnough({ ...entry('a', 1, 10, 320), mark: mark(alac) }, alac, 0)).toBe(true)
  })
  it('merkt, wenn auf dem Server eine andere Datei liegt', () => {
    expect(goodEnough(entry('a', 1), { ...flac, bitRate: 1400 }, 0)).toBe(false)
  })
  it('nimmt ein Zehntel des freien Platzes, höchstens 10 GB', () => {
    expect([autoLimit(5e9), autoLimit(500e9), autoLimit(-1)]).toEqual([5e8, 1e10, 0])
  })
})
