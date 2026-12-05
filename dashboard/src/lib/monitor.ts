// Dashboard state machine. A pure reducer: MQTT events and clock ticks go in,
// readings, device liveness, command progress and alert events come out.
import { COMMAND_TIMEOUT_MS, MAX_ALERTS, SENSORS, STALE_AFTER_MS } from '../config.ts'
import { assess, issuesKey, type Level } from './assessment.ts'
import { appendReading } from './history.ts'
import { readingMatchesCommand, type Command, type CommandAck, type DeviceStatus, type Reading } from './protocol.ts'

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
export type Liveness = 'waiting' | 'online' | 'stale' | 'offline' | 'unknown'

export type AlertSeverity = 'info' | 'success' | 'warning' | 'critical'
export interface AlertEvent {
  id: number
  ts: number
  severity: AlertSeverity
  category: 'quality' | 'device' | 'mqtt' | 'command'
  title: string
  detail?: string
}

export type CommandPhase = 'sent' | 'acknowledged' | 'confirmed' | 'rejected' | 'timeout' | 'failed'
export interface PendingCommand {
  command: Command
  phase: CommandPhase
  sentAt: number
  updatedAt: number
  reason?: string
}

export interface MonitorState {
  connection: ConnectionState
  /** Time of the current (latest) successful broker connection. */
  connectedAt: number | null
  latest: Reading | null
  status: DeviceStatus | null
  liveness: Liveness
  history: Reading[]
  alerts: AlertEvent[]
  command: PendingCommand | null
  lastLevel: Level | null
  lastIssuesKey: string
  ignoredMessages: number
  nextAlertId: number
}

export type MonitorAction =
  | { type: 'connecting'; now: number }
  | { type: 'connected'; now: number }
  | { type: 'reconnecting'; now: number }
  | { type: 'disconnected'; now: number; manual?: boolean }
  | { type: 'mqttError'; now: number; message: string }
  | { type: 'telemetry'; reading: Reading }
  | { type: 'status'; status: DeviceStatus }
  | { type: 'ack'; ack: CommandAck; now: number }
  | { type: 'ignored'; now: number; reason: string }
  | { type: 'commandSent'; command: Command; now: number }
  | { type: 'commandFailed'; command: Command; now: number; reason: string }
  | { type: 'tick'; now: number }
  | { type: 'clearHistory' }
  | { type: 'clearAlerts' }

export function initialState(history: Reading[] = []): MonitorState {
  return {
    connection: 'connecting',
    connectedAt: null,
    latest: null,
    status: null,
    liveness: 'unknown',
    history,
    alerts: [],
    command: null,
    lastLevel: null,
    lastIssuesKey: '',
    ignoredMessages: 0,
    nextAlertId: 1,
  }
}

function pushAlert(s: MonitorState, ts: number, a: Omit<AlertEvent, 'id' | 'ts'>): MonitorState {
  const alert: AlertEvent = { ...a, id: s.nextAlertId, ts }
  return { ...s, alerts: [alert, ...s.alerts].slice(0, MAX_ALERTS), nextAlertId: s.nextAlertId + 1 }
}

/** A reading counts as live only if it arrived during the current connection and recently. */
export function isFresh(s: MonitorState, now: number): boolean {
  return (
    s.connection === 'connected' &&
    s.latest !== null &&
    s.connectedAt !== null &&
    s.latest.ts >= s.connectedAt &&
    now - s.latest.ts <= STALE_AFTER_MS
  )
}

export function computeLiveness(s: MonitorState, now: number): Liveness {
  if (s.connection !== 'connected') return 'unknown'
  if (isFresh(s, now)) return 'online'
  // Retained/LWT status newer than the last reading says the device is offline
  if (s.status && !s.status.online && (!s.latest || s.status.receivedAt >= s.latest.ts)) return 'offline'
  if (s.latest && s.connectedAt !== null && s.latest.ts >= s.connectedAt) return 'stale'
  return 'waiting'
}

function updateLiveness(s: MonitorState, now: number): MonitorState {
  const liveness = computeLiveness(s, now)
  if (liveness === s.liveness) return s
  let next: MonitorState = { ...s, liveness }
  if (liveness === 'online' && (s.liveness === 'stale' || s.liveness === 'offline' || s.liveness === 'waiting')) {
    next = pushAlert(next, now, { severity: 'success', category: 'device', title: 'Device online', detail: 'Live telemetry is being received from the ESP32.' })
  } else if (liveness === 'stale') {
    next = pushAlert(next, now, {
      severity: 'warning',
      category: 'device',
      title: 'Device not reporting',
      detail: `No telemetry for more than ${STALE_AFTER_MS / 1000} s. Readings shown are stale.`,
    })
  } else if (liveness === 'offline') {
    next = pushAlert(next, now, { severity: 'critical', category: 'device', title: 'Device offline', detail: 'The broker reported the ESP32 disconnected (Last Will message).' })
  }
  return next
}

function describeCommand(c: Command): string {
  if (c.mode === 'HARDWARE') return 'Switch to HARDWARE mode'
  return `SIMULATION: pH ${c.ph.toFixed(1)}, ${c.turbidity} ${SENSORS.turbidity.unit}, ${c.tds} ${SENSORS.tds.unit}, ${c.temperature} ${SENSORS.temperature.unit}`
}

