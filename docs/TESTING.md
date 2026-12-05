# Testing & Demonstration Guide

## 1. Automated checks

Run these from `dashboard/`:

| Command | What it checks |
|---|---|
| `npm test` | Unit tests (Vitest): payload parsing and validation, assessment levels for all three presets, threshold boundaries, CSV export, history storage, stale/reconnect detection, command lifecycle, alert de-duplication |
| `npm run typecheck` | TypeScript for the app, the tests and the helper scripts |
| `npm run build` | TypeScript type-check and production build |
| `npm run lint` | oxlint |
| `npm run test:e2e` | **Real MQTT round trip** through `broker.emqx.io`, using the same WebSocket transport as the browser (see below) |

### End-to-end MQTT test (`npm run test:e2e`)

The script stands in for the dashboard on the real public broker. It sends real
commands and waits for the device to answer:

1. Telemetry arrives on `waterquality/sensors/readings` (ESP32 → dashboard).
2. GOOD preset: the device sends an `APPLIED` ack and telemetry with matching values. Expects LED `GREEN`.
3. MODERATE preset: ack, matching telemetry, LED `RED`.
4. POOR preset: ack, matching telemetry, LED `RED`.
5. Validation: a command with a different `device_id`, an out-of-range pH, or a TDS sent as a string is `REJECTED` with the matching reason.
6. HARDWARE command: ack, then telemetry with `mode: "HARDWARE"`.

**Run it while the Wokwi simulation is running** to test the real firmware in both
directions. Without Wokwi, start `npm run mock-device` in another terminal first.
The script always prints a NOTE naming the device that answered. With Wokwi it
should say `responding device reports firmware 2.0.0`; with the mock it says
`MOCK device`.

## 2. Manual demonstration in Wokwi + dashboard

Before you start:

- Wokwi: open the project, use `firmware/sketch.ino`, `diagram.json` and `libraries.txt`, and press ▶.
  Wait until the serial monitor shows `Command Subscription Topic: …`.
- Dashboard: in `dashboard/`, run `npm run dev` and open http://localhost:5173.
  The header should show *Broker connected* and *Device online*.

| # | Steps | Expected result | Where to look |
|---|---|---|---|
| 1 | Click **Good water**, then **Apply to ESP32** | The status line goes *Sent → acknowledged → Confirmed by ESP32 telemetry*. The cards show 7.00 / 2.00 / 250.0 / 25.0. The assessment is **GOOD**. | Wokwi serial: `[CMD] Applied: SIMULATION mode …`. **Green LED** on in Wokwi. The dashboard shows `ESP32 LED: GREEN`. |
| 2 | **Moderate water**, then Apply | **WARNING**. The panel lists pH 6.00 (too acidic) and turbidity 15.00 NTU. TDS 450 stays *Normal*. | **Red LED** on. A *Water quality warning* event appears. |
| 3 | **Poor water**, then Apply | **CRITICAL**. pH, turbidity and TDS are all listed as critical. | **Red LED** on. A critical event lists all three parameters. |
| 4 | Click **Return to hardware mode**. Turn the three potentiometers. Click the DS18B20 and change its temperature. | The mode badge shows HARDWARE. Values follow the knobs within about 3 s, and temperature follows the DS18B20. | Wokwi serial shows `RAW VALUES -> …` lines again, as in the original firmware. |
| 5a | Click **Disconnect** in the header | *Broker disconnected*. The cards turn grey and show **Stale**. The assessment shows `STALE · last data …`. Controls are disabled. | Event log: *Disconnected from broker (manual)*. |
| 5b | Click **Connect** | Values stay marked stale until the **first new** telemetry arrives, then return to normal. | *Connected to MQTT broker*, then *Device online*. |
| 5c | Stop the Wokwi simulation while the dashboard stays open | After 10 s: *Device not reporting* and stale readings. After about 20 s the broker publishes the Last Will and the dashboard shows *Device offline*. | Event log |
| 5d | Turn off Wi-Fi on your computer for about 10 s, then turn it back on | *MQTT connection lost — reconnecting*. MQTT.js retries every 3 s and the dashboard resubscribes on its own. | Event log |

Extra checks:

- Change a slider without pressing Apply. The control shows *Target* and *ESP32 actual* side by side, and the status line says *Targets not yet applied to the device*.
- Click **Export CSV**. A file named `water-quality-history-<timestamp>.csv` downloads. Click **Clear** to empty the local history (it asks for confirmation first).

## 3. Results recorded during development (2026-12-05)

### Static and unit checks

| Check | Result |
|---|---|
| `npm test` | 24/24 passed |
| `npm run typecheck`, `npm run build`, `npm run lint` | passed. Lint: 0 warnings. Build shows only Vite's chunk-size notice |
| Firmware compile: `arduino-cli` 1.6.0, core `esp32:esp32` 4.0.0, board `esp32:esp32:esp32`, ArduinoJson 7.4.3, PubSubClient 2.8, OneWire 2.3.8, DallasTemperature 4.0.6, `--warnings all` | compiled. **0 warnings from `sketch.ino`**. Flash 992,588 B (75 %), RAM 50,828 B (15 %). The original v1 sketch builds with the same toolchain at 980,068 B |
| `diagram.json` compared with the original download | byte-identical (same SHA-256). GPIO `#define`s and `readSensors()` identical to v1 |

