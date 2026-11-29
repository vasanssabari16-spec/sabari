/**
 * Input validation & sanitization helpers to prevent XSS or malformed payloads.
 */

function sanitizeImageUrl(value) {
  return sanitizeMediaUrl(value, 'image');
}

function sanitizeMediaUrl(value, kind = 'any') {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;

  if (
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/uploads/') ||
    /^https?:\/\/[^\s"'<>]+$/i.test(trimmed)
  ) {
    return trimmed;
  }

  const dataRegexByKind = {
    image: /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i,
    video: /^data:video\/(mp4|webm|ogg|quicktime);base64,[A-Za-z0-9+/=]+$/i,
    audio: /^data:audio\/(mpeg|mp3|wav|x-wav|ogg|mp4|aac|webm);base64,[A-Za-z0-9+/=]+$/i,
    any: /^data:(?:image\/(png|jpeg|jpg|webp|gif|svg\+xml)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp3|wav|x-wav|ogg|mp4|aac|webm));base64,[A-Za-z0-9+/=]+$/i,
  };

  const regex = dataRegexByKind[kind] || dataRegexByKind.any;
  if (regex.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function normalizeMediaType(mediaType, { posterUrl, videoUrl, audioUrl } = {}) {
  const allowed = new Set(['text', 'image', 'video', 'audio']);
  if (mediaType && allowed.has(mediaType)) {
    return mediaType;
  }
  if (videoUrl) return 'video';
  if (posterUrl) return 'image';
  if (audioUrl) return 'audio';
  return 'text';
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

module.exports = { sanitizeImageUrl, sanitizeMediaUrl, normalizeMediaType, clampNumber };
