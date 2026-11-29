#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// =====================
// WiFi Configuration
// Update these to match your network. Keep in sync with web app Settings.
// =====================
const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const unsigned long WIFI_RECONNECT_MS = 10000;

// Pin map
const int ENTRY_TRIG = 5;
const int ENTRY_ECHO = 18;
const int EXIT_TRIG = 17;
const int EXIT_ECHO = 16;
const int SERVO_PIN = 13;
const int BUZZER_PIN = 12;
const int I2C_SDA = 21;
const int I2C_SCL = 22;

// Parking config
const int TOTAL_SLOTS = 20;
const int DETECT_CM = 15;          // vehicle detected when distance <= this
const int CLEAR_CM = 20;           // hysteresis clear threshold
const unsigned long GATE_OPEN_MS = 3500;
const unsigned long SENSOR_INTERVAL_MS = 250;
const unsigned long STATUS_INTERVAL_MS = 1000;
const unsigned long BUZZER_BEEP_MS = 120;

// Components
LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo gateServo;
WebServer server(80);

// State
bool slotOccupied[TOTAL_SLOTS];
bool gateOpen = false;
bool autoMode = true;
unsigned long gateOpenedAt = 0;
unsigned long lastSensorRead = 0;
unsigned long lastStatusSend = 0;
unsigned long buzzerOffAt = 0;
unsigned long lastWifiAttempt = 0;
int lastAvailable = TOTAL_SLOTS;
String serialBuffer = "";
String lastEvent = "boot";
String lastReason = "system";

struct SensorState {
  bool detected;
  bool lastDetected;
  unsigned long stableSince;
  int cm;
};

SensorState entrySensor = {false, false, 0, 999};
SensorState exitSensor = {false, false, 0, 999};

int readDistanceCm(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  unsigned long duration = pulseIn(echoPin, HIGH, 25000UL);
  if (duration == 0) return 999;
  int cm = (int)(duration * 0.0343 / 2.0);
  if (cm < 0) cm = 999;
  if (cm > 400) cm = 400;
  return cm;
}

void beep(unsigned long ms = BUZZER_BEEP_MS) {
  digitalWrite(BUZZER_PIN, HIGH);
  buzzerOffAt = millis() + ms;
}

int countAvailable() {
  int available = 0;
  for (int i = 0; i < TOTAL_SLOTS; i++) if (!slotOccupied[i]) available++;
  return available;
}

String buildStatusJson(const char *event = "", const char *reason = "") {
  int available = countAvailable();
  String json = "{";
  json += "\"type\":\"status\"";
  json += ",\"entryCm\":" + String(entrySensor.cm);
  json += ",\"exitCm\":" + String(exitSensor.cm);
  json += ",\"occupied\":" + String(TOTAL_SLOTS - available);
  json += ",\"available\":" + String(available);
  json += ",\"total\":" + String(TOTAL_SLOTS);
  json += ",\"gate\":\""; json += (gateOpen ? "open" : "closed"); json += "\"";
  json += ",\"auto\":"; json += (autoMode ? "true" : "false");
  json += ",\"wifiConnected\":"; json += (WiFi.status() == WL_CONNECTED ? "true" : "false");
  json += ",\"ip\":\""; json += (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : ""); json += "\"";
  json += ",\"slots\":[";
  for (int i = 0; i < TOTAL_SLOTS; i++) {
    json += slotOccupied[i] ? "true" : "false";
    if (i < TOTAL_SLOTS - 1) json += ",";
  }
  json += "]";
  if (event && strlen(event) > 0) {
    json += ",\"event\":\""; json += event; json += "\"";
  }
  if (reason && strlen(reason) > 0) {
    json += ",\"reason\":\""; json += reason; json += "\"";
  }
  json += "}";
  return json;
}

void updateLcd() {
  int available = countAvailable();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("S:");
  lcd.print(available);
  lcd.print("/");
  lcd.print(TOTAL_SLOTS);
  lcd.print(autoMode ? " A" : " M");
  if (WiFi.status() == WL_CONNECTED) lcd.print(" W");
  else lcd.print("");

  lcd.setCursor(0, 1);
  if (available == 0) {
    lcd.print("PARKING FULL   ");
  } else {
    lcd.print("Gate:");
    lcd.print(gateOpen ? "OPEN " : "CLOSE");
    if (WiFi.status() == WL_CONNECTED) {
      String ip = WiFi.localIP().toString();
      // show last octet for compactness
      int lastDot = ip.lastIndexOf('.');
      if (lastDot >= 0) {
        lcd.print(".");
        lcd.print(ip.substring(lastDot + 1));
      }
    } else {
      lcd.print("     ");
    }
  }
}

