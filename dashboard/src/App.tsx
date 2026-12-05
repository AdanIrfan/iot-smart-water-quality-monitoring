import { useMemo } from 'react'
import { AlertPanel } from './components/AlertPanel.tsx'
import { AssessmentPanel } from './components/AssessmentPanel.tsx'
import { ChartPanel } from './components/ChartPanel.tsx'
import { Header } from './components/Header.tsx'
import { HistoryPanel } from './components/HistoryPanel.tsx'
import { SensorCard } from './components/SensorCard.tsx'
import { SENSOR_KEYS } from './config.ts'
import { useWaterMonitor } from './hooks/useWaterMonitor.ts'
import { assess } from './lib/assessment.ts'
import { isFresh } from './lib/monitor.ts'

export default function App() {
  const { state, now, connectionEnabled, setConnectionEnabled, clearHistory, clearAlerts } = useWaterMonitor()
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

        <HistoryPanel history={state.history} onClear={clearHistory} />
      </main>
    </div>
  )
}
