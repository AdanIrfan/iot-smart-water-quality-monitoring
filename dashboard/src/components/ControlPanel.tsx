import { CheckCircle2, CircleDashed, FlaskConical, Loader2, Minus, Plus, Send, SlidersHorizontal, Wrench, XCircle } from 'lucide-react'
import { useState } from 'react'
import { PRESETS, SENSOR_KEYS, SENSORS, type SensorKey, type SensorValues } from '../config.ts'
import { formatTime, formatValue } from '../lib/format.ts'
import type { PendingCommand } from '../lib/monitor.ts'
import { normalizeTarget, type Reading } from '../lib/protocol.ts'
import { Badge, Button, Card, CardHeader } from './ui.tsx'

const PHASE = {
  sent: { icon: Loader2, spin: true, tone: 'info', label: 'Sent — waiting for ESP32 acknowledgement…' },
  acknowledged: { icon: Loader2, spin: true, tone: 'info', label: 'ESP32 acknowledged — waiting for confirming telemetry…' },
  confirmed: { icon: CheckCircle2, spin: false, tone: 'good', label: 'Confirmed by ESP32 telemetry' },
  rejected: { icon: XCircle, spin: false, tone: 'critical', label: 'Rejected by ESP32' },
  timeout: { icon: XCircle, spin: false, tone: 'warning', label: 'No confirmation from ESP32 (timed out)' },
  failed: { icon: XCircle, spin: false, tone: 'critical', label: 'Could not publish command' },
} as const

const PRESET_TONE: Record<string, string> = {
  good: 'border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50',
  moderate: 'border-orange-200 hover:border-orange-400 hover:bg-orange-50',
  poor: 'border-red-200 hover:border-red-400 hover:bg-red-50',
}

const DEFAULT_TARGET: SensorValues = PRESETS[0].values

function SensorControl({
  sensorKey,
  value,
  actual,
  disabled,
  onChange,
}: {
  sensorKey: SensorKey
  value: number
  actual: number | null
  disabled: boolean
  onChange: (v: number) => void
}) {
  const m = SENSORS[sensorKey]
  const set = (v: number) => onChange(normalizeTarget({ ...DEFAULT_TARGET, [sensorKey]: v })[sensorKey])
  const differs = actual !== null && Math.abs(actual - value) > m.step / 2
  const id = `ctl-${sensorKey}`
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-navy-900">
          {m.label} <span className="text-xs text-slate-400">({m.unit})</span>
        </label>
        <span className="text-[11px] text-slate-400">
          {m.min} – {m.max}
        </span>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => set(value - m.step)} disabled={disabled || value <= m.min} title={`Decrease by ${m.step}`}>
          <Minus className="h-3.5 w-3.5" />
        </Button>
        <input
          id={id}
          type="range"
          min={m.min}
          max={m.max}
          step={m.step}
          value={value}
          disabled={disabled}
          onChange={(e) => set(Number(e.target.value))}
        />
        <Button size="sm" variant="secondary" onClick={() => set(value + m.step)} disabled={disabled || value >= m.max} title={`Increase by ${m.step}`}>
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-md bg-blue-50 px-2 py-1.5">
          <p className="text-blue-600">Target</p>
          <p className="font-mono text-base font-semibold text-blue-800">
            {formatValue(sensorKey, value)} <span className="text-xs font-normal">{m.unit}</span>
          </p>
        </div>
        <div className={`rounded-md px-2 py-1.5 ${differs ? 'bg-orange-50' : 'bg-slate-50'}`}>
          <p className={differs ? 'text-orange-600' : 'text-slate-500'}>ESP32 actual</p>
          <p className="font-mono text-base font-semibold text-navy-900">
            {actual === null ? '—' : formatValue(sensorKey, actual)} <span className="text-xs font-normal text-slate-500">{m.unit}</span>
          </p>
        </div>
      </div>
    </div>
  )
}

