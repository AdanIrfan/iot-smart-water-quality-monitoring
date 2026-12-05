import { ShieldAlert } from 'lucide-react'
import { useMemo } from 'react'
import { AlertPanel } from './components/AlertPanel.tsx'
import { AssessmentPanel } from './components/AssessmentPanel.tsx'
import { ChartPanel } from './components/ChartPanel.tsx'
import { ControlPanel } from './components/ControlPanel.tsx'
import { Header } from './components/Header.tsx'
import { HistoryPanel } from './components/HistoryPanel.tsx'
import { SensorCard } from './components/SensorCard.tsx'
import { SENSOR_KEYS, TOPICS } from './config.ts'
import { useWaterMonitor } from './hooks/useWaterMonitor.ts'
import { assess } from './lib/assessment.ts'
import { isFresh } from './lib/monitor.ts'

export default function App() {
  const { state, now, connectionEnabled, setConnectionEnabled, applySimulation, switchToHardware, clearHistory, clearAlerts } = useWaterMonitor()
  const fresh = isFresh(state, now)
  const assessment = useMemo(() => (state.latest ? assess(state.latest) : null), [state.latest])

  return (
    <div className="min-h-screen">
      <Header state={state} now={now} connectionEnabled={connectionEnabled} onToggleConnection={setConnectionEnabled} />

      <main className="mx-auto max-w-screen-2xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <AssessmentPanel assessment={assessment} reading={state.latest} fresh={fresh} />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {SENSOR_KEYS.map((k) => (
            <SensorCard
              key={k}
              sensorKey={k}
              reading={state.latest}
              history={state.history}
              fresh={fresh}
              status={!assessment ? null : k === 'temperature' ? (assessment.temperatureNotice ? 'notice' : 'monitor') : assessment.params[k]}
            />
          ))}
        </div>

        <div className="grid gap-6 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <ChartPanel history={state.history} now={now} />
          </div>
          <AlertPanel alerts={state.alerts} onClear={clearAlerts} />
        </div>

        <div className="grid gap-6 xl:grid-cols-5">
          <div className="xl:col-span-3">
            <ControlPanel
              reading={state.latest}
              fresh={fresh}
              connected={state.connection === 'connected'}
              command={state.command}
              onApply={applySimulation}
              onHardware={switchToHardware}
            />
          </div>
          <div className="xl:col-span-2">
            <HistoryPanel history={state.history} onClear={clearHistory} />
          </div>
        </div>

        <footer className="flex flex-col gap-3 rounded-xl border border-orange-200 bg-orange-50/60 p-4 text-xs text-slate-600 md:flex-row md:items-start">
          <ShieldAlert className="h-5 w-5 shrink-0 text-orange-600" aria-hidden />
          <div className="space-y-1">
            <p>
              <strong className="text-navy-900">Demonstration system.</strong> Readings come from a Wokwi-simulated ESP32 with potentiometers
              standing in for pH, turbidity and TDS probes. Results are not laboratory measurements and must never be used to certify drinking-water safety.
            </p>
            <p>
              Uses the <strong>public</strong> EMQX broker without authentication: anyone can read or publish on these topics. Messages are validated and
              filtered by device ID, but this is not production security. {state.ignoredMessages > 0 && <>Ignored {state.ignoredMessages} invalid/foreign message(s) this session. </>}
              Topics: <code className="font-mono">{TOPICS.telemetry}</code> · <code className="font-mono">{TOPICS.command}</code>
            </p>
          </div>
        </footer>
      </main>
    </div>
  )
}
