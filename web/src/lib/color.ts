import { useEffect, useState } from 'react'
import { isApp } from './server'

const cache = new Map<string, string>()

/** Kräftigste Farbe eines Covers, abgedunkelt für den Verlauf hinter Überschriften. */
export function useCoverColor(url?: string): string {
  const [color, setColor] = useState(url ? cache.get(url) : undefined)
  useEffect(() => {
    if (!url) return setColor(undefined)
    if (cache.has(url)) return setColor(cache.get(url))
    let live = true
    const img = new Image()
    img.onload = () => {
      const c = pick(img)
      cache.set(url, c)
      if (live) setColor(c)
    }
    if (isApp) img.crossOrigin = 'anonymous'
    img.src = url
    return () => { live = false }
  }, [url])
  return color ?? 'rgb(64 64 64)'
}

function pick(img: HTMLImageElement): string {
  const n = 24
  const canvas = Object.assign(document.createElement('canvas'), { width: n, height: n })
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, n, n)
  const px = ctx.getImageData(0, 0, n, n).data
  let r = 0, g = 0, b = 0, sum = 0
  for (let i = 0; i < px.length; i += 4) {
    const [pr, pg, pb] = [px[i]!, px[i + 1]!, px[i + 2]!]
    const max = Math.max(pr, pg, pb)
    const weight = 0.02 + ((max - Math.min(pr, pg, pb)) / 255) ** 2
    r += pr * weight; g += pg * weight; b += pb * weight; sum += weight
  }
  ;[r, g, b] = [r / sum, g / sum, b / sum]
  // Weiße Schrift muss darauf lesbar bleiben.
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const k = Math.min(1, 90 / Math.max(luminance, 1))
  return `rgb(${Math.round(r * k)} ${Math.round(g * k)} ${Math.round(b * k)})`
}
