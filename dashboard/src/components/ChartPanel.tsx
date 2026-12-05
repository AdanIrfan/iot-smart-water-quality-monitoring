import { LineChart as LineChartIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { SENSOR_KEYS, SENSORS, STALE_AFTER_MS, THRESHOLDS, type SensorKey } from '../config.ts'
import { formatDateTime, formatTime, formatValue } from '../lib/format.ts'
import type { Reading } from '../lib/protocol.ts'
import { Card, CardHeader } from './ui.tsx'

const RANGES = [
  { id: '5m', label: '5 min', ms: 5 * 60_000 },
  { id: '15m', label: '15 min', ms: 15 * 60_000 },
  { id: 'all', label: 'All stored', ms: Infinity },
] as const

interface Point {
  ts: number
  v: number | null
  mode?: string
}

function referenceLines(key: SensorKey) {
  const warn = { stroke: '#ea580c', strokeDasharray: '5 4', strokeWidth: 1 }
  const crit = { stroke: '#dc2626', strokeDasharray: '2 3', strokeWidth: 1 }
  const label = (value: string, fill: string) => ({ value, position: 'insideTopRight' as const, fontSize: 10, fill })
  switch (key) {
    case 'ph':
      return [
        <ReferenceLine key="wmin" y={THRESHOLDS.ph.warnMin} {...warn} label={label(`min ${THRESHOLDS.ph.warnMin}`, '#c2410c')} />,
        <ReferenceLine key="wmax" y={THRESHOLDS.ph.warnMax} {...warn} label={label(`max ${THRESHOLDS.ph.warnMax}`, '#c2410c')} />,
      ]
    case 'turbidity':
      return [
        <ReferenceLine key="w" y={THRESHOLDS.turbidity.warnMax} {...warn} label={label(`limit ${THRESHOLDS.turbidity.warnMax}`, '#c2410c')} />,
        <ReferenceLine key="c" y={THRESHOLDS.turbidity.critMax} {...crit} label={label(`critical ${THRESHOLDS.turbidity.critMax}`, '#b91c1c')} />,
      ]
    case 'tds':
      return [
        <ReferenceLine key="w" y={THRESHOLDS.tds.warnMax} {...warn} label={label(`limit ${THRESHOLDS.tds.warnMax}`, '#c2410c')} />,
        <ReferenceLine key="c" y={THRESHOLDS.tds.critMax} {...crit} label={label(`critical ${THRESHOLDS.tds.critMax}`, '#b91c1c')} />,
      ]
    default:
      return []
  }
}

export function ChartPanel({ history, now }: { history: Reading[]; now: number }) {
  const [sensor, setSensor] = useState<SensorKey>('ph')
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('5m')
  const meta = SENSORS[sensor]
  const windowMs = RANGES.find((r) => r.id === range)!.ms

  const data = useMemo(() => {
    const from = now - windowMs
    const points: Point[] = []
    let prevTs: number | null = null
    for (const r of history) {
      if (r.ts < from) continue
      // Break the line across gaps (device offline / dashboard closed)
      if (prevTs !== null && r.ts - prevTs > STALE_AFTER_MS) points.push({ ts: prevTs + 1, v: null })
      points.push({ ts: r.ts, v: r[sensor], mode: r.mode })
      prevTs = r.ts
    }
    return points
  }, [history, sensor, windowMs, now])

  const values = data.filter((p) => p.v !== null).map((p) => p.v as number)
  const stats = values.length
    ? { min: Math.min(...values), max: Math.max(...values), avg: values.reduce((a, b) => a + b, 0) / values.length }
    : null

  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        icon={<LineChartIcon className="h-4 w-4" />}
        title="Live sensor history"
        subtitle="Updates on every MQTT telemetry message · dashed lines mark thresholds"
        actions={
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button
                key={r.id}
                onClick={() => setRange(r.id)}
                className={`rounded-md px-2.5 py-1 font-medium ${range === r.id ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-500 hover:text-navy-900'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />
      <div className="flex flex-wrap gap-1 border-b border-slate-100 px-5 pt-3" role="tablist" aria-label="Sensor">
        {SENSOR_KEYS.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={sensor === k}
            onClick={() => setSensor(k)}
            className={`-mb-px border-b-2 px-3 pb-2 text-sm font-medium ${sensor === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-navy-900'}`}
          >
            {SENSORS[k].label} <span className="text-xs text-slate-400">({SENSORS[k].unit})</span>
          </button>
        ))}
      </div>

      <div className="flex min-h-72 flex-1 flex-col px-3 pb-2 pt-4 [&>div]:flex-1">
        {data.length < 2 ? (
          <div className="flex h-full min-h-72 items-center justify-center text-sm text-slate-400">Not enough readings in this time range yet.</div>
        ) : (
          <div className="h-full min-h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 4 }}>
                <CartesianGrid stroke="#eef2f7" vertical={false} />
                <XAxis
                  dataKey="ts"
                  type="number"
                  scale="time"
                  domain={['dataMin', 'dataMax']}
                  tickFormatter={formatTime}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  stroke="#cbd5e1"
                  minTickGap={40}
                />
                <YAxis
                  width={56}
                  domain={['auto', 'auto']}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  stroke="#cbd5e1"
                  tickFormatter={(v: number) => v.toFixed(sensor === 'tds' ? 0 : 1)}
                  label={{ value: meta.unit, angle: -90, position: 'insideLeft', fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip
                  labelFormatter={(ts) => formatDateTime(Number(ts))}
                  formatter={(v, _name, item) => [
                    `${formatValue(sensor, Number(v))} ${meta.unit}`,
                    `${meta.label}${(item?.payload as Point | undefined)?.mode ? ` · ${(item.payload as Point).mode}` : ''}`,
                  ]}
                  contentStyle={{ borderRadius: 8, borderColor: '#e2e8f0', fontSize: 12 }}
                  cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }}
                />
                {referenceLines(sensor)}
                <Line
                  type="monotone"
                  dataKey="v"
                  name={meta.label}
                  stroke="#2563eb"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <dl className="grid grid-cols-4 gap-2 border-t border-slate-100 px-5 py-3 text-xs">
        {[
          ['Readings', values.length.toString()],
          ['Min', stats ? `${formatValue(sensor, stats.min)} ${meta.unit}` : '—'],
          ['Max', stats ? `${formatValue(sensor, stats.max)} ${meta.unit}` : '—'],
          ['Average', stats ? `${formatValue(sensor, stats.avg)} ${meta.unit}` : '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-slate-400">{k}</dt>
            <dd className="font-mono font-medium text-navy-900">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
