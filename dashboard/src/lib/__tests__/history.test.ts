import { describe, expect, it } from 'vitest'
import { MAX_HISTORY } from '../../config.ts'
import { appendReading, loadHistory, saveHistory, toCsv } from '../history.ts'
import type { Reading } from '../protocol.ts'

const r = (ts: number, extra: Partial<Reading> = {}): Reading => ({ ts, ph: 7, turbidity: 2, tds: 250, temperature: 25, mode: 'SIMULATION', ...extra })

describe('history', () => {
  it('caps the rolling history', () => {
    let h: Reading[] = []
    for (let i = 0; i < MAX_HISTORY + 5; i++) h = appendReading(h, r(i))
    expect(h).toHaveLength(MAX_HISTORY)
    expect(h[0].ts).toBe(5)
  })

  it('round-trips through storage and drops corrupt entries', () => {
    const mem = new Map<string, string>()
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    saveHistory([r(1), r(2)], storage)
    expect(loadHistory(storage)).toHaveLength(2)
    mem.set([...mem.keys()][0], JSON.stringify([r(3), { ts: 'x' }, null]))
    expect(loadHistory(storage)).toEqual([r(3)])
    mem.set([...mem.keys()][0], '{broken')
    expect(loadHistory(storage)).toEqual([])
  })

  it('exports CSV with a header row', () => {
    const csv = toCsv([r(Date.UTC(2026, 0, 1), { led: 'GREEN', thresholdAlert: false, predictiveAlert: false, seq: 7 })])
    const [header, row] = csv.trim().split('\n')
    expect(header).toBe('timestamp_iso,device_mode,ph,turbidity_ntu,tds_ppm,temperature_c,led,threshold_alert,predictive_alert,seq')
    expect(row).toBe('2026-01-01T00:00:00.000Z,SIMULATION,7,2,250,25,GREEN,false,false,7')
  })
})
