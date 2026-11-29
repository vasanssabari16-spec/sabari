# Smart Digital Notice Board with AI Support Using ESP32 and HDMI Multimedia Board

A complete, real-time college engineering project enabling mobile-controlled notice publishing, **AI voice command processing**, **Firebase cloud synchronization**, **ESP32 Wi-Fi hardware integration**, and a full-screen **32-inch HDMI TV Display Dashboard**.

---

## System Architecture

```mermaid
flowchart LR
  Phone["Smartphone / Admin Browser"] -->|"HTTPS / WebSocket"| Server["Node.js + Express Backend"]
  Phone -->|"Web Speech API (Mic)"| Server
  Server -->|"Secure AI API Key (.env)"| AI["Gemini / OpenAI / NLP Engine"]
  Server <-->|"Real-time Sync"| DB["Firebase Firestore + RTDB (or Local JSON)"]
  Server <-->|"WebSocket Push"| TV["HDMI Multimedia Board Browser (/tv on 32-inch TV)"]
  Server <-->|"X-Device-Token REST / Wi-Fi"| ESP["ESP32 Controller"]
```

---

## Features Implemented

1. **Responsive Admin Dashboard (`/`)**
   - Customizable college name, subtitle, and logo (blue-and-white technology theme).
   - Live date/time clock, total notices counter, active TV preview, and real-time ESP32 connection status.
   - Full notice & multimedia management: **Send Text**, **Play Image** (PNG/JPG/WEBP/GIF), **Play Video** (MP4/WEBM/MOV up to 50 MB), **Play Audio** (MP3/WAV/OGG/M4A up to 25 MB), **Edit**, **Delete** (with confirmation), **Clear Display**, search & filter **Notice History**, and one-tap **Show on TV**.
2. **AI Voice Assistant**
   - Uses browser **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`) + text fallback.
   - Secure backend AI command parser (`backend/src/services/aiService.js`) keeping API keys safely in `.env` with built-in offline NLP support.
   - Handles `"Show today's college notice."`, `"Display examination timetable."`, `"Play campus video."`, `"Play audio announcement."`, `"Change the notice."`, `"Clear the display."`, `"Show college announcements."`, and asks **confirmation before deleting notices**.
3. **32-inch HDMI TV Display Dashboard (`/tv`)**
   - Full-screen 16:9 layout designed for an HDMI multimedia board browser.
   - Displays college name & logo, active text notice, poster image, looping `<video>`, `<audio>` speaker bar, live date & time, important announcements sidebar, and bottom scrolling ticker.
   - Updates instantaneously without refreshing via WebSockets (plus Firebase sync when enabled).
4. **ESP32 Hardware & Software Handoff Ready**
   - Token-authenticated ESP32 endpoints (`/api/esp32/heartbeat`, `/api/esp32/commands`, `/api/esp32/ack`).
   - Ready-to-flash Arduino IDE firmware in `esp32/SmartNoticeBoard_ESP32/SmartNoticeBoard_ESP32.ino`.
   - Built-in software protocol simulator (`npm run sim:esp32`) to verify ESP32 behavior before physical hardware arrives.
   - **No temperature, MQ-2, or PIR sensors** are included.

---

## Quick Start (Software Only — Works Immediately)

### Prerequisites
- [Node.js](https://nodejs.org/) v18+ (tested on v24.16.0)

### Installation & Run
```bash
git clone https://github.com/vasanssabari16-spec/sabari.git
cd sabari
npm install
cp .env.example .env   # On Windows PowerShell: Copy-Item .env.example .env
npm start
```

Open in your browsers:
- **Admin Login & Dashboard (PC / Smartphone):** `http://localhost:3000/login` → `http://localhost:3000/` (configure `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `SESSION_SECRET` in `.env`)
- **32-inch TV Display (HDMI Board Browser):** `http://localhost:3000/tv` (or `http://<YOUR_PC_LAN_IP>:3000/tv`)

### Optional: Run Tests & ESP32 Simulator
```bash
npm test          # Runs backend, AI voice, confirmation, and ESP32 protocol integration tests
npm run sim:esp32 # Simulates a physical ESP32 connecting over Wi-Fi
```

---

## Project Structure

```text
sabari/
├── .env.example
├── package.json
├── backend/
│   ├── server.js
│   ├── data/seed.js
│   └── src/
│       ├── config/env.js
│       ├── routes/
│       │   ├── aiRoutes.js
│       │   ├── esp32Routes.js
│       │   ├── noticeRoutes.js
│       │   └── settingsRoutes.js
│       └── services/
│           ├── aiService.js
│           ├── realtimeService.js
│           └── storageService.js
├── public/
│   ├── index.html          # Mobile-responsive Admin Dashboard
│   ├── login.html          # Administrator Sign-In Page
│   ├── tv.html             # 32-inch HDMI TV Full-Screen Display
│   ├── assets/
│   │   ├── college-logo.svg
│   │   └── sample-expo-poster.jpg
│   ├── css/{admin.css,login.css,tv.css}
│   └── js/{admin.js,login.js,tv.js}
├── esp32/
│   └── SmartNoticeBoard_ESP32/
│       ├── SmartNoticeBoard_ESP32.ino
│       └── config.example.h
├── scripts/
│   └── simulate-esp32.js
├── tests/
│   └── api.test.js
└── docs/
    ├── FIREBASE_SETUP.md
    ├── ESP32_INTEGRATION.md
    └── DEPLOYMENT_AND_TESTING.md
```

