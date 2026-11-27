/**
 * Input validation & sanitization helpers to prevent XSS or malformed payloads.
 */

function sanitizeImageUrl(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;

  if (
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/uploads/') ||
    /^https?:\/\/[^\s"'<>]+$/i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }

  return null;
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

module.exports = { sanitizeImageUrl, clampNumber };
