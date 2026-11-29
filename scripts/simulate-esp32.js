/**
 * Software-side ESP32 Wi-Fi Simulator (`npm run sim:esp32`)
 * Exercises the exact same HTTP + X-Device-Token protocol used by the physical ESP32
 * so you can verify hardware integration behavior before flashing the board.
 */
const { loadConfig } = require('../backend/src/config/env');

const config = loadConfig();
const SERVER_URL = process.env.SIM_SERVER_URL || `http://localhost:${config.port}`;
const DEVICE_TOKEN = process.env.ESP32_DEVICE_TOKEN || config.esp32DeviceToken;
const DEVICE_ID = process.env.SIM_DEVICE_ID || 'ESP32-BOARD-01';
const startMs = Date.now();

async function sendHeartbeat() {
  try {
    const res = await fetch(`${SERVER_URL}/api/esp32/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Token': DEVICE_TOKEN,
      },
      body: JSON.stringify({
        deviceId: DEVICE_ID,
        ip: '192.168.1.120',
        rssi: -49,
        firmwareVersion: '1.0.0-sim',
        uptimeSec: Math.floor((Date.now() - startMs) / 1000),
        freeHeap: 215040,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      console.error(`[ESP32-SIM] Heartbeat rejected (${res.status}):`, data.error);
      return;
    }

    console.log(
      `[ESP32-SIM] Heartbeat OK | Active Display [${data.activeDisplay?.mediaType || 'text'}]: "${data.activeDisplay?.title}" | Pending commands: ${
        data.pendingCommands?.length || 0
      }`
    );

    for (const cmd of data.pendingCommands || []) {
      console.log(`[ESP32-SIM] Processing command ${cmd.command} (${cmd.id})`);
      const ackRes = await fetch(`${SERVER_URL}/api/esp32/ack`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Token': DEVICE_TOKEN,
        },
        body: JSON.stringify({
          commandId: cmd.id,
          message: `Simulated ESP32 executed ${cmd.command}`,
        }),
      });
      const ackData = await ackRes.json();
      console.log(`[ESP32-SIM] ACK sent (${ackRes.status}):`, ackData.command?.status);
    }
  } catch (err) {
    console.error('[ESP32-SIM] Connection error:', err.message);
  }
}

const runOnce = process.argv.includes('--once');
console.log(`Starting ESP32 Protocol Simulator against ${SERVER_URL} ...`);
sendHeartbeat().then(() => {
  if (!runOnce) {
    setInterval(sendHeartbeat, 6000);
  }
});