---

## How to Finish This Project by Integrating Hardware

The entire software platform is complete. Follow these 4 steps to connect your **ESP32**, **HDMI Multimedia Board**, and **32-inch TV** on the same Wi-Fi network (or to your deployed HTTPS server):

### Step 1: Start & Expose the Software Backend
1. Copy `.env.example` to `.env` and configure `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `ESP32_DEVICE_TOKEN`, and (optionally) Firebase & AI keys.
2. Run `npm install` and `npm start`. Note the LAN URL printed in the terminal (e.g., `http://192.168.1.50:3000`).
3. *(Windows Wi-Fi Firewall)* Allow inbound TCP port `3000` once in PowerShell (Run as Administrator) so the ESP32, phone, and HDMI board can reach the server:
   ```powershell
   New-NetFirewallRule -DisplayName "SmartNoticeBoard-3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
   ```

### Step 2: Connect the HDMI Multimedia Board & 32-inch TV (Plus Optional ESP32 UART)
1. Plug an HDMI cable from the **HDMI Multimedia Board** (Raspberry Pi / Mini PC / Android TV Box) into the **32-inch TV** and switch the TV input to HDMI.
2. *(Optional UART bridge per hardware diagram)* Wire **ESP32 TX2 (`GPIO17`) -> Multimedia Board RX**, **ESP32 RX2 (`GPIO16`) -> Multimedia Board TX**, and **Common GND**, powered by a shared regulated **5V** supply. The firmware automatically forwards JSON command packets (`cmd`, `mediaType`, `videoUrl`, `audioUrl`, `posterUrl`) at `115200 baud`.
3. Connect the HDMI board to the same Wi-Fi network as the server and open `/tv` in fullscreen kiosk mode (with autoplay enabled for unattended video/audio playback):
   - **Raspberry Pi / Linux:**
     ```bash
     chromium-browser --kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-infobars http://192.168.1.50:3000/tv
     ```
   - **Windows Mini PC:**
     ```powershell
     start msedge --kiosk http://192.168.1.50:3000/tv --edge-kiosk-type=fullscreen --autoplay-policy=no-user-gesture-required
     ```
   - **Android TV Box:** Open Chrome to `http://192.168.1.50:3000/tv`, tap **Fullscreen**, and tap **Sound: Auto / Tap to Enable Sound** once so audio/video sound plays over HDMI.

### Step 3: Flash the ESP32 Board (Arduino IDE)
1. Install **ESP32 by Espressif Systems** (Boards Manager) and **ArduinoJson** (Library Manager) in Arduino IDE. *(No temperature, MQ-2, or PIR sensors are used.)*
2. Open `esp32/SmartNoticeBoard_ESP32/SmartNoticeBoard_ESP32.ino`.
3. Copy `esp32/SmartNoticeBoard_ESP32/config.example.h` → `esp32/SmartNoticeBoard_ESP32/config.h` and set:
   ```cpp
   #define WIFI_SSID          "Your_WiFi_Name"
   #define WIFI_PASSWORD      "Your_WiFi_Password"
   #define SERVER_BASE_URL    "http://192.168.1.50:3000"
   #define ESP32_DEVICE_TOKEN "same-token-as-in-your-env-file"
   ```
4. Select **ESP32 Dev Module** + COM port and click **Upload**.
5. *(Optional)* Connect a buzzer to **GPIO 4** (`ALERT_BUZZER_PIN`); the onboard LED (**GPIO 2**, `STATUS_LED_PIN`) blinks automatically when notices arrive.

### Step 4: Final End-to-End Hardware Verification
1. Power the ESP32 via USB and open Serial Monitor (`115200 baud`) — confirm `[WiFi] Connected!` and `[SYNC] Active Display State`.
2. Open `http://<SERVER_IP>:3000/login` on your smartphone browser and sign in.
3. In **Display Controller**, verify the controller status shows **Online** and click **Ping Controller** to confirm `acknowledged`.
4. Publish a notice or poster (or trigger an AI Voice command) on your phone — verify the **32-inch TV updates instantly** and the **ESP32 blinks/acknowledges** the command.

---

## Detailed Guides
- [Firebase Database Configuration](./docs/FIREBASE_SETUP.md)
- [ESP32 Hardware Integration Guide (for your hardware partner)](./docs/ESP32_INTEGRATION.md)
- [Testing, Smartphone Control & 32-inch HDMI TV Setup](./docs/DEPLOYMENT_AND_TESTING.md)
