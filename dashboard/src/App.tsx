import { Droplets } from 'lucide-react'
import { DEVICE_ID, MQTT_URL } from './config.ts'
import { Card } from './components/ui.tsx'

export default function App() {
  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-6 lg:px-8">
        <Card className="flex items-center gap-3 p-6">
          <Droplets className="h-6 w-6 text-blue-600" aria-hidden />
          <div>
            <h1 className="text-lg font-semibold">Smart Water Quality Monitoring</h1>
            <p className="text-sm text-slate-500">
              Device {DEVICE_ID} · broker {MQTT_URL}
            </p>
          </div>
        </Card>
      </main>
    </div>
  )
}
