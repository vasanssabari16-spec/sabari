#ifndef CONFIG_H
#define CONFIG_H

// ============================================================================
// Copy this file as "config.h" in the same folder before uploading in Arduino IDE
// ============================================================================

// 1. Wi-Fi Credentials
#define WIFI_SSID       "YOUR_WIFI_SSID"
#define WIFI_PASSWORD   "YOUR_WIFI_PASSWORD"

// 2. Node.js Backend Server URL (use your PC/Server LAN IP or deployed HTTPS URL)
// Example LAN URL: "http://192.168.1.50:3000"
#define SERVER_BASE_URL "http://192.168.1.50:3000"

// 3. Security Token (MUST match ESP32_DEVICE_TOKEN in the backend .env file)
#define ESP32_DEVICE_TOKEN "esp32-smart-board-secret-token-change-me"

// 4. Device Identity & Timing
#define DEVICE_ID            "ESP32-BOARD-01"
#define FIRMWARE_VERSION     "1.0.0"
#define HEARTBEAT_INTERVAL_MS 8000

// 5. Optional GPIO Indicators & Multimedia Board UART2 (No temperature, MQ-2, or PIR sensors)
#define STATUS_LED_PIN  2    // Onboard ESP32 blue LED (Active HIGH)
#define ALERT_BUZZER_PIN 4   // Optional passive/active buzzer on new notice (-1 to disable)
#define MM_UART_RX_PIN  16   // ESP32 RX2 <- Multimedia Board TX
#define MM_UART_TX_PIN  17   // ESP32 TX2 -> Multimedia Board RX
#define MM_UART_BAUD    115200

// 6. Optional Direct Firebase Realtime Database Sync (0 = Node.js REST API, 1 = Direct RTDB)
#define USE_FIREBASE_RTDB 0
#define FIREBASE_API_KEY      "YOUR_FIREBASE_WEB_API_KEY"
#define FIREBASE_DATABASE_URL "https://your-project-id-default-rtdb.firebaseio.com"

#endif
