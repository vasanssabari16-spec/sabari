const express = require('express');

function createSettingsRoutes({
  config,
  storage,
  realtime,
  adminAuth,
  authRateLimiter,
}) {
  const router = express.Router();

  // Public read-only endpoint for the 32-inch HDMI TV Display (no admin/hardware secrets)
  router.get('/tv/state', async (req, res, next) => {
    try {
      const snapshot = await storage.getSnapshot();
      res.json({
        ok: true,
        settings: snapshot.settings,
        activeDisplay: snapshot.activeDisplay,
        notices: snapshot.notices,
      });
    } catch (err) {
      next(err);
    }
  });

  // Protected Admin Dashboard bundle
  router.get('/bootstrap', adminAuth.requireAdminAuth, async (req, res, next) => {
    try {
      const snapshot = await storage.getSnapshot();
      const cleanedVoiceLogs = (snapshot.voiceLogs || []).map((v) => ({
        id: v.id,
        transcript: v.transcript,
        intent: v.intent,
        requiresConfirmation: Boolean(v.requiresConfirmation),
        assistantReply: v.assistantReply,
        createdAt: v.createdAt,
      }));

      res.json({
        ok: true,
        settings: snapshot.settings,
        notices: snapshot.notices,
        activeDisplay: snapshot.activeDisplay,
        deviceStatus: snapshot.deviceStatus,
        recentCommands: snapshot.esp32Commands || [],
        voiceLogs: cleanedVoiceLogs,
        cloudSyncActive: true,
        aiReady: true,
        authRequired: adminAuth.isAuthEnabled(),
        authenticated: true,
        adminEmail: config.adminEmail,
      });
    } catch (err) {
      next(err);
    }
  });

  // Update college branding, logo, or scrolling ticker settings
  router.put('/settings', adminAuth.requireAdminAuth, async (req, res, next) => {
    try {
      const settings = await storage.updateSettings(req.body || {});
      await realtime.broadcastFullState();
      res.json({ ok: true, settings });
    } catch (err) {
      next(err);
    }
  });

  // Check current admin authentication status
  router.get('/auth/session', (req, res) => {
    const authRequired = adminAuth.isAuthEnabled();
    const authenticated = adminAuth.isRequestAuthenticated(req);
    res.json({
      ok: true,
      authRequired,
      authenticated,
      email: authenticated ? config.adminEmail : null,
    });
  });

  function handleLogin(req, res) {
    const { email, password, pin } = req.body || {};
    const result = adminAuth.verifyCredentials({ email, password, pin });
    if (!result.ok) {
      return res.status(401).json({
        ok: false,
        authenticated: false,
        error: 'Invalid email or password.',
      });
    }

    const token = adminAuth.signSession(result.email);
    adminAuth.setSessionCookie(req, res, token);
    return res.json({
      ok: true,
      authenticated: true,
      token,
      email: result.email,
    });
  }

  router.post('/auth/login', authRateLimiter, handleLogin);
  router.post('/auth/verify-pin', authRateLimiter, handleLogin);

  router.post('/auth/logout', (req, res) => {
    adminAuth.clearSessionCookie(res);
    res.json({ ok: true, authenticated: false });
  });

  return router;
}

module.exports = { createSettingsRoutes };