export function ControlPanel({
  reading,
  fresh,
  connected,
  command,
  onApply,
  onHardware,
}: {
  reading: Reading | null
  fresh: boolean
  connected: boolean
  command: PendingCommand | null
  onApply: (values: SensorValues) => void
  onHardware: () => void
}) {
  const [target, setTarget] = useState<SensorValues>(DEFAULT_TARGET)
  const [selectedPreset, setSelectedPreset] = useState<string | null>('good')
  const busy = command?.phase === 'sent' || command?.phase === 'acknowledged'
  const mode = reading?.mode
  const actual = (k: SensorKey) => (reading && fresh ? reading[k] : null)
  const unsent = SENSOR_KEYS.some((k) => {
    const a = actual(k)
    return mode !== 'SIMULATION' || a === null || Math.abs(a - target[k]) > SENSORS[k].step / 2
  })

  const phase = command ? PHASE[command.phase] : null
  const PhaseIcon = phase?.icon

  return (
    <Card>
      <CardHeader
        icon={<SlidersHorizontal className="h-4 w-4" />}
        title="Sensor simulation control"
        subtitle="Targets are sent to the ESP32 over MQTT; values change only after the device confirms"
        actions={
          <>
            <Badge tone={mode === 'SIMULATION' ? 'primary' : 'neutral'}>
              {mode === 'SIMULATION' ? <FlaskConical className="h-3 w-3" /> : <Wrench className="h-3 w-3" />}
              Device mode: {mode && mode !== 'UNKNOWN' ? mode : 'unknown'}
            </Badge>
            <Button size="sm" variant="secondary" onClick={onHardware} disabled={!connected || busy || mode === 'HARDWARE'} title="Resume potentiometer + DS18B20 readings">
              <Wrench className="h-3.5 w-3.5" /> Return to hardware mode
            </Button>
          </>
        }
      />

      <div className="space-y-5 p-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Preset scenarios</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  setTarget(p.values)
                  setSelectedPreset(p.id)
                }}
                className={`rounded-lg border-2 px-3 py-2.5 text-left transition-colors ${PRESET_TONE[p.id]} ${selectedPreset === p.id ? 'ring-2 ring-blue-500 ring-offset-1' : ''}`}
              >
                <p className="text-sm font-semibold text-navy-900">{p.label}</p>
                <p className="text-xs text-slate-500">{p.description}</p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  pH {p.values.ph} · {p.values.turbidity} NTU · {p.values.tds} ppm · {p.values.temperature} °C
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {SENSOR_KEYS.map((k) => (
            <SensorControl
              key={k}
              sensorKey={k}
              value={target[k]}
              actual={actual(k)}
              disabled={!connected}
              onChange={(v) => {
                setTarget((t) => ({ ...t, [k]: v }))
                setSelectedPreset(null)
              }}
            />
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="min-h-6 text-sm">
            {command && phase && PhaseIcon ? (
              <span className="flex items-center gap-2">
                <PhaseIcon className={`h-4 w-4 ${phase.spin ? 'animate-spin text-blue-600' : phase.tone === 'good' ? 'text-emerald-600' : phase.tone === 'warning' ? 'text-orange-500' : 'text-red-600'}`} />
                <span className="text-navy-900">{phase.label}</span>
                {command.reason && <code className="rounded bg-slate-100 px-1.5 text-xs">{command.reason}</code>}
                <span className="text-xs text-slate-400">({formatTime(command.updatedAt)})</span>
              </span>
            ) : unsent ? (
              <span className="flex items-center gap-2 text-slate-500">
                <CircleDashed className="h-4 w-4" /> Targets not yet applied to the device
              </span>
            ) : null}
          </div>
          <Button variant="primary" onClick={() => onApply(target)} disabled={!connected || busy}>
            <Send className="h-4 w-4" /> Apply to ESP32
          </Button>
        </div>
        {!connected && <p className="text-xs text-orange-600">Controls are disabled while the dashboard is not connected to the MQTT broker.</p>}
      </div>
    </Card>
  )
}
