const crypto = require('crypto');

const COOKIE_NAME = 'snb_session';

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function safeEqualString(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyScryptHash(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

/**
 * Stateless HMAC-SHA256 Admin Authentication with HttpOnly session cookies
 * and Email+Password (or optional PIN) credential verification.
 */
function createAdminAuth(config) {
  function isAuthEnabled() {
    return Boolean(
      config.adminPasswordHash || config.adminPassword || config.adminPin
    );
  }

  function signSession(email) {
    const now = Date.now();
    const payload = {
      sub: email || config.adminEmail,
      iat: now,
      exp: now + (config.sessionTtlMs || 12 * 60 * 60 * 1000),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto
      .createHmac('sha256', config.sessionSecret)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  function verifySessionToken(token) {
    if (!isAuthEnabled()) return { valid: true, sub: config.adminEmail };
    if (!token || typeof token !== 'string') return { valid: false };
    const dot = token.indexOf('.');
    if (dot === -1) return { valid: false };

    const encoded = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', config.sessionSecret)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return { valid: false };
    }

    try {
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!payload.exp || Date.now() > payload.exp) {
        return { valid: false };
      }
      return { valid: true, sub: payload.sub };
    } catch {
      return { valid: false };
    }
  }

  function verifyCredentials({ email, password, pin }) {
    if (!isAuthEnabled()) {
      return { ok: true, email: config.adminEmail };
    }

    // Support password-based login when ADMIN_PASSWORD or ADMIN_PASSWORD_HASH is set
    if (config.adminPasswordHash || config.adminPassword) {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      const expectedEmail = String(config.adminEmail || '').trim().toLowerCase();
      if (!normalizedEmail || !safeEqualString(normalizedEmail, expectedEmail)) {
        return { ok: false };
      }

      if (config.adminPasswordHash) {
        return verifyScryptHash(password, config.adminPasswordHash)
          ? { ok: true, email: config.adminEmail }
          : { ok: false };
      }

      return safeEqualString(String(password || ''), config.adminPassword)
        ? { ok: true, email: config.adminEmail }
        : { ok: false };
    }

    // Legacy PIN fallback if only ADMIN_PIN is configured
    if (config.adminPin && safeEqualString(String(pin || ''), config.adminPin)) {
      return { ok: true, email: config.adminEmail };
    }

    return { ok: false };
  }

  function extractTokenFromReq(req) {
    const headerToken = req.headers['x-admin-token'];
    if (headerToken) return String(headerToken);
    const cookies = parseCookies(req.headers?.cookie);
    return cookies[COOKIE_NAME] || null;
  }

  function isRequestAuthenticated(req) {
    if (!isAuthEnabled()) return true;
    const token = extractTokenFromReq(req);
    return verifySessionToken(token).valid;
  }

  function setSessionCookie(req, res, token) {
    const isHttps =
      req.secure ||
      String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
    const maxAgeSec = Math.floor((config.sessionTtlMs || 12 * 60 * 60 * 1000) / 1000);
    const parts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isHttps) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function clearSessionCookie(res) {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
  }

  function requireAdminAuth(req, res, next) {
    if (isRequestAuthenticated(req)) {
      return next();
    }
    return res.status(401).json({
      ok: false,
      error: 'Authentication required. Please sign in to continue.',
    });
  }

  return {
    COOKIE_NAME,
    parseCookies,
    isAuthEnabled,
    signSession,
    verifySessionToken,
    verifyCredentials,
    extractTokenFromReq,
    isRequestAuthenticated,
    setSessionCookie,
    clearSessionCookie,
    requireAdminAuth,
  };
}

module.exports = { createAdminAuth };
