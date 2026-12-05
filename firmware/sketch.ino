#include <WiFi.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>

/*
  ============================================================
  IoT-Based Smart Water Quality Monitoring System
  ESP32 Firmware with Live MQTT Dashboard Integration

  Sensors (Simulated in Wokwi):
    - pH Sensor        -> Potentiometer (GPIO 34 / ADC1_CH6)
    - Turbidity Sensor -> Potentiometer (GPIO 35 / ADC1_CH7)
    - TDS Sensor       -> Potentiometer (GPIO 32 / ADC1_CH4)
    - Temperature      -> DS18B20 Digital Sensor (GPIO 4)
    - Status LEDs      -> Green (GPIO 18), Red (GPIO 19)

  Telemetry Protocol:
    - Transport: MQTT over TCP (broker.emqx.io:1883)
    - Topic:     waterquality/sensors/readings
    - Payload:   JSON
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

// Forward Declarations
WaterQualityData readSensors();
void updateHistory(WaterQualityData data);
bool checkThresholds(WaterQualityData data);
bool checkPredictiveTrend();
void updateLEDs(bool thresholdAlert, bool predictiveAlert);
void printSensorData(WaterQualityData data, bool thresholdAlert, bool predictiveAlert);
void printTrendAnalysis();
void publishTelemetryToDashboard(WaterQualityData data);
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

  // Initialize Network Connections
  connectToWiFi();
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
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

  unsigned long currentTime = millis();
  if (currentTime - lastSampleTime >= SAMPLE_INTERVAL) {
    lastSampleTime = currentTime;

    // 1. Read all analog/digital sensors
    WaterQualityData data = readSensors();

    // 2. Local edge trend tracking
    updateHistory(data);
    bool thresholdAlert = checkThresholds(data);
    bool predictiveAlert = checkPredictiveTrend();

    // 3. Local hardware status LEDs
    updateLEDs(thresholdAlert, predictiveAlert);

    // 4. Transmit live JSON telemetry to Web Dashboard via MQTT
    publishTelemetryToDashboard(data);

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
  int attempts = 0;
  while (!mqttClient.connected() && attempts < 3) {
    Serial.print("Connecting to MQTT Broker (");
    Serial.print(MQTT_BROKER);
    Serial.print(")...");

    // Generate unique client ID to prevent broker collision
    String clientId = "ESP32_Wokwi_Client_" + String(random(0xffff), HEX);

    if (mqttClient.connect(clientId.c_str())) {
      Serial.println(" CONNECTED!");
      Serial.print("Telemetry Publishing Topic: ");
      Serial.println(MQTT_TOPIC);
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
// TRANSMIT JSON TELEMETRY TO DASHBOARD
// ------------------------------------------------------------
void publishTelemetryToDashboard(WaterQualityData data) {
  if (!mqttClient.connected()) {
    Serial.println("[MQTT] Not connected. Skipping transmission.");
    return;
  }

  // Build JSON payload matching backend API ingestion schema
  char jsonPayload[256];
  snprintf(jsonPayload, sizeof(jsonPayload),
    "{\"device_id\":\"%s\",\"ph\":%.2f,\"turbidity\":%.2f,\"tds\":%.1f,\"temperature\":%.1f}",
    DEVICE_ID,
    data.ph,
    data.turbidity,
    data.tds,
    data.temperature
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
// SENSOR ACQUISITION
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

  float latestPH = phHistory[latestIdx];
  float prevPH = phHistory[prevIdx];
  bool phWorsening = (latestPH < 7.0) ? (latestPH < prevPH) : (latestPH > prevPH);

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
