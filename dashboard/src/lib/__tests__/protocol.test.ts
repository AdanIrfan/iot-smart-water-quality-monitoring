import { describe, expect, it } from 'vitest'
import {
  buildHardwareCommand,
  buildSimulationCommand,
  parseAck,
  parseStatus,
  parseTelemetry,
  readingMatchesCommand,
} from '../protocol.ts'

const V1 = '{"device_id":"ESP32_WATER_01","ph":7.00,"turbidity":2.00,"tds":250.0,"temperature":25.0}'
const V2 =
  '{"device_id":"ESP32_WATER_01","ph":6.00,"turbidity":15.00,"tds":450.0,"temperature":28.0,"mode":"SIMULATION","threshold_alert":true,"predictive_alert":false,"led":"RED","seq":42,"uptime_s":120,"fw":"2.0.0"}'

describe('parseTelemetry', () => {
  it('accepts the original v1 payload (backwards compatible)', () => {
    const r = parseTelemetry(V1, 1000)
    expect(r).toEqual({ ok: true, value: { ts: 1000, ph: 7, turbidity: 2, tds: 250, temperature: 25, mode: 'UNKNOWN' } })
  })

  it('parses the extended v2 fields', () => {
    const r = parseTelemetry(V2, 5)
    expect(r.ok && r.value).toMatchObject({ mode: 'SIMULATION', led: 'RED', seq: 42, uptimeS: 120, thresholdAlert: true, predictiveAlert: false, firmware: '2.0.0' })
  })

  it('rejects foreign devices, bad JSON and implausible values', () => {
    expect(parseTelemetry(V1.replace('ESP32_WATER_01', 'OTHER'), 0).ok).toBe(false)
    expect(parseTelemetry('not json', 0).ok).toBe(false)
    expect(parseTelemetry('[1,2]', 0).ok).toBe(false)
    expect(parseTelemetry(V1.replace('"ph":7.00', '"ph":"7"'), 0).ok).toBe(false)
    expect(parseTelemetry(V1.replace('"ph":7.00', '"ph":15'), 0).ok).toBe(false)
    expect(parseTelemetry(V1.replace(',"temperature":25.0', ''), 0).ok).toBe(false)
  })

  it('ignores unknown mode / led values instead of trusting them', () => {
    const r = parseTelemetry(V1.replace('}', ',"mode":"HACKED","led":"BLUE"}'), 0)
    expect(r.ok && r.value.mode).toBe('UNKNOWN')
    expect(r.ok && r.value.led).toBeUndefined()
  })
})

describe('status & ack', () => {
  it('parses retained status and LWT', () => {
    expect(parseStatus('{"device_id":"ESP32_WATER_01","online":true,"mode":"HARDWARE","firmware":"2.0.0"}', 9)).toEqual({
      ok: true,
      value: { online: true, mode: 'HARDWARE', firmware: '2.0.0', receivedAt: 9 },
    })
    expect(parseStatus('{"device_id":"ESP32_WATER_01","online":false}', 1).ok).toBe(true)
    expect(parseStatus('{"device_id":"ESP32_WATER_01"}', 1).ok).toBe(false)
  })
  it('parses acks', () => {
    expect(parseAck('{"device_id":"ESP32_WATER_01","cmd_id":"a1","status":"REJECTED","reason":"INVALID_PH"}')).toEqual({
      ok: true,
      value: { cmdId: 'a1', status: 'REJECTED', reason: 'INVALID_PH' },
    })
    expect(parseAck('{"device_id":"ESP32_WATER_01","status":"MAYBE"}').ok).toBe(false)
  })
})

describe('commands', () => {
  it('builds the documented SIMULATION command, clamped and stepped', () => {
    const c = buildSimulationCommand({ ph: 12, turbidity: 2.26, tds: -3, temperature: 25 }, 'id1')
    expect(c).toEqual({ device_id: 'ESP32_WATER_01', mode: 'SIMULATION', ph: 10, turbidity: 2.5, tds: 0, temperature: 25, cmd_id: 'id1' })
  })
  it('builds a HARDWARE command', () => {
    expect(buildHardwareCommand('x')).toEqual({ device_id: 'ESP32_WATER_01', mode: 'HARDWARE', cmd_id: 'x' })
  })
  it('matches telemetry against a command with firmware rounding', () => {
    const cmd = buildSimulationCommand({ ph: 6.1, turbidity: 15, tds: 455, temperature: 28.5 }, 'c')
    const ok = parseTelemetry('{"device_id":"ESP32_WATER_01","ph":6.10,"turbidity":15.00,"tds":455.0,"temperature":28.5,"mode":"SIMULATION"}', 0)
    const hw = parseTelemetry('{"device_id":"ESP32_WATER_01","ph":6.10,"turbidity":15.00,"tds":455.0,"temperature":28.5,"mode":"HARDWARE"}', 0)
    expect(ok.ok && readingMatchesCommand(ok.value, cmd)).toBe(true)
    expect(hw.ok && readingMatchesCommand(hw.value, cmd)).toBe(false)
    expect(hw.ok && readingMatchesCommand(hw.value, buildHardwareCommand('h'))).toBe(true)
  })
})
