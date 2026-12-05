# IoT Smart Water Quality Monitoring System
### ESP32 Live Telemetry + Two-Way MQTT Dashboard

An ESP32 water-quality monitor, simulated in Wokwi. It reads pH, turbidity, TDS and
temperature, then publishes the readings over MQTT to a React web dashboard. The
dashboard shows live values, an assessment, charts, alerts and history. It can also
send **commands back to the ESP32** to switch it into a simulation mode with chosen
sensor values.

> ⚠️ This is a demonstration system with simulated sensors. It does **not**
> certify water as safe to drink, and it uses a **public** MQTT broker with no
> authentication (see [Security](#security-public-broker)).

```
┌──────────────────────────┐   MQTT/TCP :1883    ┌──────────────────┐   MQTT/WSS :8084   ┌─────────────────────┐
│ ESP32 (Wokwi)            │ ──────────────────▶ │ broker.emqx.io   │ ─────────────────▶ │ React dashboard     │
│ pots: pH 34, turb 35,    │  readings, ack,     │ (public EMQX)    │  readings, ack,    │ (browser, MQTT.js)  │
│ TDS 32 · DS18B20 GPIO 4  │  status (LWT)       │                  │  status            │                     │
│ LEDs: green 18, red 19   │ ◀────────────────── │                  │ ◀───────────────── │ sliders / presets   │
└──────────────────────────┘   commands          └──────────────────┘   commands         └─────────────────────┘
```

## Repository layout

| Path | Contents |
|---|---|
| `firmware/` | Wokwi project: `sketch.ino` (firmware v2.0), `diagram.json` (original circuit, **unchanged**), `libraries.txt`, `wokwi-project.txt` |
| `dashboard/` | React + Vite + TypeScript + Tailwind CSS + Recharts + Lucide + MQTT.js web app |
| `dashboard/src/lib/` | Framework-free logic: protocol parsing/validation, assessment, history/CSV, state reducer (unit-tested) |
| `dashboard/scripts/` | `e2e-mqtt-test.ts` (real broker round-trip test) and `mock-device.ts` (ESP32 stand-in for development) |
| `docs/MQTT_PROTOCOL.md` | Topics, JSON payloads, validation rules, security notes |
| `docs/TESTING.md` | Automated tests, demonstration scenarios 1–5, verification results and limitations |

## Hardware (unchanged)

| Component | ESP32 GPIO | Notes |
|---|---|---|
| pH potentiometer | 34 (ADC1_CH6) | 0–4095 maps to pH 4.0–10.0 |
| Turbidity potentiometer | 35 (ADC1_CH7) | inverted: 4095 is 0 NTU, 0 is 100 NTU |
| TDS potentiometer | 32 (ADC1_CH4) | 0–4095 maps to 0–1000 ppm |
| DS18B20 temperature | 4 (OneWire, 4.7 kΩ pull-up) | 24.5 °C fallback if disconnected |
| Green LED | 18 (220 Ω) | ON when no threshold or trend alert |
| Red LED | 19 (220 Ω) | ON on a threshold or predictive alert |

`diagram.json` is the original circuit, byte for byte. No wiring was changed.

## Quick start

### 1. Run the ESP32 in Wokwi

1. Open the original project (https://wokwi.com/projects/476390961379145729) or
   create a new ESP32 project.
2. Replace **`sketch.ino`** with `firmware/sketch.ino` from this repository.
3. Make sure **`libraries.txt`** lists `OneWire`, `DallasTemperature`,
   `PubSubClient` **and `ArduinoJson`**. ArduinoJson is new and is needed to parse
   commands. Copy `firmware/libraries.txt`, or add it in Wokwi's Library Manager.
4. Keep `diagram.json` as it is. It is identical to `firmware/diagram.json`.
5. Press ▶. The serial monitor should show:
   ```
   Connecting to WiFi (Wokwi-GUEST)... CONNECTED!
   Connecting to MQTT Broker (broker.emqx.io)... CONNECTED!
   Telemetry Publishing Topic: waterquality/sensors/readings
   Command Subscription Topic: waterquality/sensors/commands/ESP32_WATER_01
   ```

### 2. Run the dashboard

You need Node.js 22.18 or newer; Node 24 LTS is recommended. The helper scripts rely on Node running TypeScript directly.

```bash
cd dashboard
npm install
npm run dev            # open http://localhost:5173
```

The header should show **Broker connected** and, within about 3 s, **Device online**.

Other commands (run them in `dashboard/`):

```bash
npm test               # unit tests (Vitest)
npm run build          # type-check + production build into dashboard/dist (git-ignored)
npm run preview        # serve the production build
npm run lint           # oxlint
npm run test:e2e       # real two-way MQTT test against the running device
npm run mock-device    # ESP32 stand-in when Wokwi is not running (do not run both)
```

Optional configuration: copy `dashboard/.env.example` to `dashboard/.env.local`.

| Variable | Default |
|---|---|
| `VITE_MQTT_URL` | `wss://broker.emqx.io:8084/mqtt` |
| `VITE_DEVICE_ID` | `ESP32_WATER_01` |

## Features

**Firmware (v2.0).** All original behaviour is kept: Wi-Fi, MQTT, potentiometer
and DS18B20 reading, 3-second telemetry on the original topic, threshold checks,
5-sample trend analysis, LEDs and serial diagnostics. Added in v2.0:

- **HARDWARE mode** (the default at boot): readings come from the physical sensors, exactly as in v1.
- **SIMULATION mode**: values come from validated MQTT commands. A `HARDWARE` command switches back.
- Command subscription on `waterquality/sensors/commands/ESP32_WATER_01`. Each command is validated for device ID, type, range, size and rate, and gets an ack.
- An online/offline **status** topic with an MQTT Last Will, so the dashboard knows when the device disappears. Status is published retained, but retained delivery on the public broker was inconsistent in testing, so the dashboard does not depend on it.
- Extra telemetry fields: `mode`, `threshold_alert`, `predictive_alert`, `led`, `seq`, `uptime_s`, `fw`. The original five fields are unchanged.
- The PubSubClient buffer is raised to 512 bytes for the longer payload.

**Dashboard**
- Overview: broker and device status, firmware version, operating mode, last-update time, manual connect/disconnect.
- Four live sensor cards with value, unit, status, icon, trend and a sparkline.
- Assessment panel showing GOOD, WARNING or CRITICAL, the exact parameters that caused it, the threshold table and the ESP32's LED state.
- A live chart for each sensor: tabs, time axis, tooltips, units, threshold lines, 5 min / 15 min / all-stored ranges, and breaks in the line where data is missing.
- Alert and event log with timestamps. It covers water-quality changes, critical alerts, device offline or stale, MQTT failures and reconnects, and command results.
- Simulation controls: four sliders with ± buttons, the GOOD / MODERATE / POOR presets, and an **Apply to ESP32** button. Target and actual values are shown separately, and each command shows *sent → acknowledged → confirmed by telemetry*, or rejected or timed out.
- History of up to 1200 readings (about 1 hour), a recent-readings table, CSV export and a clear-history button.
- Stale-data protection. Readings are greyed and labelled *Stale* after 10 s without telemetry, and also while disconnected. After a reconnect, a reading is not shown as fresh until new telemetry arrives.

### Assessment thresholds

| Parameter | WARNING outside (project thresholds) | CRITICAL beyond (demo-only tier) |
|---|---|---|
| pH | 6.5 – 8.5 | < 5.5 or > 9.5 |
| Turbidity | > 5 NTU | > 25 NTU |
| TDS | > 500 ppm | > 800 ppm |
| Temperature | monitored only; flagged outside 10–30 °C, never changes the assessment | — |

The CRITICAL tier is a severity level invented for this demonstration. It is not a
regulatory limit. The firmware's LED logic uses only the WARNING thresholds, as in
the original code.

### History storage

History is kept in **this browser only** (localStorage, key
`wq-dashboard:history:v1`). There is no backend or database. Other browsers and
devices each keep their own history, and readings that arrive while no dashboard is
open are not stored anywhere.

## MQTT summary

| Topic | Direction |
|---|---|
| `waterquality/sensors/readings` | ESP32 → dashboard (original, unchanged) |
| `waterquality/sensors/commands/ESP32_WATER_01` | dashboard → ESP32 |
| `waterquality/sensors/ack/ESP32_WATER_01` | ESP32 → dashboard |
| `waterquality/sensors/status/ESP32_WATER_01` | ESP32 → dashboard (retained, Last Will) |

The ESP32 uses TCP **1883**. Browsers cannot open TCP sockets, so the dashboard uses
MQTT over WebSockets at **`wss://broker.emqx.io:8084/mqtt`**. The `ws://` alternative
is port 8083, and the path is always `/mqtt`. Payloads and validation rules:
[docs/MQTT_PROTOCOL.md](docs/MQTT_PROTOCOL.md).

## Security (public broker)

`broker.emqx.io` is free and public. **Anyone can read these topics or publish to
them.** Commands are validated on the ESP32: device ID, JSON types, value ranges,
payload size and a rate limit. The dashboard ignores foreign or implausible
telemetry. No secrets are involved: the Wi-Fi network is Wokwi-GUEST, there are no
broker credentials, and the device does not publish its IP address. This is enough
for a classroom demonstration but **not production security**. A real deployment
needs a private broker with TLS, per-device credentials and topic ACLs.

## Verification status

Details: [docs/TESTING.md](docs/TESTING.md).

| Verified | Against |
|---|---|
| ✅ Unit tests (24), type-check, lint, production build | dashboard code |
| ✅ Firmware compiles, 0 warnings from `sketch.ino` (arduino-cli, ESP32 core 4.0.0) | firmware source |
| ✅ `diagram.json`, GPIO defines and `readSensors()` identical to the original | original Wokwi files |
| ✅ Two-way MQTT through `broker.emqx.io`: presets, LED field, rejections, hardware mode | **mock device only** |
| ✅ Dashboard in a headless browser: preset confirmation, disconnect/reconnect stale handling | **mock device only** |
| ✅ **Two-way MQTT with the real Wokwi ESP32** (`npm run test:e2e`, 8/8: firmware 2.0.0, GOOD/MODERATE/POOR, 3 rejections, return to HARDWARE) | **Wokwi ESP32** |
| ⏳ Visual checks: Wokwi LEDs, potentiometer/DS18B20 control in HARDWARE mode, dashboard UI with the real device | to do by hand (docs/TESTING.md §2) |

## Changes to the original firmware's behaviour

The only behaviour that changed, apart from the additions above, is pH in the
**predictive trend**. v1 flagged pH as "worsening" whenever it moved upward while
at or above 7.0, or downward while below it. A recovery such as 4.0 → 7.0 therefore
counted as worsening and kept the red LED on. v2 flags pH only when it moves
**further from neutral (7.0)**, with a 0.05 deadband. The turbidity and TDS trend
rules are unchanged.
