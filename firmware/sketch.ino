#include <WiFi.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ArduinoJson.h>

/*
  ============================================================
  IoT-Based Smart Water Quality Monitoring System
  ESP32 Firmware with Live MQTT Dashboard Integration
  Firmware v2.0 - two-way MQTT (telemetry + remote commands)

  Sensors (Simulated in Wokwi):
    - pH Sensor        -> Potentiometer (GPIO 34 / ADC1_CH6)
    - Turbidity Sensor -> Potentiometer (GPIO 35 / ADC1_CH7)
    - TDS Sensor       -> Potentiometer (GPIO 32 / ADC1_CH4)
    - Temperature      -> DS18B20 Digital Sensor (GPIO 4)
    - Status LEDs      -> Green (GPIO 18), Red (GPIO 19)

  Operating modes:
    - HARDWARE   (default at boot): readings come from the
                 potentiometers and the DS18B20, exactly as before.
    - SIMULATION: readings come from validated values received on
                 the command topic (sent by the web dashboard).
    A HARDWARE command switches back to the physical sensors.

  Telemetry Protocol:
    - Transport: MQTT over TCP (broker.emqx.io:1883)
    - Telemetry: waterquality/sensors/readings              (publish)
    - Commands:  waterquality/sensors/commands/ESP32_WATER_01 (subscribe)
    - Acks:      waterquality/sensors/ack/ESP32_WATER_01     (publish)
    - Status:    waterquality/sensors/status/ESP32_WATER_01  (publish, retained, LWT)
    - Payload:   JSON (see docs/MQTT_PROTOCOL.md)

  SECURITY NOTE: broker.emqx.io is a PUBLIC broker without
  authentication. Anyone can read these topics or publish to them.
  Commands are validated, but this setup is for demonstration only.
  ============================================================
*/

// ------------------------------------------------------------
// PIN CONFIGURATION
// ------------------------------------------------------------
#define PH_PIN          34
#define TURBIDITY_PIN   35
#define TDS_PIN         32
#define ONE_WIRE_PIN    4

#define GREEN_LED       18
#define RED_LED         19

// ------------------------------------------------------------
// WIFI & MQTT CONFIGURATION
// ------------------------------------------------------------
// Wokwi simulation provides free virtual WiFi access via "Wokwi-GUEST"
const char* WIFI_SSID     = "Wokwi-GUEST";
const char* WIFI_PASSWORD = "";

// Public high-reliability MQTT broker accessible from both Wokwi & your local backend
const char* MQTT_BROKER   = "broker.emqx.io";
const int   MQTT_PORT     = 1883;
const char* MQTT_TOPIC    = "waterquality/sensors/readings";
const char* DEVICE_ID     = "ESP32_WATER_01";

// Device-specific topics for two-way communication
const char* MQTT_COMMAND_TOPIC = "waterquality/sensors/commands/ESP32_WATER_01";
const char* MQTT_ACK_TOPIC     = "waterquality/sensors/ack/ESP32_WATER_01";
const char* MQTT_STATUS_TOPIC  = "waterquality/sensors/status/ESP32_WATER_01";
const char* FIRMWARE_VERSION   = "2.0.0";

// Default PubSubClient buffer is 256 bytes; the extended telemetry needs more
const uint16_t MQTT_BUFFER_SIZE = 512;

WiFiClient espClient;
PubSubClient mqttClient(espClient);

// ------------------------------------------------------------
// DS18B20 TEMPERATURE SETUP
// ------------------------------------------------------------
OneWire oneWire(ONE_WIRE_PIN);
DallasTemperature temperatureSensor(&oneWire);

// ------------------------------------------------------------
// SAMPLING & TIMING CONFIGURATION
// ------------------------------------------------------------
const unsigned long SAMPLE_INTERVAL = 3000; // 3 seconds to match dashboard polling
unsigned long lastSampleTime = 0;
bool forceSample = false;                   // set after a command is applied
unsigned long telemetrySeq = 0;

