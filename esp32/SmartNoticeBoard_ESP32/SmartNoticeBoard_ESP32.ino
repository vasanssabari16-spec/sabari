/*
 * Smart Digital Notice Board with AI Support
 * ESP32 Wi-Fi Controller Firmware (Arduino IDE)
 *
 * Responsibilities:
 * 1. Connects to Wi-Fi with automatic reconnect.
 * 2. Sends secure periodic heartbeats (X-Device-Token) with RSSI, IP, uptime, freeHeap.
 * 3. Receives & processes commands (SHOW_NOTICE, UPDATE_NOTICE, CLEAR_DISPLAY, PING).
 * 4. Sends command acknowledgements back to the Node.js backend.
 * 5. Mirrors active notice title/status over Serial (115200 baud) AND forwards
 *    structured JSON frames (including mediaType, videoUrl, audioUrl, posterUrl)
 *    over UART2 (TX2 GPIO17 -> Multimedia RX, RX2 GPIO16 <- Multimedia TX), while
 *    the HDMI multimedia board also runs /tv directly.
 *
 * Note: Intentionally excludes temperature, MQ-2, and PIR sensors.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

#if __has_include("config.h")
  #include "config.h"
#else
  #include "config.example.h"
#endif

#if USE_FIREBASE_RTDB
  #include <Firebase_ESP_Client.h>
  FirebaseData fbdo;
  FirebaseAuth fbAuth;
  FirebaseConfig fbConfig;
#endif

unsigned long lastHeartbeatMs = 0;
String lastDisplayedNoticeId = "";
bool displayClearedState = false;

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.printf("\n[WiFi] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    delay(500);
    Serial.print(".");
    digitalWrite(STATUS_LED_PIN, !digitalRead(STATUS_LED_PIN));
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    digitalWrite(STATUS_LED_PIN, HIGH);
    Serial.printf("\n[WiFi] Connected! IP: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    digitalWrite(STATUS_LED_PIN, LOW);
    Serial.println("\n[WiFi] Connection failed. Retrying next cycle.");
  }
}

void beepAlert(int count) {
  if (ALERT_BUZZER_PIN < 0) return;
  for (int i = 0; i < count; i++) {
    digitalWrite(ALERT_BUZZER_PIN, HIGH);
    delay(90);
    digitalWrite(ALERT_BUZZER_PIN, LOW);
    if (i < count - 1) delay(80);
  }
}

void sendCommandAck(const String& commandId, const String& ackMessage) {
  if (WiFi.status() != WL_CONNECTED || commandId.length() == 0) return;

  HTTPClient http;
  String url = String(SERVER_BASE_URL) + "/api/esp32/ack";
  http.setConnectTimeout(3000);
  http.setTimeout(4000);
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", ESP32_DEVICE_TOKEN);

  StaticJsonDocument<256> doc;
  doc["commandId"] = commandId;
  doc["message"] = ackMessage;

  String body;
  serializeJson(doc, body);
  int code = http.POST(body);
  Serial.printf("[ACK] %s -> HTTP %d\n", commandId.c_str(), code);
  http.end();
}

void forwardToMultimediaBoard(const String& command, JsonObject payload) {
  StaticJsonDocument<512> uartDoc;
  uartDoc["cmd"] = command;
  if (!payload.isNull()) {
    uartDoc["noticeId"] = payload["noticeId"] | "";
    uartDoc["title"] = payload["title"] | "";
    uartDoc["category"] = payload["category"] | "general";
    uartDoc["mediaType"] = payload["mediaType"] | "text";
    uartDoc["posterUrl"] = payload["posterUrl"] | "";
    uartDoc["videoUrl"] = payload["videoUrl"] | "";
    uartDoc["audioUrl"] = payload["audioUrl"] | "";
    uartDoc["mediaMuted"] = payload["mediaMuted"] | false;
  }
  serializeJson(uartDoc, Serial2);
  Serial2.println();
}

void processCommand(JsonObject cmd) {
  String id = cmd["id"] | "";
  String command = cmd["command"] | "";
  JsonObject payload = cmd["payload"].as<JsonObject>();

  Serial.printf("[CMD] Received %s (ID: %s)\n", command.c_str(), id.c_str());

  if (command == "SHOW_NOTICE" || command == "UPDATE_NOTICE") {
    String title = payload["title"] | "Untitled Notice";
    String category = payload["category"] | "general";
    String mediaType = payload["mediaType"] | "text";
    displayClearedState = false;
    lastDisplayedNoticeId = payload["noticeId"] | "";

    Serial.println("========================================");
    Serial.printf(" ACTIVE NOTICE [%s | %s]\n", category.c_str(), mediaType.c_str());
    Serial.printf(" Title: %s\n", title.c_str());
    Serial.println("========================================");

    forwardToMultimediaBoard(command, payload);

    // Signal new notice with LED blink & short double beep
    digitalWrite(STATUS_LED_PIN, LOW);
    delay(80);
    digitalWrite(STATUS_LED_PIN, HIGH);
    beepAlert(2);

    sendCommandAck(id, "Displayed " + mediaType + " notice: " + title);
  } else if (command == "CLEAR_DISPLAY") {
    displayClearedState = true;
    Serial.println("[DISPLAY] Cleared by Admin / AI Voice Assistant.");
    forwardToMultimediaBoard("CLEAR_DISPLAY", payload);
    beepAlert(1);
    sendCommandAck(id, "Display cleared on ESP32");
  } else if (command == "PING") {
    Serial.println("[PING] Health check received from Admin Dashboard.");
    digitalWrite(STATUS_LED_PIN, LOW);
    delay(120);
    digitalWrite(STATUS_LED_PIN, HIGH);
    sendCommandAck(id, "PONG from " + String(DEVICE_ID));
  } else {
    sendCommandAck(id, "Unknown command ignored: " + command);
  }
}

void sendHeartbeatAndPoll() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  String url = String(SERVER_BASE_URL) + "/api/esp32/heartbeat";
  http.setConnectTimeout(3000);
  http.setTimeout(4000);
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", ESP32_DEVICE_TOKEN);

  StaticJsonDocument<256> outDoc;
  outDoc["deviceId"] = DEVICE_ID;
  outDoc["ip"] = WiFi.localIP().toString();
  outDoc["rssi"] = WiFi.RSSI();
  outDoc["firmwareVersion"] = FIRMWARE_VERSION;
  outDoc["uptimeSec"] = millis() / 1000;
  outDoc["freeHeap"] = ESP.getFreeHeap();

  String requestBody;
  serializeJson(outDoc, requestBody);

  int httpCode = http.POST(requestBody);
  if (httpCode == 200) {
    String response = http.getString();
    DynamicJsonDocument inDoc(8192);
    DeserializationError err = deserializeJson(inDoc, response);
    if (!err) {
      JsonArray pending = inDoc["pendingCommands"].as<JsonArray>();
      for (JsonObject cmd : pending) {
        processCommand(cmd);
      }

      // Keep local mirror synced with activeDisplay even if no pending command
      JsonObject activeDisplay = inDoc["activeDisplay"].as<JsonObject>();
      bool cleared = activeDisplay["isCleared"] | false;
      String activeId = activeDisplay["activeNoticeId"] | "";
      if (cleared != displayClearedState || activeId != lastDisplayedNoticeId) {
        displayClearedState = cleared;
        lastDisplayedNoticeId = activeId;
        String activeTitle = activeDisplay["title"] | "";
        Serial.printf("[SYNC] Active Display State -> cleared=%s | title=%s\n",
                      cleared ? "true" : "false", activeTitle.c_str());
      }
    } else {
      Serial.printf("[JSON] Parse error: %s\n", err.c_str());
    }
  } else if (httpCode == 401) {
    Serial.println("[AUTH ERROR] HTTP 401: ESP32_DEVICE_TOKEN mismatch!");
  } else {
    Serial.printf("[HTTP] Heartbeat failed, code=%d\n", httpCode);
  }

  http.end();
}

void setup() {
  Serial.begin(115200);
  Serial2.begin(MM_UART_BAUD, SERIAL_8N1, MM_UART_RX_PIN, MM_UART_TX_PIN);
  delay(300);

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);

  if (ALERT_BUZZER_PIN >= 0) {
    pinMode(ALERT_BUZZER_PIN, OUTPUT);
    digitalWrite(ALERT_BUZZER_PIN, LOW);
  }

  Serial.println("\n=== Smart Digital Notice Board — ESP32 Controller ===");
  connectWiFi();

#if USE_FIREBASE_RTDB
  fbConfig.api_key = FIREBASE_API_KEY;
  fbConfig.database_url = FIREBASE_DATABASE_URL;
  if (Firebase.signUp(&fbConfig, &fbAuth, "", "")) {
    Firebase.begin(&fbConfig, &fbAuth);
    Firebase.reconnectWiFi(true);
    Serial.println("[Firebase] RTDB connected.");
  }
#endif
}

void loop() {
  connectWiFi();

  unsigned long now = millis();
  if (now - lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatMs = now;
    sendHeartbeatAndPoll();
  }
}
