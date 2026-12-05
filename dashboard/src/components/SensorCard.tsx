import { FlaskConical, Minus, Thermometer, TrendingDown, TrendingUp, Waves, Droplet, type LucideIcon } from 'lucide-react'
import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts'
import { SENSORS, THRESHOLDS, type SensorKey } from '../config.ts'
import type { ParamStatus } from '../lib/assessment.ts'
import { formatValue } from '../lib/format.ts'
import type { Reading } from '../lib/protocol.ts'
import { Badge, Card, type Tone } from './ui.tsx'

const ICONS: Record<SensorKey, LucideIcon> = { ph: FlaskConical, turbidity: Waves, tds: Droplet, temperature: Thermometer }

const LIMIT_TEXT: Record<SensorKey, string> = {
  ph: `Normal ${THRESHOLDS.ph.warnMin} – ${THRESHOLDS.ph.warnMax}`,
  turbidity: `Normal ≤ ${THRESHOLDS.turbidity.warnMax} NTU`,
  tds: `Normal ≤ ${THRESHOLDS.tds.warnMax} ppm`,
  temperature: 'Monitored only (not in assessment)',
}

const STATUS: Record<ParamStatus | 'monitor' | 'notice', { tone: Tone; label: string }> = {
  normal: { tone: 'good', label: 'Normal' },
  warning: { tone: 'warning', label: 'Warning' },
  critical: { tone: 'critical', label: 'Critical' },
  monitor: { tone: 'neutral', label: 'Monitored' },
  notice: { tone: 'info', label: 'Outside typical' },
}

/** Compare the latest value with the average of the few readings before it. */
function trendOf(values: number[], key: SensorKey): 'up' | 'down' | 'flat' {
  if (values.length < 3) return 'flat'
  const latest = values[values.length - 1]
  const prev = values.slice(-6, -1)
  const avg = prev.reduce((a, b) => a + b, 0) / prev.length
  const epsilon = SENSORS[key].step / 2
  if (latest - avg > epsilon) return 'up'
  if (avg - latest > epsilon) return 'down'
  return 'flat'
}

export function SensorCard({
  sensorKey,
  reading,
  history,
  status,
  fresh,
}: {
  sensorKey: SensorKey
  reading: Reading | null
  history: Reading[]
  status: ParamStatus | 'monitor' | 'notice' | null
  fresh: boolean
}) {
  const meta = SENSORS[sensorKey]
  const Icon = ICONS[sensorKey]
  const spark = history.slice(-40).map((r) => ({ ts: r.ts, v: r[sensorKey] }))
  const trend = trendOf(spark.map((p) => p.v), sensorKey)
  const s = status ? STATUS[status] : null
  const accent =
    !fresh || !s ? 'border-t-slate-300' : s.tone === 'critical' ? 'border-t-red-500' : s.tone === 'warning' ? 'border-t-orange-500' : s.tone === 'good' ? 'border-t-emerald-500' : 'border-t-blue-500'
  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus

  return (
    <Card className={`border-t-4 ${accent} p-5`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-slate-100 p-2 text-navy-700">
            <Icon className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-navy-900">{meta.label}</h3>
            <p className="text-xs text-slate-500">{LIMIT_TEXT[sensorKey]}</p>
          </div>
        </div>
        {fresh && s ? <Badge tone={s.tone} dot>{s.label}</Badge> : reading ? <Badge tone="warning">Stale</Badge> : <Badge tone="neutral">No data</Badge>}
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <p className={`font-mono text-4xl font-semibold tracking-tight ${fresh ? 'text-navy-900' : 'text-slate-400'}`}>
          {reading ? formatValue(sensorKey, reading[sensorKey]) : '—'}
          <span className="ml-1.5 font-sans text-base font-medium text-slate-500">{meta.unit}</span>
        </p>
        <div className="flex items-center gap-1 text-xs text-slate-500" title="Latest reading vs. average of the previous five">
          <TrendIcon className="h-4 w-4" aria-hidden />
          {trend === 'up' ? 'Rising' : trend === 'down' ? 'Falling' : 'Steady'}
        </div>
      </div>

      <div className="mt-3 h-12" aria-label={`${meta.label} recent trend`}>
        {spark.length > 1 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={spark} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
              <YAxis hide domain={['dataMin', 'dataMax']} />
              <Line type="monotone" dataKey="v" stroke={fresh ? '#2563eb' : '#94a3b8'} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center rounded bg-slate-50 text-xs text-slate-400">Trend appears after a few readings</div>
        )}
      </div>
    </Card>
  )
}