// ------------------------------------------------------------
// LOCAL THRESHOLDS & HISTORY FOR TREND ANALYSIS
// ------------------------------------------------------------
const float PH_MIN = 6.5;
const float PH_MAX = 8.5;
const float TURBIDITY_MAX = 5.0; // NTU
const float TDS_MAX = 500.0;     // ppm

const int HISTORY_SIZE = 5;
float phHistory[HISTORY_SIZE];
float turbidityHistory[HISTORY_SIZE];
float tdsHistory[HISTORY_SIZE];
int historyIndex = 0;
int historyCount = 0;

struct WaterQualityData {
  float ph;
  float turbidity;
  float tds;
  float temperature;
};

// ------------------------------------------------------------
// OPERATING MODE & SIMULATION STATE
// ------------------------------------------------------------
enum OperatingMode { MODE_HARDWARE, MODE_SIMULATION };
OperatingMode currentMode = MODE_HARDWARE;

// Accepted ranges for simulated values (match the dashboard controls)
const float SIM_PH_MIN = 4.0,   SIM_PH_MAX = 10.0;
const float SIM_TURB_MIN = 0.0, SIM_TURB_MAX = 100.0;
const float SIM_TDS_MIN = 0.0,  SIM_TDS_MAX = 1000.0;
const float SIM_TEMP_MIN = 0.0, SIM_TEMP_MAX = 50.0;

WaterQualityData simulatedData = {7.0, 2.0, 250.0, 25.0};
WaterQualityData lastData = {7.0, 2.0, 250.0, 25.0};
bool hasLastData = false;

// Incoming commands are copied here by the MQTT callback and processed in loop()
const size_t MAX_COMMAND_LENGTH = 384;
char pendingCommand[MAX_COMMAND_LENGTH + 1];
volatile bool commandPending = false;
const unsigned long MIN_COMMAND_INTERVAL = 250; // simple flood protection
unsigned long lastCommandTime = 0;

// Forward Declarations
WaterQualityData acquireData();
WaterQualityData readSensors();
void updateHistory(WaterQualityData data);
void resetHistory();
bool checkThresholds(WaterQualityData data);
bool checkPredictiveTrend();
void updateLEDs(bool thresholdAlert, bool predictiveAlert);
void printSensorData(WaterQualityData data, bool thresholdAlert, bool predictiveAlert);
void printTrendAnalysis();
void publishTelemetryToDashboard(WaterQualityData data, bool thresholdAlert, bool predictiveAlert);
void publishStatus();
void publishAck(const char* cmdId, bool applied, const char* reason);
void onMqttMessage(char* topic, byte* payload, unsigned int length);
void processPendingCommand();
const char* modeName(OperatingMode mode);
void connectToWiFi();
void connectToMQTT();

// ------------------------------------------------------------
// SETUP
// ------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(PH_PIN, INPUT);
  pinMode(TURBIDITY_PIN, INPUT);
  pinMode(TDS_PIN, INPUT);

  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);

  digitalWrite(GREEN_LED, LOW);
  digitalWrite(RED_LED, LOW);

  temperatureSensor.begin();

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   IoT SMART WATER QUALITY MONITORING SYSTEM");
  Serial.println("       ESP32 Live Telemetry + MQTT Dashboard");
  Serial.println("==================================================");
  Serial.print("Firmware v"); Serial.print(FIRMWARE_VERSION);
  Serial.println(" | Boot mode: HARDWARE");

  // Initialize Network Connections
  connectToWiFi();
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(MQTT_BUFFER_SIZE);
  mqttClient.setCallback(onMqttMessage);
  connectToMQTT();

  Serial.println("System operational. Beginning live telemetry acquisition...");
  delay(1000);
}

