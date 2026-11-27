# Testing, Smartphone Control & 32-inch HDMI TV Setup

---

## 1. Automated Verification Tests
Run the full integration test suite (covering Notice CRUD, AI voice command intents, delete confirmation safety, display clearing, and ESP32 token-secured protocol):
```bash
npm test
```

---

## 2. Running on a Smartphone Browser (Admin Control)

1. Connect your **computer/server** and **smartphone** to the same Wi-Fi network (or mobile hotspot).
2. Start the server:
   ```bash
   npm start
   ```
   The terminal prints your LAN IP, for example:
   - `Phone Admin    : http://192.168.1.50:3000/`
   - `32" TV Display : http://192.168.1.50:3000/tv`
3. Open `http://<YOUR_LAN_IP>:3000/` in **Chrome** (Android) or **Safari** (iPhone).
   - *Tip for Voice Mic on Phone:* Browsers require **HTTPS** (or `localhost`) for `SpeechRecognition` microphone permissions on non-localhost IPs.
   - For demoing Web Speech API directly on your phone over Wi-Fi:
     - Either deploy the backend to an HTTPS host (Render / Railway / Cloud Run), **or**
     - Use a free HTTPS tunnel during college viva (e.g. Cloudflare Quick Tunnel `cloudflared tunnel --url http://localhost:3000`), **or**
     - Enable `chrome://flags/#unsafely-treat-insecure-origin-as-secure` on Android Chrome with `http://<YOUR_LAN_IP>:3000`.

---

## 3. Running on the 32-inch HDMI TV via HDMI Multimedia Board

1. Connect the **HDMI Multimedia Board** (Raspberry Pi / Orange Pi / Mini PC / Android TV Stick) to the **32-inch TV** via an HDMI cable.
2. Connect the HDMI board to the same Wi-Fi / LAN network.
3. Open the board's browser (Chromium / Chrome) directly to `/tv` in fullscreen kiosk mode:

   **Linux / Raspberry Pi OS (Chromium Kiosk):**
   ```bash
   chromium-browser --kiosk --noerrdialogs --disable-infobars http://192.168.1.50:3000/tv
   ```

   **Windows Mini-PC (Chrome / Edge Kiosk):**
   ```powershell
   start msedge --kiosk http://192.168.1.50:3000/tv --edge-kiosk-type=fullscreen
   ```

4. On `/tv`:
   - The mouse cursor automatically hides after 4.5 seconds of inactivity.
   - Any notice sent, edited, switched by AI Voice, or cleared from your smartphone updates the 32-inch TV immediately without page reloads.

---

## 4. Manual End-to-End Test Checklist

1. Open `/` (Admin) and `/tv` (TV Display) side by side.
2. Create a new notice in **Notices** → click **Send Notice** → verify `/tv` updates immediately.
3. Click **Edit** on a notice → modify text → save → verify `/tv` updates immediately.
4. Go to **AI Voice** → tap the mic (or tap the example command chips):
   - `"Show today's college notice."` → TV displays today's notice.
   - `"Display examination timetable."` → TV switches to exam schedule.
   - `"Change the notice."` → TV cycles to the next notice.
   - `"Show college announcements."` → TV switches to announcement.
   - `"Clear the display."` → TV switches to Standby / Display Cleared.
   - `"Delete the active notice."` → Confirmation dialog appears before deleting.
5. Run `npm run sim:esp32` (or power on the flashed ESP32) → verify Admin Dashboard header turns **ESP32: Online** and **Ping ESP32** receives an acknowledgement.
