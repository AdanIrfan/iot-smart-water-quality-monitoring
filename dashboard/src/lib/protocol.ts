// MQTT payload types, validation and command builders.
// Everything arriving from the public broker is untrusted: parse defensively.
import { DEVICE_ID, SENSORS, type SensorValues } from '../config.ts'

export type DeviceMode = 'HARDWARE' | 'SIMULATION'

/** One validated telemetry message, stamped with the time it was received. */
export interface Reading extends SensorValues {
  ts: number
  mode: DeviceMode | 'UNKNOWN' // v1 firmware does not send a mode
  seq?: number
  uptimeS?: number
  led?: 'GREEN' | 'RED'
  thresholdAlert?: boolean
  predictiveAlert?: boolean
  firmware?: string
}

export interface DeviceStatus {
  online: boolean
  mode?: DeviceMode
  firmware?: string
  receivedAt: number
}

export interface CommandAck {
  cmdId?: string
  status: 'APPLIED' | 'REJECTED'
  mode?: DeviceMode
  reason?: string
}

export interface SimulationCommand extends SensorValues {
  device_id: string
  mode: 'SIMULATION'
  cmd_id: string
}
export interface HardwareCommand {
  device_id: string
  mode: 'HARDWARE'
  cmd_id: string
}
export type Command = SimulationCommand | HardwareCommand

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string }

// Plausibility ranges for incoming telemetry (wider than the simulation
// ranges so that real hardware readings are never discarded).
const PLAUSIBLE: Record<keyof SensorValues, [number, number]> = {
  ph: [0, 14],
  turbidity: [0, 1000],
  tds: [0, 5000],
  temperature: [-55, 125], // DS18B20 operating range
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  if (raw.length > 2048) return null
  try {
    const v: unknown = JSON.parse(raw)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isMode = (v: unknown): v is DeviceMode => v === 'HARDWARE' || v === 'SIMULATION'

export function parseTelemetry(raw: string, receivedAt: number, deviceId = DEVICE_ID): ParseResult<Reading> {
  const o = parseJsonObject(raw)
  if (!o) return { ok: false, reason: 'not a JSON object' }
  if (o.device_id !== deviceId) return { ok: false, reason: `foreign device_id ${JSON.stringify(o.device_id)}` }

  const values = {} as SensorValues
  for (const key of Object.keys(PLAUSIBLE) as (keyof SensorValues)[]) {
    const v = o[key]
    const [lo, hi] = PLAUSIBLE[key]
    if (!isFiniteNumber(v) || v < lo || v > hi) return { ok: false, reason: `invalid ${key}` }
    values[key] = v
  }

  const reading: Reading = { ts: receivedAt, ...values, mode: isMode(o.mode) ? o.mode : 'UNKNOWN' }
  if (isFiniteNumber(o.seq)) reading.seq = o.seq
  if (isFiniteNumber(o.uptime_s)) reading.uptimeS = o.uptime_s
  if (o.led === 'GREEN' || o.led === 'RED') reading.led = o.led
  if (typeof o.threshold_alert === 'boolean') reading.thresholdAlert = o.threshold_alert
  if (typeof o.predictive_alert === 'boolean') reading.predictiveAlert = o.predictive_alert
  if (typeof o.fw === 'string' && o.fw.length <= 32) reading.firmware = o.fw
  return { ok: true, value: reading }
}

export function parseStatus(raw: string, receivedAt: number, deviceId = DEVICE_ID): ParseResult<DeviceStatus> {
  const o = parseJsonObject(raw)
  if (!o || o.device_id !== deviceId || typeof o.online !== 'boolean') return { ok: false, reason: 'invalid status' }
  const status: DeviceStatus = { online: o.online, receivedAt }
  if (isMode(o.mode)) status.mode = o.mode
  if (typeof o.firmware === 'string' && o.firmware.length <= 32) status.firmware = o.firmware
  return { ok: true, value: status }
}

export function parseAck(raw: string, deviceId = DEVICE_ID): ParseResult<CommandAck> {
  const o = parseJsonObject(raw)
  if (!o || o.device_id !== deviceId) return { ok: false, reason: 'invalid ack' }
  if (o.status !== 'APPLIED' && o.status !== 'REJECTED') return { ok: false, reason: 'invalid ack status' }
  const ack: CommandAck = { status: o.status }
  if (typeof o.cmd_id === 'string') ack.cmdId = o.cmd_id
  if (isMode(o.mode)) ack.mode = o.mode
  if (typeof o.reason === 'string') ack.reason = o.reason.slice(0, 64)
  return { ok: true, value: ack }
}

export function newCommandId(): string {
  const rand = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')
  return `web-${Date.now().toString(36)}-${rand}`
}

/** Round to the slider step and clamp to the range the firmware accepts. */
export function normalizeTarget(values: SensorValues): SensorValues {
  const out = {} as SensorValues
  for (const key of Object.keys(values) as (keyof SensorValues)[]) {
    const { min, max, step } = SENSORS[key]
    const stepped = Math.round(values[key] / step) * step
    out[key] = Number(Math.min(max, Math.max(min, stepped)).toFixed(2))
  }
  return out
}

export function buildSimulationCommand(values: SensorValues, cmdId = newCommandId(), deviceId = DEVICE_ID): SimulationCommand {
  return { device_id: deviceId, mode: 'SIMULATION', ...normalizeTarget(values), cmd_id: cmdId }
}

export function buildHardwareCommand(cmdId = newCommandId(), deviceId = DEVICE_ID): HardwareCommand {
  return { device_id: deviceId, mode: 'HARDWARE', cmd_id: cmdId }
}

/** True when telemetry shows the device actually running the commanded values. */
export function readingMatchesCommand(reading: Reading, cmd: Command): boolean {
  if (reading.mode !== cmd.mode) return false
  if (cmd.mode === 'HARDWARE') return true
  // Telemetry is rounded to 2 (pH, turbidity) or 1 (TDS, temperature) decimals.
  return (
    Math.abs(reading.ph - cmd.ph) < 0.011 &&
    Math.abs(reading.turbidity - cmd.turbidity) < 0.011 &&
    Math.abs(reading.tds - cmd.tds) < 0.11 &&
    Math.abs(reading.temperature - cmd.temperature) < 0.11
  )
}
