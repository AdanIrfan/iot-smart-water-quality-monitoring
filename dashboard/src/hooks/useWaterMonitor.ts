// Owns the MQTT.js client and wires broker events into the monitor reducer.
import mqtt, { type MqttClient } from 'mqtt'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { MQTT_URL, TOPICS, type SensorValues } from '../config.ts'
import { loadHistory, saveHistory } from '../lib/history.ts'
import { initialState, monitorReducer } from '../lib/monitor.ts'
import {
  buildHardwareCommand,
  buildSimulationCommand,
  parseAck,
  parseStatus,
  parseTelemetry,
  type Command,
} from '../lib/protocol.ts'

export function useWaterMonitor() {
  const [state, dispatch] = useReducer(monitorReducer, undefined, () => initialState(loadHistory()))
  const [now, setNow] = useState(() => Date.now())
  const [enabled, setEnabled] = useState(true) // manual connect/disconnect switch
  const clientRef = useRef<MqttClient | null>(null)

  useEffect(() => {
    if (!enabled) return
    dispatch({ type: 'connecting', now: Date.now() })

    const client = mqtt.connect(MQTT_URL, {
      clientId: `wq-dashboard-${Math.random().toString(16).slice(2, 10)}`,
      clean: true,
      keepalive: 30,
      connectTimeout: 10_000,
      reconnectPeriod: 3_000,
      // Never deliver a queued command later, after a reconnect: it would be stale.
      queueQoSZero: false,
    })
    clientRef.current = client

    client.on('connect', () => {
      client.subscribe(
        { [TOPICS.telemetry]: { qos: 0 }, [TOPICS.status]: { qos: 1 }, [TOPICS.ack]: { qos: 1 } },
        (err) => {
          if (err) dispatch({ type: 'mqttError', now: Date.now(), message: `Subscribe failed: ${err.message}` })
        },
      )
      dispatch({ type: 'connected', now: Date.now() })
    })
    client.on('reconnect', () => dispatch({ type: 'reconnecting', now: Date.now() }))
    client.on('offline', () => dispatch({ type: 'reconnecting', now: Date.now() }))
    client.on('error', (err) => dispatch({ type: 'mqttError', now: Date.now(), message: err.message }))
    client.on('message', (topic, payload) => {
      const t = Date.now()
      const raw = payload.toString()
      if (topic === TOPICS.telemetry) {
        const r = parseTelemetry(raw, t)
        dispatch(r.ok ? { type: 'telemetry', reading: r.value } : { type: 'ignored', now: t, reason: r.reason })
      } else if (topic === TOPICS.status) {
        const r = parseStatus(raw, t)
        if (r.ok) dispatch({ type: 'status', status: r.value })
        else dispatch({ type: 'ignored', now: t, reason: r.reason })
      } else if (topic === TOPICS.ack) {
        const r = parseAck(raw)
        if (r.ok) dispatch({ type: 'ack', ack: r.value, now: t })
        else dispatch({ type: 'ignored', now: t, reason: r.reason })
      }
    })

    return () => {
      clientRef.current = null
      client.removeAllListeners()
      client.on('error', () => {}) // swallow late errors from the discarded client
      client.end(true)
    }
  }, [enabled])

  // 1 s clock: drives staleness detection and command timeouts
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      dispatch({ type: 'tick', now: t })
    }, 1000)
    return () => clearInterval(id)
  }, [])

  // Persist history in this browser (localStorage)
  useEffect(() => {
    saveHistory(state.history)
  }, [state.history])

  const publish = useCallback((command: Command) => {
    const client = clientRef.current
    const t = Date.now()
    if (!client || !client.connected) {
      dispatch({ type: 'commandFailed', command, now: t, reason: 'Not connected to the MQTT broker' })
      return
    }
    dispatch({ type: 'commandSent', command, now: t })
    client.publish(TOPICS.command, JSON.stringify(command), { qos: 1, retain: false }, (err) => {
      if (err) dispatch({ type: 'commandFailed', command, now: Date.now(), reason: err.message })
    })
  }, [])

  const applySimulation = useCallback((values: SensorValues) => publish(buildSimulationCommand(values)), [publish])
  const switchToHardware = useCallback(() => publish(buildHardwareCommand()), [publish])
  const setConnectionEnabled = useCallback((on: boolean) => {
    if (!on) dispatch({ type: 'disconnected', now: Date.now(), manual: true })
    setEnabled(on)
  }, [])
  const clearHistory = useCallback(() => dispatch({ type: 'clearHistory' }), [])
  const clearAlerts = useCallback(() => dispatch({ type: 'clearAlerts' }), [])

  return {
    state,
    now,
    connectionEnabled: enabled,
    setConnectionEnabled,
    applySimulation,
    switchToHardware,
    clearHistory,
    clearAlerts,
  }
}