// ------------------------------------------------------------
// MAIN LOOP
// ------------------------------------------------------------
void loop() {
  // Ensure network connectivity
  if (WiFi.status() != WL_CONNECTED) {
    connectToWiFi();
  }
  if (!mqttClient.connected()) {
    connectToMQTT();
  }
  mqttClient.loop();

  // Handle a remote command received from the dashboard (if any)
  processPendingCommand();

  unsigned long currentTime = millis();
  if (forceSample || currentTime - lastSampleTime >= SAMPLE_INTERVAL) {
    forceSample = false;
    lastSampleTime = currentTime;

    // 1. Read sensors (hardware) or take simulated values (simulation)
    WaterQualityData data = acquireData();
    lastData = data;
    hasLastData = true;

    // 2. Local edge trend tracking
    updateHistory(data);
    bool thresholdAlert = checkThresholds(data);
    bool predictiveAlert = checkPredictiveTrend();

    // 3. Local hardware status LEDs
    updateLEDs(thresholdAlert, predictiveAlert);

    // 4. Transmit live JSON telemetry to Web Dashboard via MQTT
    publishTelemetryToDashboard(data, thresholdAlert, predictiveAlert);

    // 5. Serial Diagnostics
    printSensorData(data, thresholdAlert, predictiveAlert);
    printTrendAnalysis();
  }
}

// ------------------------------------------------------------
// WIFI CONNECTION HANDLER
// ------------------------------------------------------------
void connectToWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.print("Connecting to WiFi (");
  Serial.print(WIFI_SSID);
  Serial.print(")...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println(" CONNECTED!");
    Serial.print("ESP32 IP Address: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println(" FAILED. Will retry in next loop.");
  }
}

// ------------------------------------------------------------
// MQTT CONNECTION HANDLER
// ------------------------------------------------------------
void connectToMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;

  // Last Will: the broker publishes this (retained) if the ESP32 drops off
  char willPayload[96];
  snprintf(willPayload, sizeof(willPayload),
    "{\"device_id\":\"%s\",\"online\":false}", DEVICE_ID);

  int attempts = 0;
  while (!mqttClient.connected() && attempts < 3) {
    Serial.print("Connecting to MQTT Broker (");
    Serial.print(MQTT_BROKER);
    Serial.print(")...");

    // Generate unique client ID to prevent broker collision
    String clientId = "ESP32_Wokwi_Client_" + String(random(0xffff), HEX);

    if (mqttClient.connect(clientId.c_str(), MQTT_STATUS_TOPIC, 1, true, willPayload)) {
      Serial.println(" CONNECTED!");
      Serial.print("Telemetry Publishing Topic: ");
      Serial.println(MQTT_TOPIC);

      // (Re)subscribe on every connection - clean sessions do not keep subscriptions
      if (mqttClient.subscribe(MQTT_COMMAND_TOPIC, 1)) {
        Serial.print("Command Subscription Topic: ");
        Serial.println(MQTT_COMMAND_TOPIC);
      } else {
        Serial.println("[MQTT] Command subscription FAILED.");
      }
      publishStatus();
    } else {
      Serial.print(" FAILED (rc=");
      Serial.print(mqttClient.state());
      Serial.println("). Retrying...");
      delay(1000);
      attempts++;
    }
  }
}

// ------------------------------------------------------------
// MODE HELPERS
// ------------------------------------------------------------
const char* modeName(OperatingMode mode) {
  return mode == MODE_SIMULATION ? "SIMULATION" : "HARDWARE";
}

// Retained online/mode status so the dashboard knows device state immediately
void publishStatus() {
  if (!mqttClient.connected()) return;
  char statusPayload[160];
  snprintf(statusPayload, sizeof(statusPayload),
    "{\"device_id\":\"%s\",\"online\":true,\"mode\":\"%s\",\"firmware\":\"%s\",\"interval_ms\":%lu}",
    DEVICE_ID, modeName(currentMode), FIRMWARE_VERSION, SAMPLE_INTERVAL);
  mqttClient.publish(MQTT_STATUS_TOPIC, statusPayload, true);
}

