# ESP32 Hardware Integration Guide

This guide is for the hardware integration partner connecting the **ESP32** and **HDMI Multimedia Board + 32-inch TV** to this software backend.

> **Important Note:** This project intentionally **does not use** temperature (DHT11/DHT22), MQ-2 gas, or PIR motion sensors.

---

## 1. Software ↔ Hardware Contract

The Node.js backend exposes three token-protected endpoints for the ESP32:

| Method | Endpoint | Auth Header | Purpose |
|---|---|---|---|
| `POST` | `/api/esp32/heartbeat` | `X-Device-Token` | ESP32 reports `deviceId`, `ip`, `rssi`, `uptimeSec`, `freeHeap`; receives `activeDisplay` + `pendingCommands`. |
| `GET` | `/api/esp32/commands` | `X-Device-Token` | Poll pending commands (`SHOW_NOTICE`, `UPDATE_NOTICE`, `CLEAR_DISPLAY`, `PING`). |
| `POST` | `/api/esp32/ack` | `X-Device-Token` | Confirm command execution (`{ commandId, message }`). |

Alternatively, the ESP32 can connect via WebSocket at `ws://<SERVER_IP>:3000/ws?role=esp32&token=<ESP32_DEVICE_TOKEN>`.

---

## 2. Arduino IDE Setup

1. Install **Arduino IDE 2.x** and add ESP32 Board Support (`esp32` by Espressif Systems via Boards Manager).
2. Install required libraries via **Library Manager**:
   - **ArduinoJson** (by Benoit Blanchon, v6 or v7)
   - *(Optional, only if `USE_FIREBASE_RTDB` is set to `1`)* **Firebase ESP Client** (by Mobizt)
3. Open `esp32/SmartNoticeBoard_ESP32/SmartNoticeBoard_ESP32.ino`.
4. Copy `esp32/SmartNoticeBoard_ESP32/config.example.h` → `esp32/SmartNoticeBoard_ESP32/config.h`.
5. Edit `config.h`:
   ```cpp
   #define WIFI_SSID          "YourCollegeOrHotspotWiFi"
   #define WIFI_PASSWORD      "YourWiFiPassword"
   #define SERVER_BASE_URL    "http://192.168.1.50:3000" // Backend LAN IP or deployed HTTPS URL
   #define ESP32_DEVICE_TOKEN "esp32-smart-board-secret-token-change-me" // Must match .env
   ```
6. Select your board (e.g., **ESP32 Dev Module**), select the COM port, and click **Upload**.

---

## 3. Verifying the ESP32 Connection

1. Open **Serial Monitor** at `115200 baud`.
2. You should see:
   - `[WiFi] Connected! IP: ... | RSSI: -52 dBm`
   - `[SYNC] Active Display State -> cleared=false | title=...`
3. In the Admin Dashboard **ESP32** tab:
   - The top pill switches to **ESP32: Online**.
   - Click **Ping ESP32** to verify bidirectional command delivery and acknowledgement (`acknowledged`).

---

## 4. Testing Without Hardware First
Run the included ESP32 simulator from the project root while the server is running:
```bash
npm run sim:esp32
```
This exercises the exact same `/api/esp32/heartbeat` and `/api/esp32/ack` flow over HTTP so you can confirm the software integration is 100% ready before flashing the ESP32.
