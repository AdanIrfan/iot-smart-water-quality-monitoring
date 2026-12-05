// End-to-end MQTT protocol test.
//
// Acts like the dashboard: connects to the broker over WebSockets, sends real
// commands to the ESP32 command topic and verifies both directions:
//   dashboard -> broker -> ESP32 (ack received)  and
//   ESP32 -> broker -> dashboard (telemetry reflects the command).
//
// Run it while the Wokwi simulation is running:   npm run test:e2e
// (or against the mock device: npm run mock-device, then npm run test:e2e)
import mqtt from 'mqtt'
import { DEVICE_ID, PRESETS, TOPICS } from '../src/config.ts'
import { assess } from '../src/lib/assessment.ts'
import {
  buildHardwareCommand,
  buildSimulationCommand,
  parseAck,
  parseStatus,
  parseTelemetry,
  readingMatchesCommand,
  type CommandAck,
  type Reading,
} from '../src/lib/protocol.ts'

const URL = process.env.MQTT_URL ?? 'wss://broker.emqx.io:8084/mqtt'
const TIMEOUT = Number(process.env.E2E_TIMEOUT_MS ?? 15000)

type Waiter<T> = { match: (v: T) => boolean; resolve: (v: T) => void }
const telemetryWaiters: Waiter<Reading>[] = []
const ackWaiters: Waiter<CommandAck>[] = []
let firmware = 'unknown'
let failures = 0

function waitFor<T>(list: Waiter<T>[], match: (v: T) => boolean, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const w: Waiter<T> = { match, resolve: (v) => { clearTimeout(timer); resolve(v) } }
    const timer = setTimeout(() => {
      list.splice(list.indexOf(w), 1)
      reject(new Error(`timed out after ${TIMEOUT} ms waiting for ${what}`))
    }, TIMEOUT)
    list.push(w)
  })
}
function deliver<T>(list: Waiter<T>[], v: T) {
  for (const w of [...list]) if (w.match(v)) { list.splice(list.indexOf(w), 1); w.resolve(v) }
}

const client = mqtt.connect(URL, { clientId: `wq-e2e-${Math.random().toString(16).slice(2, 10)}`, connectTimeout: 10000, reconnectPeriod: 0 })
client.on('message', (topic, payload) => {
  const raw = payload.toString()
  if (topic === TOPICS.telemetry) {
    const r = parseTelemetry(raw, Date.now())
    if (r.ok) {
      if (r.value.firmware) firmware = r.value.firmware
      deliver(telemetryWaiters, r.value)
    }
  } else if (topic === TOPICS.ack) {
    const r = parseAck(raw)
    if (r.ok) deliver(ackWaiters, r.value)
  } else if (topic === TOPICS.status) {
    const r = parseStatus(raw, Date.now())
    if (r.ok && r.value.firmware) firmware = r.value.firmware
  }
})

async function step(name: string, fn: () => Promise<string>) {
  const t0 = Date.now()
  try {
    const detail = await fn()
    console.log(`  PASS  ${name}  (${Date.now() - t0} ms)${detail ? `\n        ${detail}` : ''}`)
  } catch (e) {
    failures++
    console.log(`  FAIL  ${name}\n        ${(e as Error).message}`)
  }
}

const fmt = (r: Reading) =>
  `telemetry: pH ${r.ph} | ${r.turbidity} NTU | ${r.tds} ppm | ${r.temperature} °C | mode ${r.mode} | LED ${r.led ?? '?'} | assessment ${assess(r).level}`

