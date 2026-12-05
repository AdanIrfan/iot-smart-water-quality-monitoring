import { AlertOctagon, AlertTriangle, Bell, CheckCircle2, Info, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatTime } from '../lib/format.ts'
import type { AlertEvent, AlertSeverity } from '../lib/monitor.ts'
import { Button, Card, CardHeader } from './ui.tsx'

const SEVERITY: Record<AlertSeverity, { icon: typeof Info; color: string; bg: string }> = {
  critical: { icon: AlertOctagon, color: 'text-red-600', bg: 'bg-red-50' },
  warning: { icon: AlertTriangle, color: 'text-orange-500', bg: 'bg-orange-50' },
  success: { icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-emerald-50' },
  info: { icon: Info, color: 'text-sky-600', bg: 'bg-sky-50' },
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'alerts', label: 'Warnings & critical' },
  { id: 'quality', label: 'Water quality' },
  { id: 'system', label: 'Device & MQTT' },
] as const

export function AlertPanel({ alerts, onClear }: { alerts: AlertEvent[]; onClear: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all')
  const shown = alerts.filter((a) =>
    filter === 'all'
      ? true
      : filter === 'alerts'
        ? a.severity === 'warning' || a.severity === 'critical'
        : filter === 'quality'
          ? a.category === 'quality'
          : a.category === 'device' || a.category === 'mqtt' || a.category === 'command',
  )
  const activeCritical = alerts.filter((a) => a.severity === 'critical').length

  return (
    <Card className="flex h-full max-h-[34rem] flex-col">
      <CardHeader
        icon={<Bell className="h-4 w-4" />}
        title="Alerts & events"
        subtitle={`${alerts.length} events this session${activeCritical ? ` · ${activeCritical} critical` : ''}`}
        actions={
          <Button size="sm" variant="ghost" onClick={onClear} disabled={alerts.length === 0} title="Clear event log">
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1 px-5 pt-3">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${filter === f.id ? 'bg-navy-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ol className="mt-2 flex-1 space-y-1 overflow-y-auto px-3 pb-3" aria-live="polite">
        {shown.length === 0 && <li className="px-2 py-8 text-center text-sm text-slate-400">No events.</li>}
        {shown.map((a) => {
          const s = SEVERITY[a.severity]
          const Icon = s.icon
          return (
            <li key={a.id} className="flex gap-3 rounded-lg px-2 py-2 hover:bg-slate-50">
              <div className={`mt-0.5 h-fit rounded-md p-1 ${s.bg}`}>
                <Icon className={`h-4 w-4 ${s.color}`} aria-label={a.severity} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-navy-900">{a.title}</p>
                  <time className="shrink-0 font-mono text-[11px] text-slate-400">{formatTime(a.ts)}</time>
                </div>
                {a.detail && <p className="mt-0.5 break-words text-xs text-slate-500">{a.detail}</p>}
              </div>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
