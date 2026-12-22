/** Was gespielt werden soll. `url` zeigt auf unseren Server und gilt nur für diesen einen Song. */
export interface Track { url: string; mime: string; title: string; artist: string; album: string; cover?: string; duration: number; at: number; play: boolean }
export interface Status { playing?: boolean; time?: number; volume?: number; ended?: boolean; error?: string; /** Jemand anderes hat übernommen */ lost?: boolean }
/** Ein Lautsprecher, egal welche Sprache er spricht */
export interface Driver {
  onStatus: (s: Status) => void
  load(track: Track): Promise<void>
  play(): Promise<void>
  pause(): Promise<void>
  seek(time: number): Promise<void>
  volume(level: number): Promise<void>
  close(): void
}
export class SpeakerError extends Error {}
export interface SpeakerInfo { id: string; name: string; type: 'cast' | 'dlna'; host: string; port: number; /** DLNA: Pfade für Wiedergabe und Lautstärke */ transport?: string; rendering?: string }
