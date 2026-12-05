# Smart Water Quality Monitor: Start-up & User Guide

This is a local guide for running and demonstrating the system. It is not tracked by git.

---

## 1. What you need

| Item | Notes |
|---|---|
| Wokwi account (browser) | Runs the ESP32 simulation: https://wokwi.com |
| Node.js 22.18 or newer (24 LTS recommended) | Check with `node -v` |
| This repository | `~/iot-smart-water-quality-monitoring`, branch `feature/mqtt-web-dashboard` |
| Internet access | Both Wokwi and the dashboard connect to the public broker `broker.emqx.io` |

You need to do the one-time install only once:

```bash
cd ~/iot-smart-water-quality-monitoring/dashboard
npm install
```

---

## 2. Start the ESP32 (Wokwi)

1. Open your Wokwi project: https://wokwi.com/projects/476390961379145729
2. **sketch.ino**: replace its contents with `firmware/sketch.ino` from this repository.
3. **libraries.txt**: make sure it lists all four libraries:
   ```
   OneWire
   DallasTemperature
   PubSubClient
   ArduinoJson
   ```
4. **diagram.json**: leave it as it is. The circuit is unchanged.
5. Press **▶ Start simulation**.
6. Watch the serial monitor. Startup is complete when you see:
   ```
   Connecting to WiFi (Wokwi-GUEST)... CONNECTED!
   Connecting to MQTT Broker (broker.emqx.io)... CONNECTED!
   Telemetry Publishing Topic: waterquality/sensors/readings
   Command Subscription Topic: waterquality/sensors/commands/ESP32_WATER_01
   ```
   After that, a telemetry line appears every 3 seconds, ending in `"fw":"2.0.0"`:
   ```
   [MQTT -> Dashboard] Published telemetry: {"device_id":"ESP32_WATER_01","ph":7.00, ... ,"fw":"2.0.0"}
   ```

> Keep the Wokwi tab open while you demo. If the simulation stops, the dashboard
> shows the readings as **Stale** after 10 s and **Device offline** after about 20 s.

---

## 3. Start the dashboard

```bash
cd ~/iot-smart-water-quality-monitoring/dashboard
npm run dev
```

Open **http://localhost:5173** in your browser.

Within a few seconds the header should show:

- 🟢 **Broker connected**: the dashboard is connected to `broker.emqx.io`.
- 🟢 **Device online**: telemetry from the ESP32 is arriving.
- **Firmware: v2.0.0**, with **no** orange *MOCK DEVICE* badge. That means the data comes from the real Wokwi ESP32.
- A mode badge: **HARDWARE MODE** or **SIMULATION MODE**.

To stop the dashboard, press `Ctrl + C` in the terminal.

---

## 4. Tour of the dashboard

| Section | What it shows |
|---|---|
| **Header** | Broker and device status, operating mode, firmware, device ID, last update time, and a **Disconnect/Connect** button |
| **Water quality assessment** | **GOOD**, **WARNING** or **CRITICAL**; which parameters caused the alert; the threshold table; the LED the ESP32 lit (`ESP32 LED: GREEN/RED`) |
| **Sensor cards** | pH, turbidity (NTU), TDS (ppm) and temperature (°C), each with a status badge, trend arrow and mini chart |
| **Live sensor history** | A chart for one sensor at a time (use the tabs), with 5 min / 15 min / all-stored ranges. Hover for exact values. Dashed lines mark the thresholds |
| **Alerts & events** | A timestamped log of quality warnings, critical alerts, device online/offline, MQTT connection events and command results. You can filter it and clear it |
| **Sensor simulation control** | Presets, four sliders with −/+ buttons, **Apply to ESP32**, and **Return to hardware mode** |
| **Reading history** | The last 10 readings, **Export CSV** and **Clear** |

### Thresholds used

| Parameter | Normal | WARNING | CRITICAL (demo tier) |
|---|---|---|---|
| pH | 6.5 – 8.5 | outside 6.5 – 8.5 | < 5.5 or > 9.5 |
| Turbidity | ≤ 5 NTU | > 5 NTU | > 25 NTU |
| TDS | ≤ 500 ppm | > 500 ppm | > 800 ppm |
| Temperature | shown and monitored only; it never changes the assessment | | |

---

## 5. Using the system

### 5.1 Live readings (HARDWARE mode)

The ESP32 starts in **HARDWARE mode**, where the readings come from the circuit:

| Wokwi part | Controls | Range |
|---|---|---|
| Left potentiometer (GPIO 34) | pH | 4.0 – 10.0 |
| Middle potentiometer (GPIO 35) | Turbidity, *inverted*: turn up for clearer water | 100 – 0 NTU |
| Right potentiometer (GPIO 32) | TDS | 0 – 1000 ppm |
| DS18B20 (GPIO 4) | Temperature: click it to set a value | °C |

Turn a knob in Wokwi, and the matching card changes within about 3 seconds.

### 5.2 Applying a water scenario (SIMULATION mode)

1. In **Sensor simulation control**, click a preset:

   | Preset | pH | Turbidity | TDS | Temp | Expected result | LED |
   |---|---|---|---|---|---|---|
   | **Good water** | 7.0 | 2 | 250 | 25 | GOOD | 🟢 green |
   | **Moderate water** | 6.0 | 15 | 450 | 28 | WARNING (pH, turbidity) | 🔴 red |
   | **Poor water** | 4.0 | 100 | 900 | 35 | CRITICAL (pH, turbidity, TDS) | 🔴 red |

