import { Clock, Cpu, Droplets, Plug, PlugZap, Radio, Wrench, FlaskConical } from 'lucide-react'
import { DEVICE_ID, MQTT_URL } from '../config.ts'
import { formatAgo, formatTime } from '../lib/format.ts'
import type { ConnectionState, Liveness, MonitorState } from '../lib/monitor.ts'
import { Badge, Button, type Tone } from './ui.tsx'

const CONNECTION: Record<ConnectionState, { tone: Tone; label: string }> = {
  connected: { tone: 'good', label: 'Broker connected' },
  connecting: { tone: 'info', label: 'Connecting…' },
  reconnecting: { tone: 'warning', label: 'Reconnecting…' },
  disconnected: { tone: 'critical', label: 'Broker disconnected' },
}

const LIVENESS: Record<Liveness, { tone: Tone; label: string }> = {
  online: { tone: 'good', label: 'Device online' },
  waiting: { tone: 'info', label: 'Waiting for device' },
  stale: { tone: 'warning', label: 'Device not reporting' },
  offline: { tone: 'critical', label: 'Device offline' },
  unknown: { tone: 'neutral', label: 'Device status unknown' },
}

export function Header({
  state,
  now,
  connectionEnabled,
  onToggleConnection,
}: {
  state: MonitorState
  now: number
  connectionEnabled: boolean
  onToggleConnection: (on: boolean) => void
}) {
  const conn = CONNECTION[state.connection]
  const live = LIVENESS[state.liveness]
  const mode = state.latest?.mode !== 'UNKNOWN' && state.latest?.mode ? state.latest.mode : state.status?.mode
  const firmware = state.latest?.firmware ?? state.status?.firmware
  const host = MQTT_URL.replace(/^wss?:\/\//, '').replace(/\/.*$/, '')

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-gradient-to-br from-blue-600 to-blue-800 p-2.5 text-white shadow-sm">
            <Droplets className="h-6 w-6" aria-hidden />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-navy-900 sm:text-xl">Smart Water Quality Monitoring</h1>
            <p className="text-xs text-slate-500 sm:text-sm">ESP32 live telemetry · two-way MQTT dashboard</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={conn.tone} dot pulse={state.connection === 'connected'}>
            <Radio className="h-3 w-3" aria-hidden /> {conn.label}
          </Badge>
          <Badge tone={live.tone} dot>
            <Cpu className="h-3 w-3" aria-hidden /> {live.label}
          </Badge>
          {mode && (
            <Badge tone={mode === 'SIMULATION' ? 'primary' : 'neutral'}>
              {mode === 'SIMULATION' ? <FlaskConical className="h-3 w-3" aria-hidden /> : <Wrench className="h-3 w-3" aria-hidden />}
              {mode} MODE
            </Badge>
          )}
          <Button size="sm" variant={connectionEnabled ? 'secondary' : 'primary'} onClick={() => onToggleConnection(!connectionEnabled)}>
            {connectionEnabled ? <Plug className="h-3.5 w-3.5" /> : <PlugZap className="h-3.5 w-3.5" />}
            {connectionEnabled ? 'Disconnect' : 'Connect'}
          </Button>
        </div>
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60">
        <dl className="mx-auto flex max-w-screen-2xl flex-wrap gap-x-8 gap-y-1 px-4 py-2 text-xs text-slate-500 sm:px-6 lg:px-8">
          <div className="flex gap-1.5">
            <dt>Device:</dt>
            <dd className="font-mono text-navy-700">{DEVICE_ID}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt>Broker:</dt>
            <dd className="font-mono text-navy-700">{host}</dd>
          </div>
          {firmware && (
            <div className="flex gap-1.5">
              <dt>Firmware:</dt>
              <dd className="font-mono text-navy-700">{/^\d/.test(firmware) ? `v${firmware}` : firmware}</dd>
              {firmware.startsWith('mock') && (
                <dd className="rounded bg-orange-100 px-1.5 font-semibold text-orange-700" title="Telemetry is coming from scripts/mock-device.ts, not the Wokwi ESP32">
                  MOCK DEVICE
                </dd>
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <Clock className="h-3 w-3" aria-hidden />
            <dt>Last update:</dt>
            <dd className="text-navy-700">
              {state.latest ? `${formatTime(state.latest.ts)} (${formatAgo(state.latest.ts, now)})` : 'no telemetry received yet'}
            </dd>
          </div>
        </dl>
      </div>
    </header>
  )
}
