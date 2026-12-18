const express = require('express');
const crypto = require('crypto');

function safeEqualToken(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function createEsp32Routes({ config, storage, realtime, requireAdminAuth }) {
  const router = express.Router();

  /**
   * Token middleware securing ESP32-to-server communication.
   */
  function requireDeviceToken(req, res, next) {
    const token = req.headers['x-device-token'] || req.query.token;
    if (!token || !safeEqualToken(token, config.esp32DeviceToken)) {
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized ESP32 request: invalid or missing X-Device-Token.',
      });
    }
    next();
  }

  // ESP32 sends periodic Wi-Fi heartbeat and receives active notice + pending commands
  router.post('/esp32/heartbeat', requireDeviceToken, async (req, res, next) => {
    try {
      const {
        deviceId = 'ESP32-BOARD-01',
        ip = req.ip,
        rssi = null,
        firmwareVersion = '1.0.0',
        uptimeSec = 0,
        freeHeap = null,
      } = req.body || {};

      const deviceStatus = await storage.updateEsp32Status({
        deviceId: String(deviceId),
        online: true,
        wifiConnected: true,
        ip: String(ip),
        rssi: rssi !== null ? Number(rssi) : null,
        firmwareVersion: String(firmwareVersion),
        uptimeSec: Number(uptimeSec || 0),
        freeHeap: freeHeap !== null ? Number(freeHeap) : null,
        lastSeen: new Date().toISOString(),
      });

      const [pendingCommands, activeDisplay] = await Promise.all([
        storage.getPendingEsp32Commands(),
        storage.getActiveDisplay(),
      ]);

      realtime.broadcast('DEVICE_STATUS', deviceStatus);

      res.json({
        ok: true,
        deviceStatus: deviceStatus.esp32,
        activeDisplay,
        pendingCommands,
      });
    } catch (err) {
      next(err);
    }
  });

  // ESP32 polls pending commands
  router.get('/esp32/commands', requireDeviceToken, async (req, res, next) => {
    try {
      const [pendingCommands, activeDisplay] = await Promise.all([
        storage.getPendingEsp32Commands(),
        storage.getActiveDisplay(),
      ]);
      res.json({ ok: true, pendingCommands, activeDisplay });
    } catch (err) {
      next(err);
    }
  });

  // ESP32 confirms command processing
  router.post('/esp32/ack', requireDeviceToken, async (req, res, next) => {
    try {
      const { commandId, message = 'Executed on ESP32' } = req.body || {};
      if (!commandId) {
        return res.status(400).json({ ok: false, error: 'commandId is required.' });
      }

      const acknowledged = await storage.acknowledgeEsp32Command(commandId, String(message));
      if (!acknowledged) {
        return res.status(404).json({ ok: false, error: 'Command not found.' });
      }

      const deviceStatus = await storage.getDeviceStatus();
      realtime.broadcast('DEVICE_STATUS', deviceStatus);
      await realtime.broadcastFullState();

      res.json({ ok: true, command: acknowledged });
    } catch (err) {
      next(err);
    }
  });

  // Admin dashboard inspects ESP32 connection status and recent command queue
  router.get('/esp32/status', requireAdminAuth, async (req, res, next) => {
    try {
      const [deviceStatus, recentCommands] = await Promise.all([
        storage.getDeviceStatus(),
        storage.listRecentCommands(),
      ]);
      res.json({ ok: true, deviceStatus, recentCommands });
    } catch (err) {
      next(err);
    }
  });

  // Admin sends a PING / Sync test command to ESP32
  router.post('/esp32/ping', requireAdminAuth, async (req, res, next) => {
    try {
      const activeDisplay = await storage.getActiveDisplay();
      const cmd = await storage.enqueueEsp32Command('PING', {
        title: activeDisplay.title,
        isCleared: activeDisplay.isCleared,
      });
      realtime.broadcastToEsp32('COMMAND', cmd);
      await realtime.broadcastFullState();
      res.json({ ok: true, command: cmd });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createEsp32Routes };