// ------------------------------------------------------------
// TRANSMIT JSON TELEMETRY TO DASHBOARD
// ------------------------------------------------------------
void publishTelemetryToDashboard(WaterQualityData data, bool thresholdAlert, bool predictiveAlert) {
  if (!mqttClient.connected()) {
    Serial.println("[MQTT] Not connected. Skipping transmission.");
    return;
  }

  // Build JSON payload matching backend API ingestion schema.
  // The first five fields are unchanged from firmware v1; the extra
  // fields are additive, so existing consumers keep working. "fw" lets
  // the dashboard identify the firmware even though the public broker
  // does not deliver the retained status message to new subscribers.
  telemetrySeq++;
  char jsonPayload[384];
  snprintf(jsonPayload, sizeof(jsonPayload),
    "{\"device_id\":\"%s\",\"ph\":%.2f,\"turbidity\":%.2f,\"tds\":%.1f,\"temperature\":%.1f,"
    "\"mode\":\"%s\",\"threshold_alert\":%s,\"predictive_alert\":%s,\"led\":\"%s\","
    "\"seq\":%lu,\"uptime_s\":%lu,\"fw\":\"%s\"}",
    DEVICE_ID,
    data.ph,
    data.turbidity,
    data.tds,
    data.temperature,
    modeName(currentMode),
    thresholdAlert ? "true" : "false",
    predictiveAlert ? "true" : "false",
    (thresholdAlert || predictiveAlert) ? "RED" : "GREEN",
    telemetrySeq,
    millis() / 1000UL,
    FIRMWARE_VERSION
  );

  bool success = mqttClient.publish(MQTT_TOPIC, jsonPayload);
  if (success) {
    Serial.print("[MQTT -> Dashboard] Published telemetry: ");
    Serial.println(jsonPayload);
  } else {
    Serial.println("[MQTT -> Dashboard] Transmission FAILED.");
  }
}

// ------------------------------------------------------------
// RECEIVE COMMANDS FROM DASHBOARD
// ------------------------------------------------------------
// PubSubClient reuses its buffer for publishing, so the payload is copied
// here and processed later in loop() (never publish from inside the callback).
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, MQTT_COMMAND_TOPIC) != 0) return;

  if (length == 0 || length > MAX_COMMAND_LENGTH) {
    Serial.println("[CMD] Ignored: empty or oversized payload.");
    return;
  }
  if (commandPending) {
    Serial.println("[CMD] Ignored: previous command still being processed.");
    return;
  }
  memcpy(pendingCommand, payload, length);
  pendingCommand[length] = '\0';
  commandPending = true;
}

void publishAck(const char* cmdId, bool applied, const char* reason) {
  if (!mqttClient.connected()) return;
  JsonDocument ack;
  ack["device_id"] = DEVICE_ID;
  if (cmdId != nullptr && cmdId[0] != '\0') ack["cmd_id"] = cmdId;
  ack["status"] = applied ? "APPLIED" : "REJECTED";
  ack["mode"] = modeName(currentMode);
  if (reason != nullptr) ack["reason"] = reason;

  char ackPayload[256];
  size_t n = serializeJson(ack, ackPayload, sizeof(ackPayload));
  if (n > 0 && n < sizeof(ackPayload)) {
    mqttClient.publish(MQTT_ACK_TOPIC, ackPayload);
  }
}

// Validates an optional numeric field. Returns false if present but invalid.
// (const access: reading a missing key must not insert it into the document)
static bool readOptionalNumber(const JsonDocument& doc, const char* key, float minV, float maxV, float& out) {
  JsonVariantConst v = doc[key];
  if (v.isNull()) return true;               // omitted -> keep current value
  if (!v.is<float>()) return false;          // must be a JSON number (not string/bool)
  float value = v.as<float>();
  if (isnan(value) || isinf(value) || value < minV || value > maxV) return false;
  out = value;
  return true;
}