function onTelemetry(s: MonitorState, reading: Reading): MonitorState {
  // Drop exact duplicates (same device sequence number and uptime)
  if (s.latest && reading.seq !== undefined && reading.seq === s.latest.seq && reading.uptimeS === s.latest.uptimeS) {
    return s
  }
  let next: MonitorState = { ...s, latest: reading, history: appendReading(s.history, reading) }

  // Water-quality alerts only when the set of problems changes (no spam every 3 s)
  const a = assess(reading)
  const key = issuesKey(a)
  if (a.level !== s.lastLevel || key !== s.lastIssuesKey) {
    if (a.level === 'GOOD') {
      if (s.lastLevel !== null) {
        next = pushAlert(next, reading.ts, { severity: 'success', category: 'quality', title: 'Water quality back within thresholds' })
      }
    } else {
      next = pushAlert(next, reading.ts, {
        severity: a.level === 'CRITICAL' ? 'critical' : 'warning',
        category: 'quality',
        title: a.level === 'CRITICAL' ? 'CRITICAL water quality' : 'Water quality warning',
        detail: a.issues.map((i) => i.message).join(' · '),
      })
    }
    next = { ...next, lastLevel: a.level, lastIssuesKey: key }
  }

  // Confirm a pending command once telemetry reflects it
  const c = next.command
  if (c && (c.phase === 'sent' || c.phase === 'acknowledged') && reading.ts >= c.sentAt && readingMatchesCommand(reading, c.command)) {
    next = { ...next, command: { ...c, phase: 'confirmed', updatedAt: reading.ts } }
    next = pushAlert(next, reading.ts, { severity: 'success', category: 'command', title: 'ESP32 confirmed command', detail: describeCommand(c.command) })
  }
  return updateLiveness(next, reading.ts)
}

export function monitorReducer(s: MonitorState, action: MonitorAction): MonitorState {
  switch (action.type) {
    case 'connecting':
      return { ...s, connection: 'connecting', liveness: 'unknown' }
    case 'connected': {
      let next: MonitorState = { ...s, connection: 'connected', connectedAt: action.now }
      next = pushAlert(next, action.now, { severity: 'success', category: 'mqtt', title: 'Connected to MQTT broker' })
      return updateLiveness(next, action.now)
    }
    case 'reconnecting':
      if (s.connection === 'reconnecting') return s
      return pushAlert({ ...s, connection: 'reconnecting', liveness: 'unknown' }, action.now, {
        severity: 'warning',
        category: 'mqtt',
        title: 'MQTT connection lost — reconnecting',
        detail: 'Readings are frozen and marked stale until telemetry resumes.',
      })
    case 'disconnected':
      if (s.connection === 'disconnected') return s
      return pushAlert({ ...s, connection: 'disconnected', liveness: 'unknown' }, action.now, {
        severity: action.manual ? 'info' : 'critical',
        category: 'mqtt',
        title: action.manual ? 'Disconnected from broker (manual)' : 'Disconnected from MQTT broker',
      })
    case 'mqttError': {
      // Reconnect loops repeat the same error every few seconds: log it once a minute
      const prev = s.alerts.find((a) => a.category === 'mqtt' && a.title === 'MQTT connection failure')
      if (prev && prev.detail === action.message && action.now - prev.ts < 60_000) return s
      return pushAlert(s, action.now, { severity: 'critical', category: 'mqtt', title: 'MQTT connection failure', detail: action.message })
    }
    case 'telemetry':
      return onTelemetry(s, action.reading)
    case 'status':
      return updateLiveness({ ...s, status: action.status }, action.status.receivedAt)
    case 'ack': {
      const c = s.command
      if (!c || action.ack.cmdId !== c.command.cmd_id) return s // not ours
      if (action.ack.status === 'REJECTED') {
        return pushAlert({ ...s, command: { ...c, phase: 'rejected', updatedAt: action.now, reason: action.ack.reason } }, action.now, {
          severity: 'warning',
          category: 'command',
          title: 'ESP32 rejected command',
          detail: action.ack.reason ?? 'No reason given',
        })
      }
      if (c.phase !== 'sent') return s // telemetry may already have confirmed it
      return { ...s, command: { ...c, phase: 'acknowledged', updatedAt: action.now } }
    }
    case 'ignored':
      return { ...s, ignoredMessages: s.ignoredMessages + 1 }
    case 'commandSent':
      return pushAlert({ ...s, command: { command: action.command, phase: 'sent', sentAt: action.now, updatedAt: action.now } }, action.now, {
        severity: 'info',
        category: 'command',
        title: 'Command sent to ESP32',
        detail: describeCommand(action.command),
      })
    case 'commandFailed':
      return pushAlert(
        { ...s, command: { command: action.command, phase: 'failed', sentAt: action.now, updatedAt: action.now, reason: action.reason } },
        action.now,
        { severity: 'critical', category: 'command', title: 'Command could not be published', detail: action.reason },
      )
    case 'tick': {
      let next = updateLiveness(s, action.now)
      const c = next.command
      if (c && (c.phase === 'sent' || c.phase === 'acknowledged') && action.now - c.sentAt > COMMAND_TIMEOUT_MS) {
        next = pushAlert({ ...next, command: { ...c, phase: 'timeout', updatedAt: action.now } }, action.now, {
          severity: 'warning',
          category: 'command',
          title: c.phase === 'sent' ? 'No response from ESP32' : 'ESP32 acknowledged but telemetry did not confirm',
          detail: `${describeCommand(c.command)} — is the Wokwi simulation running?`,
        })
      }
      return next
    }
    case 'clearHistory':
      return { ...s, history: [] }
    case 'clearAlerts':
      return { ...s, alerts: [] }
  }
}
