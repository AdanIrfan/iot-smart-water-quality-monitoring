import { AlertOctagon, AlertTriangle, CheckCircle2, HelpCircle, Info, Lightbulb } from 'lucide-react'
import { THRESHOLDS } from '../config.ts'
import type { Assessment } from '../lib/assessment.ts'
import { formatTime } from '../lib/format.ts'
import type { Reading } from '../lib/protocol.ts'
import { Card } from './ui.tsx'

const LEVEL_STYLE = {
  GOOD: { ring: 'border-emerald-200 bg-emerald-50', text: 'text-emerald-700', icon: CheckCircle2, title: 'GOOD', summary: 'All monitored parameters are within the configured thresholds.' },
  WARNING: { ring: 'border-orange-200 bg-orange-50', text: 'text-orange-700', icon: AlertTriangle, title: 'WARNING', summary: 'One or more parameters are outside the configured thresholds.' },
  CRITICAL: { ring: 'border-red-200 bg-red-50', text: 'text-red-700', icon: AlertOctagon, title: 'CRITICAL', summary: 'One or more parameters exceed the severe (critical) limits.' },
} as const

export function AssessmentPanel({ assessment, reading, fresh }: { assessment: Assessment | null; reading: Reading | null; fresh: boolean }) {
  if (!assessment || !reading) {
    return (
      <Card className="flex h-full items-center gap-4 p-6">
        <HelpCircle className="h-10 w-10 text-slate-300" aria-hidden />
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Water quality assessment</p>
          <p className="mt-1 text-lg font-semibold text-slate-500">Awaiting telemetry from the ESP32…</p>
          <p className="mt-1 text-sm text-slate-500">Start the Wokwi simulation; readings arrive every 3 seconds.</p>
        </div>
      </Card>
    )
  }

  const style = LEVEL_STYLE[assessment.level]
  const Icon = style.icon

  return (
    <Card className={`h-full overflow-hidden ${fresh ? '' : 'opacity-80'}`}>
      <div className={`flex flex-wrap items-start gap-5 border-b p-6 ${fresh ? style.ring : 'border-slate-200 bg-slate-50'}`}>
        <Icon className={`h-12 w-12 shrink-0 ${fresh ? style.text : 'text-slate-400'}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Water quality assessment</p>
          <p className={`mt-1 text-3xl font-bold tracking-tight ${fresh ? style.text : 'text-slate-500'}`}>
            {style.title}
            {!fresh && <span className="ml-3 align-middle text-sm font-semibold text-orange-600">STALE · last data {formatTime(reading.ts)}</span>}
          </p>
          <p className="mt-1 text-sm text-slate-600">{style.summary}</p>
        </div>
        {reading.led && (
          <div className="flex items-center gap-2 rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200" title="LED state reported by the ESP32 firmware">
            <Lightbulb className="h-4 w-4" aria-hidden />
            ESP32 LED:
            <span className={`inline-block h-3 w-3 rounded-full ${reading.led === 'GREEN' ? 'bg-emerald-500 shadow-[0_0_6px] shadow-emerald-400' : 'bg-red-500 shadow-[0_0_6px] shadow-red-400'}`} />
            <span className="font-semibold">{reading.led}</span>
          </div>
        )}
      </div>

      <div className="grid gap-6 p-6 md:grid-cols-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Parameters causing alerts</h3>
          {assessment.issues.length === 0 ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden /> None — pH, turbidity and TDS are within limits.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {assessment.issues.map((i) => (
                <li key={i.key} className="flex items-start gap-2 text-sm">
                  {i.severity === 'critical' ? (
                    <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-500" aria-hidden />
                  )}
                  <span>
                    <span className={`font-semibold ${i.severity === 'critical' ? 'text-red-700' : 'text-orange-700'}`}>{i.severity.toUpperCase()}:</span> {i.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {assessment.temperatureNotice && (
            <p className="mt-3 flex items-start gap-2 text-xs text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              Temperature {reading.temperature.toFixed(1)} °C is outside the typical {THRESHOLDS.temperature.noticeMin}–{THRESHOLDS.temperature.noticeMax} °C band
              (informational only — it does not change the assessment).
            </p>
          )}
          {reading.predictiveAlert && (
            <p className="mt-3 flex items-start gap-2 text-xs text-orange-700">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              ESP32 edge trend analysis reports a <strong>predictive warning</strong> (a parameter is worsening).
            </p>
          )}
        </div>

        <div className="rounded-lg bg-slate-50 p-4 text-xs text-slate-600">
          <h3 className="font-semibold uppercase tracking-wider text-slate-500">Thresholds</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="py-1 font-medium">Parameter</th>
                <th className="py-1 font-medium">Warning outside</th>
                <th className="py-1 font-medium">Critical beyond*</th>
              </tr>
            </thead>
            <tbody className="font-mono text-navy-700">
              <tr>
                <td className="py-1 font-sans">pH</td>
                <td>{THRESHOLDS.ph.warnMin} – {THRESHOLDS.ph.warnMax}</td>
                <td>&lt; {THRESHOLDS.ph.critMin} or &gt; {THRESHOLDS.ph.critMax}</td>
              </tr>
              <tr>
                <td className="py-1 font-sans">Turbidity</td>
                <td>&gt; {THRESHOLDS.turbidity.warnMax} NTU</td>
                <td>&gt; {THRESHOLDS.turbidity.critMax} NTU</td>
              </tr>
              <tr>
                <td className="py-1 font-sans">TDS</td>
                <td>&gt; {THRESHOLDS.tds.warnMax} ppm</td>
                <td>&gt; {THRESHOLDS.tds.critMax} ppm</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-3 leading-relaxed text-slate-500">
            *Critical tier is a demonstration-only severity level defined for this project. This system uses
            simulated sensors and <strong>does not certify water as safe to drink</strong>.
          </p>
        </div>
      </div>
    </Card>
  )
}
