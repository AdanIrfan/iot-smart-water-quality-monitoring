// Browser-local reading history (localStorage) and CSV export.
// This history lives only in this browser profile; nothing is stored server-side.
import { MAX_HISTORY } from '../config.ts'
import type { Reading } from './protocol.ts'

const STORAGE_KEY = 'wq-dashboard:history:v1'

export function loadHistory(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Reading[] {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (r): r is Reading =>
          r !== null &&
          typeof r === 'object' &&
          ['ts', 'ph', 'turbidity', 'tds', 'temperature'].every((k) => Number.isFinite((r as Record<string, unknown>)[k])),
      )
      .slice(-MAX_HISTORY)
  } catch {
    return []
  }
}

export function saveHistory(history: Reading[], storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(history.slice(-MAX_HISTORY)))
  } catch {
    // Storage full or disabled (private mode): keep history in memory only.
  }
}

export function appendReading(history: Reading[], reading: Reading): Reading[] {
  const next = history.length >= MAX_HISTORY ? history.slice(history.length - MAX_HISTORY + 1) : history.slice()
  next.push(reading)
  return next
}

const CSV_COLUMNS = [
  'timestamp_iso',
  'device_mode',
  'ph',
  'turbidity_ntu',
  'tds_ppm',
  'temperature_c',
  'led',
  'threshold_alert',
  'predictive_alert',
  'seq',
] as const

const csvCell = (v: unknown): string => {
  if (v === undefined || v === null) return ''
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(history: Reading[]): string {
  const rows = history.map((r) =>
    [
      new Date(r.ts).toISOString(),
      r.mode,
      r.ph,
      r.turbidity,
      r.tds,
      r.temperature,
      r.led,
      r.thresholdAlert,
      r.predictiveAlert,
      r.seq,
    ]
      .map(csvCell)
      .join(','),
  )
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n'
}

export function downloadCsv(history: Reading[]): void {
  const blob = new Blob([toCsv(history)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `water-quality-history-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
