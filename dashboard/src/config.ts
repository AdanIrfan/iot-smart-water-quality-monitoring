// Central configuration shared by the dashboard, its tests and the helper scripts.
// Topic names and ranges must match firmware/sketch.ino and docs/MQTT_PROTOCOL.md.

export const DEVICE_ID: string = import.meta.env?.VITE_DEVICE_ID ?? 'ESP32_WATER_01'

// Browsers cannot open raw TCP sockets, so the dashboard uses MQTT over
// WebSockets. EMQX public broker: wss://broker.emqx.io:8084/mqtt (TLS) or
// ws://broker.emqx.io:8083/mqtt. The ESP32 keeps using TCP port 1883.
export const MQTT_URL: string = import.meta.env?.VITE_MQTT_URL ?? 'wss://broker.emqx.io:8084/mqtt'

export const TOPICS = {
  telemetry: 'waterquality/sensors/readings', // original v1 topic (unchanged)
  command: `waterquality/sensors/commands/${DEVICE_ID}`,
  ack: `waterquality/sensors/ack/${DEVICE_ID}`,
  status: `waterquality/sensors/status/${DEVICE_ID}`,
} as const

/** The ESP32 publishes every 3 s. A reading older than this is shown as stale. */
export const SAMPLE_INTERVAL_MS = 3000
export const STALE_AFTER_MS = 10_000
/** How long to wait for an ACK + confirming telemetry after sending a command. */
export const COMMAND_TIMEOUT_MS = 10_000

export const MAX_HISTORY = 1200 // ~1 hour at 3 s per reading
export const MAX_ALERTS = 100

export type SensorKey = 'ph' | 'turbidity' | 'tds' | 'temperature'

export interface SensorMeta {
  key: SensorKey
  label: string
  unit: string
  decimals: number
  /** Range accepted by the firmware for SIMULATION commands (= slider range). */
  min: number
  max: number
  step: number
}

export const SENSORS: Record<SensorKey, SensorMeta> = {
  ph: { key: 'ph', label: 'pH Level', unit: 'pH', decimals: 2, min: 4, max: 10, step: 0.1 },
  turbidity: { key: 'turbidity', label: 'Turbidity', unit: 'NTU', decimals: 2, min: 0, max: 100, step: 0.5 },
  tds: { key: 'tds', label: 'TDS', unit: 'ppm', decimals: 1, min: 0, max: 1000, step: 5 },
  temperature: { key: 'temperature', label: 'Temperature', unit: '°C', decimals: 1, min: 0, max: 50, step: 0.5 },
}

export const SENSOR_KEYS: SensorKey[] = ['ph', 'turbidity', 'tds', 'temperature']

/**
 * Water-quality thresholds.
 * WARNING limits are the project's initial thresholds (same as the firmware).
 * CRITICAL limits are a demonstration-only "severe" tier defined for this
 * project; they are NOT regulatory limits. Temperature is monitored only.
 */
export const THRESHOLDS = {
  ph: { warnMin: 6.5, warnMax: 8.5, critMin: 5.5, critMax: 9.5 },
  turbidity: { warnMax: 5, critMax: 25 },
  tds: { warnMax: 500, critMax: 800 },
  /** Informational band only; never changes the assessment. */
  temperature: { noticeMin: 10, noticeMax: 30 },
} as const

export interface SensorValues {
  ph: number
  turbidity: number
  tds: number
  temperature: number
}

export const PRESETS: { id: string; label: string; description: string; values: SensorValues }[] = [
  { id: 'good', label: 'Good water', description: 'All parameters within limits', values: { ph: 7.0, turbidity: 2, tds: 250, temperature: 25 } },
  { id: 'moderate', label: 'Moderate water', description: 'pH and turbidity above limits', values: { ph: 6.0, turbidity: 15, tds: 450, temperature: 28 } },
  { id: 'poor', label: 'Poor water', description: 'Severe contamination scenario', values: { ph: 4.0, turbidity: 100, tds: 900, temperature: 35 } },
]