async function sendAndConfirm(command: ReturnType<typeof buildSimulationCommand> | ReturnType<typeof buildHardwareCommand>, expectLed?: 'GREEN' | 'RED') {
  const sentAt = Date.now()
  const ack = waitFor(ackWaiters, (a) => a.cmdId === command.cmd_id, `ack for ${command.cmd_id}`)
  const telemetry = waitFor(telemetryWaiters, (r) => r.ts >= sentAt && readingMatchesCommand(r, command), 'confirming telemetry')
  // Keep a handler on the telemetry wait so a failed ack never leaves it unhandled
  telemetry.catch(() => {})
  client.publish(TOPICS.command, JSON.stringify(command), { qos: 1 })
  const a = await ack
  if (a.status !== 'APPLIED') throw new Error(`device rejected command: ${a.reason}`)
  let r = await telemetry
  if (expectLed && r.led !== expectLed) {
    // The firmware's 5-sample trend analysis can hold the red LED briefly after a change
    r = await waitFor(telemetryWaiters, (x) => readingMatchesCommand(x, command) && x.led === expectLed, `LED ${expectLed}`)
  }
  return `ack APPLIED -> ${fmt(r)}`
}

async function expectRejected(payload: object, reason: string) {
  const ack = waitFor(ackWaiters, (a) => a.status === 'REJECTED' && a.reason === reason, `REJECTED ack with ${reason}`)
  client.publish(TOPICS.command, JSON.stringify(payload), { qos: 1 })
  await ack
  return `rejected with ${reason}`
}

client.on('connect', async () => {
  console.log(`Connected to ${URL}`)
  await client.subscribeAsync({ [TOPICS.telemetry]: { qos: 0 }, [TOPICS.ack]: { qos: 1 }, [TOPICS.status]: { qos: 1 } })

  let deviceSeen = false
  await step('ESP32 -> dashboard: telemetry arrives on original topic', async () => {
    const r = await waitFor(telemetryWaiters, () => true, `telemetry on ${TOPICS.telemetry}`)
    deviceSeen = true
    return `${fmt(r)} | firmware ${firmware}`
  })
  if (!deviceSeen) {
    console.log(`  NOTE  no device is publishing ${DEVICE_ID} telemetry — is the Wokwi simulation running and connected?`)
    console.log('        Skipping the command checks: they need a responding device.')
    client.end()
    process.exit(1)
  }
  if (firmware.startsWith('mock')) console.log('  NOTE  the responding device is the MOCK device (scripts/mock-device.ts), NOT the Wokwi ESP32')
  else if (firmware === 'unknown') console.log('  NOTE  device did not report a firmware version (v1 firmware?)')
  else console.log(`  NOTE  responding device reports firmware ${firmware} (expected: the Wokwi ESP32)`)

  const [good, moderate, poor] = PRESETS.map((p) => p.values)
  await step('Scenario 1: GOOD WATER preset -> GOOD, green LED', () => sendAndConfirm(buildSimulationCommand(good), 'GREEN'))
  await step('Scenario 2: MODERATE WATER preset -> WARNING, red LED', () => sendAndConfirm(buildSimulationCommand(moderate), 'RED'))
  await step('Scenario 3: POOR WATER preset -> CRITICAL, red LED', () => sendAndConfirm(buildSimulationCommand(poor), 'RED'))

  await new Promise((r) => setTimeout(r, 400)) // respect the firmware's 250 ms rate limit
  await step('Validation: command for another device_id is rejected', () =>
    expectRejected({ ...buildSimulationCommand(good), device_id: 'SOMEONE_ELSE' }, 'DEVICE_ID_MISMATCH'))
  await new Promise((r) => setTimeout(r, 400))
  await step('Validation: out-of-range pH is rejected', () =>
    expectRejected({ ...buildSimulationCommand(good), ph: 42 }, 'INVALID_PH'))
  await new Promise((r) => setTimeout(r, 400))
  await step('Validation: non-numeric TDS is rejected', () =>
    expectRejected({ ...buildSimulationCommand(good), tds: '250' }, 'INVALID_TDS'))
  await new Promise((r) => setTimeout(r, 400))

  await step('Scenario 4: return to HARDWARE mode', () => sendAndConfirm(buildHardwareCommand()))

  console.log(failures === 0 ? '\nAll end-to-end MQTT checks passed.' : `\n${failures} check(s) failed.`)
  client.end()
  process.exit(failures === 0 ? 0 : 1)
})
client.on('error', (e) => {
  console.error('MQTT error:', e.message)
  process.exit(2)
})