2. The four sliders move to the preset values. **Nothing is sent yet.** Each slider shows its **Target** next to the **ESP32 actual** value.
3. Click **Apply to ESP32**. The status line then moves through:
   - *Sent — waiting for ESP32 acknowledgement…*
   - *ESP32 acknowledged — waiting for confirming telemetry…*
   - ✅ **Confirmed by ESP32 telemetry**
4. The cards, the assessment and the LEDs in Wokwi update. Wokwi's serial monitor prints `[CMD] Applied: SIMULATION mode -> …`.

You can also set custom values with the sliders or the −/+ buttons, then click **Apply to ESP32**.

### 5.3 Returning to HARDWARE mode

Click **Return to hardware mode**. The mode badge changes to **HARDWARE MODE**,
Wokwi prints `RAW VALUES -> …` lines again, and the potentiometers and DS18B20
control the readings once more.

### 5.4 Checking the LEDs

Watch the two LEDs on the Wokwi canvas and compare them with **ESP32 LED** in the assessment panel. They should always match:

- 🟢 **Green (GPIO 18)**: all readings are within thresholds, and nothing is worsening.
- 🔴 **Red (GPIO 19)**: a threshold is exceeded, or the firmware's trend check sees a parameter worsening.

Right after a big change, red can stay on for up to about 15 s while the trend check settles. That is expected.

### 5.5 History and CSV export

- **Export CSV** downloads every stored reading as `water-quality-history-<timestamp>.csv`.
- **Clear** deletes the stored history after you confirm.
- History is stored **only in this browser** (up to 1200 readings, about 1 hour). It is not kept on any server.

### 5.6 Disconnect and reconnect

- Click **Disconnect** in the header. The cards turn grey and show **Stale**, and the controls are disabled.
- Click **Connect**. The readings stay marked *Stale* until the **next new** telemetry arrives. This is deliberate: old data is never shown as live.

---

## 6. Quick health check (optional)

With Wokwi running, run this in a second terminal:

```bash
cd ~/iot-smart-water-quality-monitoring/dashboard
npm run test:e2e
```

Expected output: `responding device reports firmware 2.0.0`, then 8 × `PASS` and
`All end-to-end MQTT checks passed.`

> The test drives the device through all three presets and back to HARDWARE mode.
> If you were in the middle of a scenario, re-apply it afterwards.

Other developer commands, all run in `dashboard/`:

```bash
npm test            # unit tests
npm run build       # production build
npm run lint        # lint
```

---

## 7. Practising without Wokwi (mock device)

To try the dashboard when Wokwi is not running:

```bash
cd ~/iot-smart-water-quality-monitoring/dashboard
npm run mock-device        # leave running; Ctrl + C to stop
```

The dashboard then shows an orange **MOCK DEVICE** badge. **Never run the mock and
Wokwi at the same time**, because both would answer as `ESP32_WATER_01`. Stop the
mock before a real demo.

---

## 8. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Header shows **Waiting for device** or **Device not reporting** | The Wokwi simulation is not running, or is still starting. Check that the serial monitor shows `Published telemetry` lines. Startup takes about 10–20 s |
| `npm run test:e2e` says *no device is publishing* | Same as above: start Wokwi and wait for the telemetry lines |
| **MOCK DEVICE** badge appears during a real demo | A mock is still running somewhere. Stop it with `Ctrl + C` |
| Wokwi build error `ArduinoJson.h: No such file` | Add `ArduinoJson` to `libraries.txt` |
| Wokwi serial: `FAILED (rc=-2)` for MQTT | Broker unreachable. The firmware retries on its own; check your internet connection |
| Wokwi serial: no `"fw":"2.0.0"` in the telemetry | Wokwi is still running the old sketch. Paste `firmware/sketch.ino` again |
| Command shows **Rejected by ESP32** with a reason | The device refused the values: out of range, wrong type, or sent too quickly. Adjust them and apply again |
| Command shows **No confirmation from ESP32 (timed out)** | The device did not answer within 10 s. Check that Wokwi is running and still connected |
| Header shows **Reconnecting…** | Internet or broker interruption. The dashboard retries every 3 s and resubscribes automatically |
| Port 5173 already in use | Vite picks the next free port; open the URL it prints |

---

## 9. Demo-day checklist

- [ ] No mock device running.
- [ ] Wokwi started at least a minute early; serial shows `Published telemetry … "fw":"2.0.0"`.
- [ ] `npm run dev` running; header shows **Broker connected**, **Device online**, **v2.0.0**, and no MOCK badge.
- [ ] Optional: `npm run test:e2e` passes 8/8.
- [ ] Demo order: live readings (turn knobs) → **Good** → **Moderate** → **Poor** (watch the LEDs) → **Return to hardware mode** → charts and alerts → **Export CSV** → **Disconnect/Connect**.
- [ ] Mention the limits: simulated sensors, no drinking-water certification, and a public broker with no authentication.

---

## 10. Shutting down

1. Press `Ctrl + C` in the dashboard terminal.
2. Stop the Wokwi simulation (■).