### Tests against the MOCK device (`scripts/mock-device.ts`, not the ESP32)

All of these went through the real public broker: mock on TCP 1883, test client
or browser on WSS 8084.

| Check | Result |
|---|---|
| `npm run test:e2e` | 8/8 passed: telemetry received, GOOD (LED GREEN), MODERATE (WARNING, RED), POOR (CRITICAL, RED), 3 rejections (`DEVICE_ID_MISMATCH`, `INVALID_PH`, `INVALID_TDS`), HARDWARE mode |
| Headless browser: MODERATE preset applied from the UI | reached *Confirmed by ESP32 telemetry*. WARNING listing pH and turbidity, LED RED |
| Headless browser, Scenario 5 (Disconnect, then Connect) | all four cards *Stale* and Apply disabled while disconnected. **Still stale right after reconnecting**, then fresh once new telemetry arrived. No page errors. *MOCK DEVICE* badge shown |
| Broker behaviour | the Last Will is delivered live. Retained delivery was inconsistent (see MQTT_PROTOCOL.md) |

### Tests against the real Wokwi ESP32 (2026-12-05)

**Result: PASSED (automated, two-way MQTT).** The user ran the simulation in the
Wokwi web editor with `firmware/sketch.ino` and `ArduinoJson` in `libraries.txt`.
Wokwi's own build succeeded. The mock device was **not** running (0 processes).

#### A. Automated: `npm run test:e2e` against the Wokwi ESP32, 8/8 passed

| # | Check | Observed | Result |
|---|---|---|---|
| 1 | Telemetry arrives on `waterquality/sensors/readings`; device identity | pH 4 / 100 NTU / 0 ppm / 22 °C, HARDWARE, LED RED, CRITICAL, **firmware 2.0.0** | ✅ PASS |
| 2 | GOOD preset | ack APPLIED, then 7 / 2 / 250 / 25, SIMULATION, LED GREEN, GOOD | ✅ PASS |
| 3 | MODERATE preset | ack APPLIED, then 6 / 15 / 450 / 28, LED RED, WARNING | ✅ PASS |
| 4 | POOR preset | ack APPLIED, then 4 / 100 / 900 / 35, LED RED, CRITICAL | ✅ PASS |
| 5 | Command for another `device_id` | REJECTED `DEVICE_ID_MISMATCH` | ✅ PASS |
| 6 | Out-of-range pH (42) | REJECTED `INVALID_PH` | ✅ PASS |
| 7 | Non-numeric TDS (`"250"`) | REJECTED `INVALID_TDS` | ✅ PASS |
| 8 | Return to HARDWARE mode | ack APPLIED, telemetry `mode: HARDWARE` | ✅ PASS |

Supporting observation, from a passive subscriber on both broker addresses (EU and
US): the device published `online:true`, `firmware 2.0.0`, and its telemetry
carried `"fw":"2.0.0"`. The HARDWARE readings in checks 1 and 8 (pH 4.00, 100 NTU,
0 ppm) are what the original formula gives with all three potentiometers at their
minimum position.

What these checks prove: the ESP32 receives, validates and applies commands, and
reports results back through the broker. The LED results come from the `led` field
the firmware reports, which records what it wrote to GPIO 18 and 19. They are
**not** a visual check of the rendered LEDs.

#### B. Manual visual verification: outstanding

These have **not** been done against the real Wokwi ESP32 yet. Use the section 2
table.

| Check | How | Status |
|---|---|---|
| LEDs on the Wokwi canvas | Apply GOOD (green on), then MODERATE or POOR (red on); compare with "ESP32 LED" in the dashboard | ⏳ outstanding |
| Potentiometer control | HARDWARE mode: turn the pH, turbidity and TDS knobs; the readings follow within about 3 s | ⏳ outstanding |
| Temperature control | HARDWARE mode: click the DS18B20 and change its temperature; the Temperature card follows | ⏳ outstanding |
| Dashboard reconnect with the real device | Scenario 5a/5b: Disconnect, then Connect; data stays *Stale* until new telemetry arrives. Also 5c: stop Wokwi and check *Device not reporting*, then *Device offline* | ⏳ outstanding. This behaviour has only been checked against the mock |
| Dashboard UI with the real device | Presets and mode switching from the browser, rather than from the test script | ⏳ outstanding |

Other known limitations:

- The firmware was compiled locally with ESP32 Arduino core 4.0.0. Wokwi's web
  compiler may use a different core version; its build succeeded during the
  real-device test.
- In this document "LED GREEN/RED" means the `led` field in telemetry, which
  reports what the firmware wrote to GPIO 18 and 19. Check the physical LEDs in the
  Wokwi canvas.
- The public broker is shared and best-effort. Delays or outages can make tests
  time out. Re-run the test before you debug.