void sendStatus(const char *event = "", const char *reason = "") {
  if (event && strlen(event) > 0) lastEvent = event;
  if (reason && strlen(reason) > 0) lastReason = reason;
  String json = buildStatusJson(event, reason);
  Serial.println(json);
}

void sendEvent(const char *event, const char *reason = "") {
  sendStatus(event, reason);
}

void setGate(bool open, const char *reason) {
  if (gateOpen == open) return;
  gateOpen = open;
  gateServo.write(open ? 90 : 0);
  gateOpenedAt = millis();
  beep(open ? 150 : 80);
  sendEvent(open ? "gate_opened" : "gate_closed", reason);
  updateLcd();
}

bool stableDetect(SensorState &s, int cm) {
  bool rawDetected = cm <= DETECT_CM;
  bool rawClear = cm >= CLEAR_CM;
  bool next = s.detected;
  if (rawDetected) next = true;
  else if (rawClear) next = false;

  if (next != s.lastDetected) {
    s.lastDetected = next;
    s.stableSince = millis();
  }
  // debounce: 300ms stable
  if (millis() - s.stableSince >= 300) {
    bool changed = s.detected != next;
    s.detected = next;
    s.cm = cm;
    return changed;
  }
  s.cm = cm;
  return false;
}

void handleEntryVehicle() {
  int available = countAvailable();
  if (available <= 0) {
    beep(400);
    sendEvent("entry_denied", "parking_full");
    return;
  }
  for (int i = 0; i < TOTAL_SLOTS; i++) {
    if (!slotOccupied[i]) {
      slotOccupied[i] = true;
      break;
    }
  }
  setGate(true, "entry");
  sendEvent("vehicle_entered", "entry_sensor");
  updateLcd();
}

void handleExitVehicle() {
  int occupied = TOTAL_SLOTS - countAvailable();
  if (occupied <= 0) {
    sendEvent("exit_ignored", "no_vehicle");
    return;
  }
  for (int i = TOTAL_SLOTS - 1; i >= 0; i--) {
    if (slotOccupied[i]) {
      slotOccupied[i] = false;
      break;
    }
  }
  setGate(true, "exit");
  sendEvent("vehicle_exited", "exit_sensor");
  updateLcd();
}

void handleCommand(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;

  if (cmd.indexOf("\"cmd\":\"open_gate\"") >= 0 || cmd == "OPEN" || cmd == "open_gate") {
    autoMode = false;
    setGate(true, "manual_open");
    sendStatus("manual_command", "open_gate");
  } else if (cmd.indexOf("\"cmd\":\"close_gate\"") >= 0 || cmd == "CLOSE" || cmd == "close_gate") {
    autoMode = false;
    setGate(false, "manual_close");
    sendStatus("manual_command", "close_gate");
  } else if (cmd.indexOf("\"cmd\":\"auto\"") >= 0 || cmd == "AUTO" || cmd == "auto") {
    autoMode = true;
    sendEvent("mode_changed", "auto");
    updateLcd();
  } else if (cmd.indexOf("\"cmd\":\"status\"") >= 0 || cmd == "STATUS" || cmd == "status") {
    sendStatus("status_request", "command");
  } else if (cmd.indexOf("\"cmd\":\"reset\"") >= 0 || cmd == "RESET" || cmd == "reset") {
    for (int i = 0; i < TOTAL_SLOTS; i++) slotOccupied[i] = false;
    autoMode = true;
    setGate(false, "reset");
    sendEvent("system_reset", "command");
    updateLcd();
  }
}

void handleSerialCommand(String line) {
  handleCommand(line);
}

void readSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialBuffer.length() > 0) {
        handleSerialCommand(serialBuffer);
        serialBuffer = "";
      }
    } else {
      if (serialBuffer.length() < 240) serialBuffer += c;
    }
  }
}

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Max-Age", "86400");
}

void handleOptions() {
  sendCorsHeaders();
  server.send(204);
}

void handleApiStatus() {
  sendCorsHeaders();
  server.send(200, "application/json", buildStatusJson(lastEvent.c_str(), lastReason.c_str()));
}

void handleApiCommand() {
  sendCorsHeaders();
  String cmd = "";
  if (server.hasArg("cmd")) cmd = server.arg("cmd");
  if (cmd.length() == 0 && server.hasArg("plain")) cmd = server.arg("plain");
  if (cmd.length() == 0) {
    for (int i = 0; i < server.args(); i++) {
      if (server.argName(i) == "plain") cmd = server.arg(i);
    }
  }
  if (cmd.length() == 0) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"missing_cmd\"}");
    return;
  }
  handleCommand(cmd);
  server.send(200, "application/json", buildStatusJson(lastEvent.c_str(), lastReason.c_str()));
}

