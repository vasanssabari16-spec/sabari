const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const processFallbackSecret = crypto.randomBytes(32).toString('hex');

/**
 * Load and normalize environment configuration for the application.
 * Secrets stay strictly on the backend.
 */
function loadConfig() {
  const allowedOriginsRaw = process.env.ALLOWED_ORIGINS || '';
  const allowedOrigins = allowedOriginsRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '0.0.0.0',
    storageMode: (process.env.STORAGE_MODE || 'local').toLowerCase(),
    dataFilePath:
      process.env.LOCAL_DB_PATH ||
      path.resolve(__dirname, '../../data/db.json'),
    adminEmail: process.env.ADMIN_EMAIL || 'admin@sritech.edu',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
    adminPin: process.env.ADMIN_PIN || '',
    sessionSecret: process.env.SESSION_SECRET || processFallbackSecret,
    sessionTtlMs: Number(process.env.SESSION_TTL_MS || 12 * 60 * 60 * 1000),
    allowedOrigins,
    esp32DeviceToken:
      process.env.ESP32_DEVICE_TOKEN ||
      'esp32-smart-board-secret-token-change-me',
    esp32OfflineTimeoutMs: Number(
      process.env.ESP32_OFFLINE_TIMEOUT_MS || 25000
    ),
    ai: {
      provider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
      groqApiKey: process.env.GROQ_API_KEY || '',
      groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    },
    firebase: {
      serviceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
      serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
      databaseURL: process.env.FIREBASE_DATABASE_URL || '',
      webConfig: {
        apiKey: process.env.FIREBASE_WEB_API_KEY || '',
        authDomain: process.env.FIREBASE_WEB_AUTH_DOMAIN || '',
        projectId: process.env.FIREBASE_WEB_PROJECT_ID || '',
        appId: process.env.FIREBASE_WEB_APP_ID || '',
        databaseURL: process.env.FIREBASE_DATABASE_URL || '',
      },
    },
  };
}

module.exports = { loadConfig };