static bool isValidCmdId(const char* id) {
  size_t len = strlen(id);
  if (len == 0 || len > 40) return false;
  for (size_t i = 0; i < len; i++) {
    char c = id[i];
    if (!(isalnum((unsigned char)c) || c == '-' || c == '_')) return false;
  }
  return true;
}

void processPendingCommand() {
  if (!commandPending) return;

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, pendingCommand);
  commandPending = false;  // buffer content no longer needed

  if (err || !doc.is<JsonObject>()) {
    Serial.println("[CMD] Rejected: invalid JSON.");
    publishAck(nullptr, false, "INVALID_JSON");
    return;
  }

  // Optional correlation id echoed back in the acknowledgement
  char cmdId[41] = "";
  if (!doc["cmd_id"].isNull()) {
    const char* rawId = doc["cmd_id"].is<const char*>() ? doc["cmd_id"].as<const char*>() : nullptr;
    if (rawId == nullptr || !isValidCmdId(rawId)) {
      publishAck(nullptr, false, "INVALID_CMD_ID");
      return;
    }
    strncpy(cmdId, rawId, sizeof(cmdId) - 1);
  }

  // Only accept commands addressed to this device
  const char* targetId = doc["device_id"].is<const char*>() ? doc["device_id"].as<const char*>() : nullptr;
  if (targetId == nullptr || strcmp(targetId, DEVICE_ID) != 0) {
    Serial.println("[CMD] Rejected: device_id mismatch.");
    publishAck(cmdId, false, "DEVICE_ID_MISMATCH");
    return;
  }

  unsigned long now = millis();
  if (lastCommandTime != 0 && now - lastCommandTime < MIN_COMMAND_INTERVAL) {
    Serial.println("[CMD] Rejected: rate limited.");
    publishAck(cmdId, false, "RATE_LIMITED");
    return;
  }

  const char* mode = doc["mode"].is<const char*>() ? doc["mode"].as<const char*>() : nullptr;
  if (mode == nullptr) {
    publishAck(cmdId, false, "MISSING_MODE");
    return;
  }

  if (strcmp(mode, "HARDWARE") == 0) {
    lastCommandTime = now;
    bool changed = (currentMode != MODE_HARDWARE);
    currentMode = MODE_HARDWARE;
    if (changed) resetHistory();   // don't mix simulated and physical samples in trends
    Serial.println("[CMD] Applied: switched to HARDWARE mode (potentiometers + DS18B20).");
    publishAck(cmdId, true, nullptr);
    publishStatus();
    forceSample = true;
    return;
  }

  if (strcmp(mode, "SIMULATION") != 0) {
    Serial.println("[CMD] Rejected: unknown mode.");
    publishAck(cmdId, false, "UNKNOWN_MODE");
    return;
  }

  // Start from the current simulated values, or the last real reading when
  // entering simulation mode, so omitted fields keep a sensible value.
  WaterQualityData next = (currentMode == MODE_SIMULATION || !hasLastData) ? simulatedData : lastData;
  if (!readOptionalNumber(doc, "ph", SIM_PH_MIN, SIM_PH_MAX, next.ph)) {
    publishAck(cmdId, false, "INVALID_PH"); return;
  }
  if (!readOptionalNumber(doc, "turbidity", SIM_TURB_MIN, SIM_TURB_MAX, next.turbidity)) {
    publishAck(cmdId, false, "INVALID_TURBIDITY"); return;
  }
  if (!readOptionalNumber(doc, "tds", SIM_TDS_MIN, SIM_TDS_MAX, next.tds)) {
    publishAck(cmdId, false, "INVALID_TDS"); return;
  }
  if (!readOptionalNumber(doc, "temperature", SIM_TEMP_MIN, SIM_TEMP_MAX, next.temperature)) {
    publishAck(cmdId, false, "INVALID_TEMPERATURE"); return;
  }

  // Clamp values carried over from hardware readings into the accepted ranges
  next.ph = constrain(next.ph, SIM_PH_MIN, SIM_PH_MAX);
  next.turbidity = constrain(next.turbidity, SIM_TURB_MIN, SIM_TURB_MAX);
  next.tds = constrain(next.tds, SIM_TDS_MIN, SIM_TDS_MAX);
  next.temperature = constrain(next.temperature, SIM_TEMP_MIN, SIM_TEMP_MAX);

  lastCommandTime = now;
  bool changed = (currentMode != MODE_SIMULATION);
  simulatedData = next;
  currentMode = MODE_SIMULATION;
  if (changed) resetHistory();

  Serial.printf("[CMD] Applied: SIMULATION mode -> pH %.2f | Turbidity %.2f NTU | TDS %.1f ppm | Temp %.1f C\n",
                next.ph, next.turbidity, next.tds, next.temperature);
  publishAck(cmdId, true, nullptr);
  if (changed) publishStatus();
  forceSample = true;   // publish confirming telemetry right away
}

