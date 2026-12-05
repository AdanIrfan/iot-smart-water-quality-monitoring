# MQTT Protocol

All messages are UTF-8 JSON. Device ID: `ESP32_WATER_01`.

## Broker endpoints

| Client | Transport | URL / host | Port |
|---|---|---|---|
| ESP32 (Wokwi, PubSubClient) | MQTT over TCP | `broker.emqx.io` | **1883** |
| Web dashboard (browser, MQTT.js) | MQTT over WebSocket + TLS | `wss://broker.emqx.io:8084/mqtt` | **8084** |
| Alternative for browsers | MQTT over WebSocket | `ws://broker.emqx.io:8083/mqtt` | 8083 |

Browsers cannot open raw TCP sockets, so they cannot use port 1883. EMQX serves
MQTT over WebSockets on 8083 (ws) and 8084 (wss), and the path must be `/mqtt`.
(Source: EMQX documentation for the public broker and its WebSocket client
examples.) The dashboard uses `wss://…:8084/mqtt` by default because it also works
when the page itself is served over HTTPS. Set `VITE_MQTT_URL` to override it.

## Topics

| Topic | Direction | QoS | Retained | Purpose |
|---|---|---|---|---|
| `waterquality/sensors/readings` | ESP32 → dashboard | 0 | no | Telemetry every 3 s (**original topic, unchanged**) |
| `waterquality/sensors/commands/ESP32_WATER_01` | dashboard → ESP32 | 1 | **no** | Mode / simulated value commands |
| `waterquality/sensors/ack/ESP32_WATER_01` | ESP32 → dashboard | 0 | no | Result of each command |
| `waterquality/sensors/status/ESP32_WATER_01` | ESP32 → dashboard | 0 (Last Will: 1) | **yes** | Online/offline + mode. Also the Last Will |

PubSubClient can only *publish* at QoS 0, so every ESP32 message is QoS 0; only
its Last Will is registered at QoS 1. The dashboard publishes commands at QoS 1 and
the ESP32 subscribes at QoS 1.

## Telemetry — `waterquality/sensors/readings`

```json
{
  "device_id": "ESP32_WATER_01",
  "ph": 7.00,
  "turbidity": 2.00,
  "tds": 250.0,
  "temperature": 25.0,
  "mode": "SIMULATION",
  "threshold_alert": false,
  "predictive_alert": false,
  "led": "GREEN",
  "seq": 128,
  "uptime_s": 391,
  "fw": "2.0.0"
}
```

The first five fields are exactly the same as in firmware v1: same names, order and
number format. The other fields are **added**, so anything that reads the original
payload keeps working. The dashboard also accepts a v1 payload, which it shows with
mode "unknown".

| Field | Type | Meaning |
|---|---|---|
| `device_id` | string | Always `ESP32_WATER_01` |
| `ph` | number (2 dp) | pH, 4.0–10.0 from the potentiometer mapping |
| `turbidity` | number (2 dp) | NTU, 0–100 |
| `tds` | number (1 dp) | ppm, 0–1000 |
| `temperature` | number (1 dp) | °C from the DS18B20. Falls back to 24.5 if the sensor is missing |
| `mode` | `"HARDWARE"` \| `"SIMULATION"` | Where the values came from |
| `threshold_alert` | bool | Firmware threshold check (pH 6.5–8.5, turbidity ≤ 5, TDS ≤ 500) |
| `predictive_alert` | bool | Firmware 5-sample trend check |
| `led` | `"GREEN"` \| `"RED"` | The LED the firmware just lit |
| `seq` | integer | Message counter since boot. Used to drop duplicates |
| `uptime_s` | integer | Seconds since boot |
| `fw` | string | Firmware version (`2.0.0`). The mock device sends `mock-2.0.0` |

## Command — `waterquality/sensors/commands/ESP32_WATER_01`

Switch to simulation mode and set values:

```json
{
  "device_id": "ESP32_WATER_01",
  "mode": "SIMULATION",
  "ph": 7.0,
  "turbidity": 2.0,
  "tds": 250.0,
  "temperature": 25.0,
  "cmd_id": "web-m3k2x9-a1b2c3"
}
```

Return to the physical sensors (potentiometers + DS18B20):

```json
{ "device_id": "ESP32_WATER_01", "mode": "HARDWARE", "cmd_id": "web-m3k2x9-d4e5f6" }
```

### Validation rules (enforced by the ESP32)

