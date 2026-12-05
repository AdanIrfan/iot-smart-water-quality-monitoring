import { Database, Download, HardDrive, Trash2 } from 'lucide-react'
import { MAX_HISTORY } from '../config.ts'
import { assess } from '../lib/assessment.ts'
import { downloadCsv } from '../lib/history.ts'
import { formatDateTime, formatTime } from '../lib/format.ts'
import type { Reading } from '../lib/protocol.ts'
import { Badge, Button, Card, CardHeader } from './ui.tsx'

export function HistoryPanel({ history, onClear }: { history: Reading[]; onClear: () => void }) {
  const recent = history.slice(-10).reverse()
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        icon={<Database className="h-4 w-4" />}
        title="Reading history"
        subtitle={`${history.length} of max ${MAX_HISTORY} readings retained`}
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => downloadCsv(history)} disabled={history.length === 0}>
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={history.length === 0}
              onClick={() => {
                if (window.confirm('Delete all readings stored in this browser?')) onClear()
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </Button>
          </>
        }
      />
      <div className="flex items-start gap-2 bg-slate-50 px-5 py-2.5 text-xs text-slate-500">
        <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <p>
          Stored <strong>locally in this browser</strong> (localStorage) — not on a server. Only readings received while this page was open
          are kept; other browsers have their own history.
          {history.length > 0 && <> Oldest: {formatDateTime(history[0].ts)}.</>}
        </p>
      </div>
      <div className="flex-1 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 text-slate-400">
            <tr>
              <th className="px-5 py-2 font-medium">Time</th>
              <th className="px-2 py-2 font-medium">Mode</th>
              <th className="px-2 py-2 text-right font-medium">pH</th>
              <th className="px-2 py-2 text-right font-medium">NTU</th>
              <th className="px-2 py-2 text-right font-medium">ppm</th>
              <th className="px-2 py-2 text-right font-medium">°C</th>
              <th className="px-5 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="font-mono text-navy-900">
            {recent.length === 0 && (
              <tr>
                <td colSpan={7} className="px-5 py-8 text-center font-sans text-slate-400">
                  No readings stored yet.
                </td>
              </tr>
            )}
            {recent.map((r) => {
              const level = assess(r).level
              return (
                <tr key={`${r.ts}-${r.seq ?? ''}`} className="border-b border-slate-50 last:border-0">
                  <td className="px-5 py-1.5">{formatTime(r.ts)}</td>
                  <td className="px-2 py-1.5 font-sans text-slate-500">{r.mode === 'SIMULATION' ? 'SIM' : r.mode === 'HARDWARE' ? 'HW' : '—'}</td>
                  <td className="px-2 py-1.5 text-right">{r.ph.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-right">{r.turbidity.toFixed(2)}</td>
                  <td className="px-2 py-1.5 text-right">{r.tds.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-right">{r.temperature.toFixed(1)}</td>
                  <td className="px-5 py-1.5 font-sans">
                    <Badge tone={level === 'GOOD' ? 'good' : level === 'WARNING' ? 'warning' : 'critical'}>{level}</Badge>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