// ------------------------------------------------------------
// DATA ACQUISITION (mode dispatcher)
// ------------------------------------------------------------
WaterQualityData acquireData() {
  if (currentMode == MODE_SIMULATION) {
    return simulatedData;
  }
  return readSensors();   // original physical sensor path
}

// ------------------------------------------------------------
// SENSOR ACQUISITION (HARDWARE MODE - original logic)
// ------------------------------------------------------------
WaterQualityData readSensors() {
  WaterQualityData data;

  // Read pH potentiometer (ADC: 0 -> pH 4.0, 4095 -> pH 10.0)
  int phRaw = analogRead(PH_PIN);
  data.ph = 4.0 + ((float)phRaw / 4095.0) * 6.0;

  // Read Turbidity potentiometer (Voltage inverted: ADC high = clean, ADC low = dirty)
  // Range: 0 (clean) to 100 NTU (turbid)
  int turbidityRaw = analogRead(TURBIDITY_PIN);
  data.turbidity = 100.0 - ((float)turbidityRaw / 4095.0) * 100.0;

  // Read TDS potentiometer (ADC: 0 -> 0 ppm, 4095 -> 1000 ppm)
  int tdsRaw = analogRead(TDS_PIN);
  data.tds = ((float)tdsRaw / 4095.0) * 1000.0;

  Serial.printf(
  "RAW VALUES -> pH: %d | Turbidity: %d | TDS: %d\n",
  phRaw, turbidityRaw, tdsRaw
);

  // Read DS18B20 digital temperature
  temperatureSensor.requestTemperatures();
  data.temperature = temperatureSensor.getTempCByIndex(0);
  if (data.temperature < -50.0) {
    data.temperature = 24.5; // Fallback if sensor disconnected in simulation
  }

  return data;
}

// ------------------------------------------------------------
// UPDATE ROLLING HISTORY
// ------------------------------------------------------------
void updateHistory(WaterQualityData data) {
  phHistory[historyIndex] = data.ph;
  turbidityHistory[historyIndex] = data.turbidity;
  tdsHistory[historyIndex] = data.tds;

  historyIndex = (historyIndex + 1) % HISTORY_SIZE;
  if (historyCount < HISTORY_SIZE) {
    historyCount++;
  }
}

// Called on mode changes so trends never compare simulated and physical samples
void resetHistory() {
  historyIndex = 0;
  historyCount = 0;
}

// ------------------------------------------------------------
// THRESHOLD CHECK
// ------------------------------------------------------------
bool checkThresholds(WaterQualityData data) {
  bool phBad = (data.ph < PH_MIN || data.ph > PH_MAX);
  bool turbidityBad = (data.turbidity > TURBIDITY_MAX);
  bool tdsBad = (data.tds > TDS_MAX);
  return phBad || turbidityBad || tdsBad;
}

