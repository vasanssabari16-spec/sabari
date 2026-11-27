const { WebSocketServer } = require('ws');

/**
 * Manages real-time WebSocket communication for:
 * - 32-inch TV Display browsers (?role=tv) — public read-only display payload
 * - Authenticated Admin Dashboard clients (?role=admin)
 * - Authenticated ESP32 WebSocket clients (?role=esp32&token=...)
 */
class RealtimeService {
  constructor(storage, config, adminAuth = null) {
    this.storage = storage;
    this.config = config;
    this.adminAuth = adminAuth;
    this.wss = null;
    this.tvClients = new Set();
    this.adminClients = new Set();
    this.esp32Clients = new Set();
    this.watchdogTimer = null;
    this.isClosed = false;
  }

  attach(httpServer) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      const parsed = new URL(req.url, 'http://localhost');
      const role = String(parsed.searchParams.get('role') || 'tv').toLowerCase();
      const token = String(parsed.searchParams.get('token') || '');

      if (role === 'esp32') {
        if (token !== this.config.esp32DeviceToken) {
          ws.close(1008, 'Unauthorized ESP32 device token');
          return;
        }
        this.esp32Clients.add(ws);
      } else if (role === 'admin') {
        if (this.adminAuth && this.adminAuth.isAuthEnabled()) {
          const cookies = this.adminAuth.parseCookies(req.headers?.cookie);
          const sessionToken = token || cookies[this.adminAuth.COOKIE_NAME];
          if (!this.adminAuth.verifySessionToken(sessionToken).valid) {
            ws.close(1008, 'Unauthorized admin session');
            return;
          }
        }
        this.adminClients.add(ws);
      } else {
        this.tvClients.add(ws);
      }

      // Send role-scoped initial snapshot immediately upon connection
      try {
        const snapshot = await this.storage.getSnapshot();
        if (role === 'tv') {
          snapshot.deviceStatus = await this.storage.setTvScreensConnected(this.tvClients.size);
          this._sendSafe(ws, {
            type: 'SNAPSHOT',
            data: {
              settings: snapshot.settings,
              activeDisplay: snapshot.activeDisplay,
              notices: snapshot.notices,
            },
          });
          this.broadcastToAdmins('DEVICE_STATUS', snapshot.deviceStatus);
        } else {
          this._sendSafe(ws, {
            type: 'SNAPSHOT',
            data: {
              settings: snapshot.settings,
              activeDisplay: snapshot.activeDisplay,
              notices: snapshot.notices,
              deviceStatus: snapshot.deviceStatus,
            },
          });
        }
      } catch (err) {
        console.error('[WS] Failed to send initial snapshot:', err.message);
      }

      ws.on('message', async (raw) => {
        await this._handleIncomingMessage(ws, role, raw);
      });

      ws.on('close', async () => {
        this.tvClients.delete(ws);
        this.adminClients.delete(ws);
        this.esp32Clients.delete(ws);
        if (role === 'tv' && !this.isClosed) {
          await this._syncTvCount();
        }
      });
    });

    this.watchdogTimer = setInterval(() => {
      this.checkEsp32Timeout().catch(() => {});
    }, 5000);
    if (this.watchdogTimer.unref) {
      this.watchdogTimer.unref();
    }
  }

  async _handleIncomingMessage(ws, role, raw) {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'PING') {
        this._sendSafe(ws, { type: 'PONG', ts: Date.now() });
        return;
      }

      if (role === 'esp32' && msg.type === 'HEARTBEAT') {
        const deviceStatus = await this.storage.updateEsp32Status({
          deviceId: msg.deviceId || 'ESP32-BOARD-01',
          online: true,
          wifiConnected: true,
          ip: msg.ip || null,
          rssi: msg.rssi !== undefined ? Number(msg.rssi) : null,
          firmwareVersion: msg.firmwareVersion || '1.0.0',
          uptimeSec: Number(msg.uptimeSec || 0),
          freeHeap: msg.freeHeap !== undefined ? Number(msg.freeHeap) : null,
          lastSeen: new Date().toISOString(),
        });
        this.broadcastToAdmins('DEVICE_STATUS', deviceStatus);
      }
    } catch {
      // Ignore malformed JSON frames
    }
  }

  async _syncTvCount() {
    const deviceStatus = await this.storage.setTvScreensConnected(this.tvClients.size);
    this.broadcastToAdmins('DEVICE_STATUS', deviceStatus);
  }

  async checkEsp32Timeout() {
    const status = await this.storage.getDeviceStatus();
    if (!status.esp32.online || !status.esp32.lastSeen) return;

    const elapsed = Date.now() - new Date(status.esp32.lastSeen).getTime();
    if (elapsed > this.config.esp32OfflineTimeoutMs) {
      const updated = await this.storage.updateEsp32Status({
        online: false,
        wifiConnected: false,
      });
      this.broadcastToAdmins('DEVICE_STATUS', updated);
    }
  }

  async broadcastFullState() {
    const snapshot = await this.storage.getSnapshot();
    this.broadcastToTvs('SNAPSHOT', {
      settings: snapshot.settings,
      activeDisplay: snapshot.activeDisplay,
      notices: snapshot.notices,
    });
    this.broadcastToAdmins('SNAPSHOT', {
      settings: snapshot.settings,
      activeDisplay: snapshot.activeDisplay,
      notices: snapshot.notices,
      deviceStatus: snapshot.deviceStatus,
    });
  }

  broadcastToEsp32(type, data) {
    const payload = JSON.stringify({ type, data, ts: Date.now() });
    for (const client of this.esp32Clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  broadcastToTvs(type, data) {
    const payload = JSON.stringify({ type, data, ts: Date.now() });
    for (const client of this.tvClients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  broadcastToAdmins(type, data) {
    const payload = JSON.stringify({ type, data, ts: Date.now() });
    for (const client of this.adminClients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  // Backward-compatible helper used by routes for device status updates
  broadcast(type, data) {
    if (type === 'DEVICE_STATUS') {
      this.broadcastToAdmins(type, data);
      return;
    }
    this.broadcastToTvs(type, data);
    this.broadcastToAdmins(type, data);
  }

  _sendSafe(ws, payload) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  }

  close() {
    this.isClosed = true;
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.terminate();
      }
      this.wss.close();
      this.wss = null;
    }
  }
}

module.exports = { RealtimeService };
