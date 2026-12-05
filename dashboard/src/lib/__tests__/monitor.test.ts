import { describe, expect, it } from 'vitest'
import { COMMAND_TIMEOUT_MS, STALE_AFTER_MS } from '../../config.ts'
import { initialState, isFresh, monitorReducer, type MonitorAction, type MonitorState } from '../monitor.ts'
import { buildHardwareCommand, buildSimulationCommand, type Reading } from '../protocol.ts'

const reading = (ts: number, v: Partial<Reading> = {}): Reading => ({ ts, ph: 7, turbidity: 2, tds: 250, temperature: 25, mode: 'HARDWARE', ...v })
const run = (actions: MonitorAction[], s: MonitorState = initialState()) => actions.reduce(monitorReducer, s)

describe('monitorReducer', () => {
  it('marks readings stale after the timeout and raises a device alert', () => {
    let s = run([{ type: 'connected', now: 0 }, { type: 'telemetry', reading: reading(1000) }])
    expect(s.liveness).toBe('online')
    expect(isFresh(s, 1000 + STALE_AFTER_MS)).toBe(true)
    s = monitorReducer(s, { type: 'tick', now: 1001 + STALE_AFTER_MS })
    expect(s.liveness).toBe('stale')
    expect(isFresh(s, 1001 + STALE_AFTER_MS)).toBe(false)
    expect(s.alerts[0].title).toBe('Device not reporting')
  })

  it('never shows a reading from before a reconnect as fresh', () => {
    let s = run([{ type: 'connected', now: 0 }, { type: 'telemetry', reading: reading(1000) }, { type: 'reconnecting', now: 1500 }])
    expect(isFresh(s, 1600)).toBe(false)
    s = monitorReducer(s, { type: 'connected', now: 2000 })
    expect(isFresh(s, 2100)).toBe(false) // old reading, new connection
    s = monitorReducer(s, { type: 'telemetry', reading: reading(2500) })
    expect(isFresh(s, 2600)).toBe(true)
  })

  it('reports offline from the Last Will status', () => {
    const s = run([
      { type: 'connected', now: 0 },
      { type: 'status', status: { online: false, receivedAt: 10 } },
    ])
    expect(s.liveness).toBe('offline')
  })

  it('raises quality alerts only when the problem set changes', () => {
    const bad = { ph: 6, turbidity: 15 }
    const s = run([
      { type: 'connected', now: 0 },
      { type: 'telemetry', reading: reading(1, bad) },
      { type: 'telemetry', reading: reading(2, bad) },
      { type: 'telemetry', reading: reading(3, bad) },
      { type: 'telemetry', reading: reading(4) },
    ])
    const quality = s.alerts.filter((a) => a.category === 'quality').map((a) => a.title)
    expect(quality).toEqual(['Water quality back within thresholds', 'Water quality warning'])
  })

  it('walks a command through sent → acknowledged → confirmed', () => {
    const cmd = buildSimulationCommand({ ph: 4, turbidity: 100, tds: 900, temperature: 35 }, 'c1')
    let s = run([{ type: 'connected', now: 0 }, { type: 'commandSent', command: cmd, now: 100 }])
    expect(s.command?.phase).toBe('sent')
    s = monitorReducer(s, { type: 'ack', ack: { cmdId: 'other', status: 'APPLIED' }, now: 150 })
    expect(s.command?.phase).toBe('sent') // someone else's ack is ignored
    s = monitorReducer(s, { type: 'ack', ack: { cmdId: 'c1', status: 'APPLIED' }, now: 200 })
    expect(s.command?.phase).toBe('acknowledged')
    s = monitorReducer(s, { type: 'telemetry', reading: reading(250, { ph: 7, mode: 'HARDWARE' }) })
    expect(s.command?.phase).toBe('acknowledged') // values do not match yet
    s = monitorReducer(s, { type: 'telemetry', reading: reading(300, { ph: 4, turbidity: 100, tds: 900, temperature: 35, mode: 'SIMULATION' }) })
    expect(s.command?.phase).toBe('confirmed')
  })

  it('handles rejection and timeout', () => {
    const cmd = buildHardwareCommand('h1')
    const rejected = run([
      { type: 'connected', now: 0 },
      { type: 'commandSent', command: cmd, now: 10 },
      { type: 'ack', ack: { cmdId: 'h1', status: 'REJECTED', reason: 'RATE_LIMITED' }, now: 20 },
    ])
    expect(rejected.command).toMatchObject({ phase: 'rejected', reason: 'RATE_LIMITED' })

    const timedOut = run([
      { type: 'connected', now: 0 },
      { type: 'commandSent', command: cmd, now: 10 },
      { type: 'tick', now: 11 + COMMAND_TIMEOUT_MS },
    ])
    expect(timedOut.command?.phase).toBe('timeout')
  })

  it('logs a repeating MQTT error once per minute', () => {
    const err = (now: number): MonitorAction => ({ type: 'mqttError', now, message: 'connack timeout' })
    const s = run([err(0), err(3000), err(6000), err(61_000)])
    expect(s.alerts.filter((a) => a.category === 'mqtt')).toHaveLength(2)
  })
})