// ------------------------------------------------------------
// TREND-BASED PREDICTIVE ALERT (Edge detection)
// ------------------------------------------------------------
bool checkPredictiveTrend() {
  if (historyCount < HISTORY_SIZE) return false;

  int latestIdx = (historyIndex - 1 + HISTORY_SIZE) % HISTORY_SIZE;
  int prevIdx = historyIndex;

  float turbidityChange = turbidityHistory[latestIdx] - turbidityHistory[prevIdx];
  float tdsChange = tdsHistory[latestIdx] - tdsHistory[prevIdx];

  bool turbidityWorsening = (turbidityChange > 3.0);
  bool tdsWorsening = (tdsChange > 30.0);

  // pH is worsening when it moves further away from neutral (7.0).
  // (v1 compared only the direction of change, which flagged a recovery
  //  such as 4.0 -> 7.0 as "worsening".) 0.05 deadband ignores tiny jitter.
  float latestPH = phHistory[latestIdx];
  float prevPH = phHistory[prevIdx];
  bool phWorsening = fabs(latestPH - 7.0) > fabs(prevPH - 7.0) + 0.05;

  return turbidityWorsening || tdsWorsening || phWorsening;
}

// ------------------------------------------------------------
// HARDWARE LED STATUS
// ------------------------------------------------------------
void updateLEDs(bool thresholdAlert, bool predictiveAlert) {
  if (thresholdAlert || predictiveAlert) {
    digitalWrite(GREEN_LED, LOW);
    digitalWrite(RED_LED, HIGH);
  } else {
    digitalWrite(GREEN_LED, HIGH);
    digitalWrite(RED_LED, LOW);
  }
}

// ------------------------------------------------------------
// SERIAL OUTPUT DIAGNOSTICS
// ------------------------------------------------------------
void printSensorData(WaterQualityData data, bool thresholdAlert, bool predictiveAlert) {
  Serial.println("--------------------------------------------------");
  Serial.print("Mode        : "); Serial.println(modeName(currentMode));
  Serial.print("pH          : "); Serial.println(data.ph, 2);
  Serial.print("Turbidity   : "); Serial.print(data.turbidity, 2); Serial.println(" NTU");
  Serial.print("TDS         : "); Serial.print(data.tds, 2); Serial.println(" ppm");
  Serial.print("Temperature : "); Serial.print(data.temperature, 2); Serial.println(" C");

  Serial.print("Threshold Status : ");
  Serial.println(thresholdAlert ? "WARNING / CRITICAL" : "NORMAL");

  Serial.print("Predictive Trend : ");
  if (historyCount < HISTORY_SIZE) {
    Serial.println("COLLECTING DATA");
  } else {
    Serial.println(predictiveAlert ? "PREDICTIVE WARNING" : "STABLE");
  }
  Serial.println("--------------------------------------------------");
}

void printTrendAnalysis() {
  if (historyCount < HISTORY_SIZE) return;

  int latestIdx = (historyIndex - 1 + HISTORY_SIZE) % HISTORY_SIZE;
  int prevIdx = historyIndex;

  Serial.println("TREND ANALYSIS");
  Serial.print("  pH trend        : ");
  if (phHistory[latestIdx] > phHistory[prevIdx]) Serial.println("INCREASING");
  else if (phHistory[latestIdx] < phHistory[prevIdx]) Serial.println("DECREASING");
  else Serial.println("STABLE");

  Serial.print("  Turbidity trend : ");
  if (turbidityHistory[latestIdx] > turbidityHistory[prevIdx]) Serial.println("INCREASING (Worsening)");
  else if (turbidityHistory[latestIdx] < turbidityHistory[prevIdx]) Serial.println("DECREASING (Improving)");
  else Serial.println("STABLE");

  Serial.print("  TDS trend       : ");
  if (tdsHistory[latestIdx] > tdsHistory[prevIdx]) Serial.println("INCREASING (Worsening)");
  else if (tdsHistory[latestIdx] < tdsHistory[prevIdx]) Serial.println("DECREASING (Improving)");
  else Serial.println("STABLE");
  Serial.println();
}
