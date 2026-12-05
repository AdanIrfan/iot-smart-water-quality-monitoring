// Water-quality assessment. Pure functions so they can be unit-tested.
import { SENSORS, THRESHOLDS, type SensorKey, type SensorValues } from '../config.ts'

export type Level = 'GOOD' | 'WARNING' | 'CRITICAL'
export type ParamStatus = 'normal' | 'warning' | 'critical'

export interface Issue {
  key: SensorKey
  severity: 'warning' | 'critical'
  message: string
}

export interface Assessment {
  level: Level
  params: Record<'ph' | 'turbidity' | 'tds', ParamStatus>
  /** Temperature never affects `level`; it only gets an informational flag. */
  temperatureNotice: boolean
  issues: Issue[]
}

const fmt = (key: SensorKey, v: number) => `${v.toFixed(SENSORS[key].decimals)} ${SENSORS[key].unit}`

export function assessPh(ph: number): ParamStatus {
  const t = THRESHOLDS.ph
  if (ph < t.critMin || ph > t.critMax) return 'critical'
  if (ph < t.warnMin || ph > t.warnMax) return 'warning'
  return 'normal'
}

export function assessMax(value: number, warnMax: number, critMax: number): ParamStatus {
  if (value > critMax) return 'critical'
  if (value > warnMax) return 'warning'
  return 'normal'
}

export function assess(v: SensorValues): Assessment {
  const params = {
    ph: assessPh(v.ph),
    turbidity: assessMax(v.turbidity, THRESHOLDS.turbidity.warnMax, THRESHOLDS.turbidity.critMax),
    tds: assessMax(v.tds, THRESHOLDS.tds.warnMax, THRESHOLDS.tds.critMax),
  }

  const issues: Issue[] = []
  if (params.ph !== 'normal') {
    const side = v.ph < THRESHOLDS.ph.warnMin ? 'too acidic' : 'too alkaline'
    issues.push({
      key: 'ph',
      severity: params.ph,
      message: `pH ${fmt('ph', v.ph)} is ${side} (allowed ${THRESHOLDS.ph.warnMin}–${THRESHOLDS.ph.warnMax})`,
    })
  }
  if (params.turbidity !== 'normal') {
    issues.push({
      key: 'turbidity',
      severity: params.turbidity,
      message: `Turbidity ${fmt('turbidity', v.turbidity)} exceeds ${THRESHOLDS.turbidity.warnMax} NTU`,
    })
  }
  if (params.tds !== 'normal') {
    issues.push({
      key: 'tds',
      severity: params.tds,
      message: `TDS ${fmt('tds', v.tds)} exceeds ${THRESHOLDS.tds.warnMax} ppm`,
    })
  }

  const level: Level = issues.some((i) => i.severity === 'critical')
    ? 'CRITICAL'
    : issues.length > 0
      ? 'WARNING'
      : 'GOOD'

  const t = THRESHOLDS.temperature
  return { level, params, issues, temperatureNotice: v.temperature < t.noticeMin || v.temperature > t.noticeMax }
}

/** Stable fingerprint of which parameters are out of range and how badly. */
export function issuesKey(a: Assessment): string {
  return a.issues.map((i) => `${i.key}:${i.severity}`).join('|')
}
