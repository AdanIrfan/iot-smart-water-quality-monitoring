// MOCK ESP32 for developing the dashboard without Wokwi.
//
// Speaks the same MQTT protocol as firmware/sketch.ino (same topics, payloads,
// validation and ack reasons) and announces firmware "mock-2.0.0" in its
// retained status so the dashboard shows that it is NOT the real ESP32.
// Do not run it at the same time as the Wokwi simulation: both would answer.
//
//   npm run mock-device
import mqtt from 'mqtt'
import { DEVICE_ID, SAMPLE_INTERVAL_MS, SENSORS, THRESHOLDS, TOPICS, type SensorValues } from '../src/config.ts'

const URL = process.env.MQTT_URL ?? 'mqtt://broker.emqx.io:1883' // TCP, like the ESP32
type Mode = 'HARDWARE' | 'SIMULATION'

let mode: Mode = 'HARDWARE'
let sim: SensorValues = { ph: 7, turbidity: 2, tds: 250, temperature: 25 }
let last: SensorValues | null = null
let seq = 0
let lastCommandAt = 0
const started = Date.now()
const history: SensorValues[] = [] // 5-sample window, like the firmware

// "Hardware" mode: slowly drifting virtual potentiometers around good water
function readVirtualSensors(): SensorValues {
  const t = (Date.now() - started) / 1000
  return {
    ph: 7.2 + 0.4 * Math.sin(t / 40),
    turbidity: Math.max(0, 3 + 1.5 * Math.sin(t / 25)),
    tds: 300 + 60 * Math.sin(t / 55),
    temperature: 24.5,
  }
}

function thresholdAlert(d: SensorValues) {
  return d.ph < THRESHOLDS.ph.warnMin || d.ph > THRESHOLDS.ph.warnMax || d.turbidity > THRESHOLDS.turbidity.warnMax || d.tds > THRESHOLDS.tds.warnMax
}
function predictiveAlert() {
  if (history.length < 5) return false
  const [prev, latest] = [history[0], history[4]]
  return latest.turbidity - prev.turbidity > 3 || latest.tds - prev.tds > 30 || Math.abs(latest.ph - 7) > Math.abs(prev.ph - 7) + 0.05
}

const client = mqtt.connect(URL, {
  clientId: `MOCK_ESP32_${Math.random().toString(16).slice(2, 6)}`,
  will: { topic: TOPICS.status, payload: Buffer.from(JSON.stringify({ device_id: DEVICE_ID, online: false })), qos: 1, retain: true },
})

const publishStatus = () =>
  client.publish(TOPICS.status, JSON.stringify({ device_id: DEVICE_ID, online: true, mode, firmware: 'mock-2.0.0', interval_ms: SAMPLE_INTERVAL_MS }), { qos: 1, retain: true })
const ack = (cmdId: string | undefined, applied: boolean, reason?: string) =>
  client.publish(TOPICS.ack, JSON.stringify({ device_id: DEVICE_ID, ...(cmdId ? { cmd_id: cmdId } : {}), status: applied ? 'APPLIED' : 'REJECTED', mode, ...(reason ? { reason } : {}) }))

function sample() {
  const d = mode === 'SIMULATION' ? sim : readVirtualSensors()
  last = d
  history.push(d)
  if (history.length > 5) history.shift()
  const ta = thresholdAlert(d)
  const pa = predictiveAlert()
  seq++
  // Same field order and rounding as the firmware's snprintf
  const payload =
    `{"device_id":"${DEVICE_ID}","ph":${d.ph.toFixed(2)},"turbidity":${d.turbidity.toFixed(2)},"tds":${d.tds.toFixed(1)},"temperature":${d.temperature.toFixed(1)},` +
    `"mode":"${mode}","threshold_alert":${ta},"predictive_alert":${pa},"led":"${ta || pa ? 'RED' : 'GREEN'}","seq":${seq},"uptime_s":${Math.floor((Date.now() - started) / 1000)},"fw":"mock-2.0.0"}`
  client.publish(TOPICS.telemetry, payload)
  console.log(`[mock] ${payload}`)
}

function handleCommand(raw: string) {
  if (raw.length === 0 || raw.length > 384) return
  let o: Record<string, unknown>
  try {
    const v = JSON.parse(raw)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error()
    o = v
  } catch {
    return ack(undefined, false, 'INVALID_JSON')
  }
  let cmdId: string | undefined
  if (o.cmd_id !== undefined) {
    if (typeof o.cmd_id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(o.cmd_id)) return ack(undefined, false, 'INVALID_CMD_ID')
    cmdId = o.cmd_id
  }
  if (o.device_id !== DEVICE_ID) return ack(cmdId, false, 'DEVICE_ID_MISMATCH')
  const now = Date.now()
  if (lastCommandAt && now - lastCommandAt < 250) return ack(cmdId, false, 'RATE_LIMITED')
  if (typeof o.mode !== 'string') return ack(cmdId, false, 'MISSING_MODE')

  if (o.mode === 'HARDWARE') {
    lastCommandAt = now
    if (mode !== 'HARDWARE') history.length = 0
    mode = 'HARDWARE'
    ack(cmdId, true)
    publishStatus()
    return sample()
  }
  if (o.mode !== 'SIMULATION') return ack(cmdId, false, 'UNKNOWN_MODE')

  const next: SensorValues = { ...(mode === 'SIMULATION' || !last ? sim : last) }
  for (const key of ['ph', 'turbidity', 'tds', 'temperature'] as const) {
    const v = o[key]
    if (v === undefined || v === null) continue
    const { min, max } = SENSORS[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return ack(cmdId, false, `INVALID_${key.toUpperCase()}`)
    next[key] = v
  }
  for (const key of ['ph', 'turbidity', 'tds', 'temperature'] as const) {
    next[key] = Math.min(SENSORS[key].max, Math.max(SENSORS[key].min, next[key]))
  }
  lastCommandAt = now
  const changed = mode !== 'SIMULATION'
  sim = next
  mode = 'SIMULATION'
  if (changed) history.length = 0
  ack(cmdId, true)
  if (changed) publishStatus()
  sample()
}

client.on('connect', () => {
  console.log(`[mock] MOCK ESP32 (${DEVICE_ID}) connected to ${URL} — this is NOT the Wokwi device`)
  client.subscribe(TOPICS.command, { qos: 1 })
  publishStatus()
})
client.on('message', (topic, payload) => {
  if (topic === TOPICS.command) handleCommand(payload.toString())
})
client.on('error', (e) => console.error('[mock] MQTT error:', e.message))
setInterval(sample, SAMPLE_INTERVAL_MS)

process.on('SIGINT', () => {
  // Graceful exit: publish offline status explicitly (the LWT only fires on unclean disconnects)
  client.publish(TOPICS.status, JSON.stringify({ device_id: DEVICE_ID, online: false }), { qos: 1, retain: true }, () => {
    client.end(false, () => process.exit(0))
  })
})
