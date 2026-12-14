const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const cors = require('cors');

const { loadConfig } = require('./src/config/env');
const { StorageService } = require('./src/services/storageService');
const { AIService } = require('./src/services/aiService');
const { RealtimeService } = require('./src/services/realtimeService');
const { createAdminAuth } = require('./src/middleware/auth');
const { createRateLimiter } = require('./src/middleware/rateLimit');
const { securityHeaders } = require('./src/middleware/security');
const { createNoticeRoutes } = require('./src/routes/noticeRoutes');
const { createAiRoutes } = require('./src/routes/aiRoutes');
const { createEsp32Routes } = require('./src/routes/esp32Routes');
const { createSettingsRoutes } = require('./src/routes/settingsRoutes');
const { createUploadRoutes } = require('./src/routes/uploadRoutes');

/**
 * Create and configure the Express + HTTP + WebSocket application.
 * Accepts optional config overrides for automated testing.
 */
async function createApp(overrides = {}) {
  const baseConfig = loadConfig();
  const config = {
    ...baseConfig,
    ...overrides,
    ai: { ...baseConfig.ai, ...(overrides.ai || {}) },
    firebase: { ...baseConfig.firebase, ...(overrides.firebase || {}) },
  };

  const storage = new StorageService(config);
  await storage.init();

  const aiService = new AIService(config);
  const adminAuth = createAdminAuth(config);
  const realtime = new RealtimeService(storage, config, adminAuth);

  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(overrides.authRateLimitMax || 15),
    message: 'Too many login attempts. Please wait a few minutes and try again.',
  });

  const apiWriteLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: Number(overrides.apiRateLimitMax || 120),
    message: 'Rate limit exceeded. Please slow down.',
  });

  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(
    cors({
      origin: config.allowedOrigins.length
        ? config.allowedOrigins
        : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '8mb' }));

  const publicDir = path.resolve(__dirname, '../public');

  // Protect Admin Dashboard entry before static file serving
  app.get(['/', '/index.html', '/admin'], (req, res) => {
    if (adminAuth.isAuthEnabled() && !adminAuth.isRequestAuthenticated(req)) {
      return res.redirect('/login');
    }
    return res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.get(['/login', '/login.html'], (req, res) => {
    if (adminAuth.isAuthEnabled() && adminAuth.isRequestAuthenticated(req)) {
      return res.redirect('/');
    }
    return res.sendFile(path.join(publicDir, 'login.html'));
  });

  app.get(['/tv', '/display'], (req, res) => {
    res.sendFile(path.join(publicDir, 'tv.html'));
  });

  app.use(express.static(publicDir, { index: false }));

  // Minimal public health check (no internal vendor/engine secrets)
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'smart-digital-notice-board',
      cloudSync: true,
      timestamp: new Date().toISOString(),
    });
  });

  // API routes
  app.use(
    '/api',
    createSettingsRoutes({
      config,
      storage,
      realtime,
      adminAuth,
      authRateLimiter,
    })
  );
  app.use(
    '/api',
    createNoticeRoutes({
      storage,
      realtime,
      requireAdminAuth: adminAuth.requireAdminAuth,
    })
  );
  app.use(
    '/api',
    apiWriteLimiter,
    createAiRoutes({
      storage,
      aiService,
      realtime,
      requireAdminAuth: adminAuth.requireAdminAuth,
    })
  );
  app.use(
    '/api',
    createEsp32Routes({
      config,
      storage,
      realtime,
      requireAdminAuth: adminAuth.requireAdminAuth,
    })
  );
  app.use(
    '/api',
    apiWriteLimiter,
    createUploadRoutes({ requireAdminAuth: adminAuth.requireAdminAuth })
  );

  // Clean 404 for unknown API endpoints
  app.use('/api', (req, res) => {
    res
      .status(404)
      .json({ ok: false, error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  // Central error handler (including malformed JSON bodies)
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ ok: false, error: 'Malformed JSON request body.' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({
        ok: false,
        error: 'Uploaded payload is too large (max 8 MB JSON or 50 MB media upload).',
      });
    }
    console.error('[Server Error]', err);
    res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
  });

  const server = http.createServer(app);
  realtime.attach(server);

  return { app, server, config, storage, aiService, realtime, adminAuth };
}

function getLocalLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        let score = 0;
        const lower = name.toLowerCase();
        if (/wi-?fi|wlan|wireless/.test(lower)) score += 100;
        else if (/ethernet/.test(lower) && !/virtual|vbox|vmware|hyper-v|vethernet/.test(lower)) score += 50;
        if (/virtual|vbox|vmware|vethernet|cloudflare|warp|tailscale|docker|wsl/.test(lower)) score -= 100;
        if (net.address.startsWith('192.168.56.')) score -= 100;
        if (net.address.startsWith('169.254.')) score -= 100;
        candidates.push({ name, address: net.address, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || 'localhost';
}

if (require.main === module) {
  createApp()
    .then(({ server, config, storage, adminAuth }) => {
      server.listen(config.port, config.host, () => {
        const lanIp = getLocalLanIp();
        console.log('===============================================================');
        console.log(' Smart Digital Notice Board Platform');
        console.log('===============================================================');
        console.log(` Storage        : ${storage.getStorageInfo().mode}`);
        console.log(` Admin Login    : ${adminAuth.isAuthEnabled() ? 'Enabled' : 'Open (set ADMIN_PASSWORD in .env)'}`);
        console.log(` Admin Portal   : http://localhost:${config.port}/`);
        console.log(` Mobile Portal  : http://${lanIp}:${config.port}/`);
        console.log(` 32" TV Display : http://${lanIp}:${config.port}/tv`);
        console.log('===============================================================');
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = { createApp };