void handleRoot() {
  sendCorsHeaders();
  String html = "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>ESP32 Smart Parking</title>";
  html += "<style>body{font-family:system-ui;background:#0c1412;color:#eef5f0;padding:24px}code{background:#18221f;padding:2px 6px;border-radius:6px}</style></head><body>";
  html += "<h1>ESP32 Smart Parking API</h1>";
  html += "<p>Status: <code>/api/status</code></p>";
  html += "<p>Command: <code>/api/command?cmd=open_gate</code> or POST JSON <code>{\"cmd\":\"open_gate\"}</code></p>";
  html += "<p>Current IP: <code>" + WiFi.localIP().toString() + "</code></p>";
  html += "</body></html>";
  server.send(200, "text/html", html);
}

void handleNotFound() {
  sendCorsHeaders();
  server.send(404, "application/json", "{\"ok\":false,\"error\":\"not_found\"}");
}

void setupWebServer() {
  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/status", HTTP_GET, handleApiStatus);
  server.on("/api/command", HTTP_GET, handleApiCommand);
  server.on("/api/command", HTTP_POST, handleApiCommand);
  server.on("/api/status", HTTP_OPTIONS, handleOptions);
  server.on("/api/command", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);
  server.begin();
  Serial.println("{\"type\":\"status\",\"event\":\"wifi_server_started\",\"reason\":\"http_80\"}");
}

void setupWiFi() {
  if (String(WIFI_SSID) == "YOUR_WIFI_SSID" || strlen(WIFI_SSID) == 0) {
    Serial.println("{\"type\":\"status\",\"event\":\"wifi_skipped\",\"reason\":\"set_wifi_credentials\"}");
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("{\"type\":\"status\",\"event\":\"wifi_connecting\",\"reason\":\"");
  Serial.print(WIFI_SSID);
  Serial.println("\"}");

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("{\"type\":\"status\",\"event\":\"wifi_connected\",\"reason\":\"");
    Serial.print(WiFi.localIP().toString());
    Serial.println("\"}");
    setupWebServer();
  } else {
    Serial.println("{\"type\":\"status\",\"event\":\"wifi_failed\",\"reason\":\"timeout\"}");
  }
  lastWifiAttempt = millis();
}

void maintainWiFi() {
  if (String(WIFI_SSID) == "YOUR_WIFI_SSID" || strlen(WIFI_SSID) == 0) return;
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastWifiAttempt < WIFI_RECONNECT_MS) return;
  lastWifiAttempt = now;
  Serial.println("{\"type\":\"status\",\"event\":\"wifi_reconnecting\",\"reason\":\"auto\"}");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void setup() {
  Serial.begin(115200);
  pinMode(ENTRY_TRIG, OUTPUT);
  pinMode(ENTRY_ECHO, INPUT);
  pinMode(EXIT_TRIG, OUTPUT);
  pinMode(EXIT_ECHO, INPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  for (int i = 0; i < TOTAL_SLOTS; i++) slotOccupied[i] = false;

  Wire.begin(I2C_SDA, I2C_SCL);
  lcd.init();
  lcd.backlight();

  gateServo.setPeriodHertz(50);
  gateServo.attach(SERVO_PIN, 500, 2400);
  gateServo.write(0);

  lcd.setCursor(0, 0);
  lcd.print("Smart Parking");
  lcd.setCursor(0, 1);
  lcd.print("Initializing...");
  delay(800);

  setupWiFi();
  updateLcd();
  sendEvent("boot", "system");
}

void loop() {
  unsigned long now = millis();
  readSerial();
  if (WiFi.status() == WL_CONNECTED) server.handleClient();
  maintainWiFi();

  if (buzzerOffAt > 0 && now >= buzzerOffAt) {
    digitalWrite(BUZZER_PIN, LOW);
    buzzerOffAt = 0;
  }

  if (now - lastSensorRead >= SENSOR_INTERVAL_MS) {
    lastSensorRead = now;
    int entryCm = readDistanceCm(ENTRY_TRIG, ENTRY_ECHO);
    int exitCm = readDistanceCm(EXIT_TRIG, EXIT_ECHO);

    bool entryChanged = stableDetect(entrySensor, entryCm);
    bool exitChanged = stableDetect(exitSensor, exitCm);

    if (autoMode) {
      if (entryChanged && entrySensor.detected) handleEntryVehicle();
      if (exitChanged && exitSensor.detected) handleExitVehicle();
    }

    if (gateOpen && autoMode && now - gateOpenedAt >= GATE_OPEN_MS) {
      if (!entrySensor.detected && !exitSensor.detected) {
        setGate(false, "timeout");
      }
    }

    int available = countAvailable();
    if (available != lastAvailable) {
      lastAvailable = available;
      updateLcd();
      sendStatus("availability_changed", "slots");
    }
  }

  if (now - lastStatusSend >= STATUS_INTERVAL_MS) {
    lastStatusSend = now;
    sendStatus();
  }
}