| Rule | Rejection `reason` |
|---|---|
| Payload is a JSON object of at most 384 bytes | `INVALID_JSON` (oversized payloads are dropped silently) |
| `cmd_id` is optional: 1–40 chars of `[A-Za-z0-9_-]` | `INVALID_CMD_ID` |
| `device_id` must equal `ESP32_WATER_01` | `DEVICE_ID_MISMATCH` |
| At least 250 ms since the last accepted command | `RATE_LIMITED` |
| `mode` present | `MISSING_MODE` |
| `mode` is `HARDWARE` or `SIMULATION` | `UNKNOWN_MODE` |
| `ph` is a JSON number in 4–10 | `INVALID_PH` |
| `turbidity` is a JSON number in 0–100 | `INVALID_TURBIDITY` |
| `tds` is a JSON number in 0–1000 | `INVALID_TDS` |
| `temperature` is a JSON number in 0–50 | `INVALID_TEMPERATURE` |

Sensor fields are optional in a `SIMULATION` command. An omitted field keeps its
current simulated value. When the device first enters simulation mode, omitted
fields start from the last hardware reading. If any field is invalid, the whole
command is rejected and nothing changes. Strings such as `"7"` are rejected.

After an accepted command the ESP32 publishes its telemetry straight away, without
waiting for the 3-second tick. Every change of mode resets the 5-sample trend
history, so trends never mix simulated and physical readings.

## Acknowledgement — `waterquality/sensors/ack/ESP32_WATER_01`

```json
{ "device_id": "ESP32_WATER_01", "cmd_id": "web-m3k2x9-a1b2c3", "status": "APPLIED", "mode": "SIMULATION" }
{ "device_id": "ESP32_WATER_01", "cmd_id": "web-m3k2x9-a1b2c3", "status": "REJECTED", "mode": "HARDWARE", "reason": "INVALID_PH" }
```

### How the dashboard confirms a command

1. **Sent**: the dashboard publishes the command with QoS 1 and a new `cmd_id`.
2. **Acknowledged**: an `APPLIED` ack arrives with that `cmd_id`.
3. **Confirmed**: telemetry arrives whose `mode` and values match the target,
   allowing for the firmware's rounding.

The UI keeps target and actual values apart until step 3. With no confirmation
after 10 s, the command is shown as timed out.

## Status / Last Will — `waterquality/sensors/status/ESP32_WATER_01` (retained)

```json
{ "device_id": "ESP32_WATER_01", "online": true, "mode": "HARDWARE", "firmware": "2.0.0", "interval_ms": 3000 }
{ "device_id": "ESP32_WATER_01", "online": false }
```

> **Observed on 2026-12-05:** retained delivery on `broker.emqx.io` was
> **inconsistent**. In one probe, a client that subscribed right after a retained
> publish to a random topic received nothing. In later sessions, the retained
> `online:false` status *was* delivered (`retain=true`) to new subscribers over
> both TCP and WSS. Treat retained status as best-effort. The dashboard does not
> rely on it: device liveness comes from telemetry freshness, and the firmware
> version comes from the telemetry `fw` field. The Last Will is delivered live.
> A retained `online:false` can also be stale, left over from an earlier session.
> The dashboard treats any fresh telemetry as overriding it.

The ESP32 publishes the `online: true` message on every connection and on every
mode change. It registers the `online: false` message as its MQTT **Last Will**,
which the broker publishes if the device drops off without disconnecting cleanly,
for example when the Wokwi simulation is stopped. The broker only notices after the
keep-alive window: PubSubClient's default keep-alive is 15 s, so expect about 20 s.
Separately, the dashboard marks data stale after 10 s without telemetry.

The mock device (`npm run mock-device`) reports `mock-2.0.0`, in its status and in
the telemetry `fw` field. The dashboard then shows a **MOCK DEVICE** badge, and
`npm run test:e2e` prints a NOTE, so mock data cannot be mistaken for data from the
Wokwi ESP32.

## Security notes (public broker)

`broker.emqx.io` is a **free public broker with no authentication**. Anyone on the
internet can subscribe to these topics or publish to them. The precautions below
reduce accidental interference. They are **not** security:

- Commands go to a device-specific topic, and the ESP32 checks `device_id`, types and ranges.
- The ESP32 rate-limits commands and caps the payload size. It never runs anything taken from a message.
- The dashboard ignores telemetry with a different `device_id` or implausible values, and counts the messages it ignored.
- Commands are never retained. A retained command would be replayed every time the device reconnects.
- No secrets or personal data are sent. Wokwi-GUEST has no password, and the ESP32's IP address is not published.

Anyone who knows the topic can still spoof telemetry or commands. A production
system would need its own broker with TLS, per-device credentials and topic ACLs.

The same is true of retained messages. PubSubClient cannot tell the firmware
whether an incoming message was retained. If the broker served retained messages
and someone published a *retained* command to the command topic, the ESP32 would
apply it after each reconnect. To clear one, publish an empty retained message to
that topic; the ESP32 ignores empty payloads.
