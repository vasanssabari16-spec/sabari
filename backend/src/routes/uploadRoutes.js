const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MEDIA_TYPES = {
  'image/png': { kind: 'image', ext: 'png', maxBytes: 5 * 1024 * 1024, prefix: 'poster' },
  'image/jpeg': { kind: 'image', ext: 'jpg', maxBytes: 5 * 1024 * 1024, prefix: 'poster' },
  'image/jpg': { kind: 'image', ext: 'jpg', maxBytes: 5 * 1024 * 1024, prefix: 'poster' },
  'image/webp': { kind: 'image', ext: 'webp', maxBytes: 5 * 1024 * 1024, prefix: 'poster' },
  'image/gif': { kind: 'image', ext: 'gif', maxBytes: 5 * 1024 * 1024, prefix: 'poster' },
  'video/mp4': { kind: 'video', ext: 'mp4', maxBytes: 50 * 1024 * 1024, prefix: 'media-vid' },
  'video/webm': { kind: 'video', ext: 'webm', maxBytes: 50 * 1024 * 1024, prefix: 'media-vid' },
  'video/ogg': { kind: 'video', ext: 'ogv', maxBytes: 50 * 1024 * 1024, prefix: 'media-vid' },
  'video/quicktime': { kind: 'video', ext: 'mov', maxBytes: 50 * 1024 * 1024, prefix: 'media-vid' },
  'audio/mpeg': { kind: 'audio', ext: 'mp3', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/mp3': { kind: 'audio', ext: 'mp3', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/wav': { kind: 'audio', ext: 'wav', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/x-wav': { kind: 'audio', ext: 'wav', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/ogg': { kind: 'audio', ext: 'ogg', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/mp4': { kind: 'audio', ext: 'm4a', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/x-m4a': { kind: 'audio', ext: 'm4a', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/aac': { kind: 'audio', ext: 'aac', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
  'audio/webm': { kind: 'audio', ext: 'weba', maxBytes: 25 * 1024 * 1024, prefix: 'media-aud' },
};

function saveUploadedBuffer(uploadsDir, mime, buffer) {
  const spec = MEDIA_TYPES[mime];
  if (!spec) {
    return { errorStatus: 400, error: `Unsupported media format (${mime}).` };
  }
  if (!buffer || buffer.length === 0 || buffer.length > spec.maxBytes) {
    const maxMb = Math.round(spec.maxBytes / (1024 * 1024));
    return { errorStatus: 400, error: `Uploaded ${spec.kind} must be smaller than ${maxMb} MB.` };
  }

  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const safeFilename = `${spec.prefix}-${crypto.randomUUID().slice(0, 12)}.${spec.ext}`;
  const destPath = path.join(uploadsDir, safeFilename);
  fs.writeFileSync(destPath, buffer);

  return {
    ok: true,
    kind: spec.kind,
    mimeType: mime,
    url: `/uploads/${safeFilename}`,
    sizeBytes: buffer.length,
  };
}

function createUploadRoutes({ requireAdminAuth }) {
  const router = express.Router();
  const uploadsDir = path.resolve(__dirname, '../../../public/uploads');

  // Legacy & poster base64 upload endpoint (kept 100% compatible)
  router.post('/uploads/poster', requireAdminAuth, (req, res) => {
    const { dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string') {
      return res.status(400).json({ ok: false, error: 'Image dataUrl is required.' });
    }

    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported image format. Please upload a PNG, JPG, WEBP, or GIF image.',
      });
    }

    const mime = match[1].toLowerCase();
    const result = saveUploadedBuffer(uploadsDir, mime, Buffer.from(match[2], 'base64'));
    if (!result.ok) {
      return res.status(result.errorStatus).json({ ok: false, error: result.error });
    }

    res.status(201).json(result);
  });

  // Unified binary or base64 upload for images, videos (MP4/WEBM/MOV), and audio (MP3/WAV/OGG/M4A)
  router.post(
    '/uploads/media',
    requireAdminAuth,
    express.raw({
      type: ['image/*', 'video/*', 'audio/*', 'application/octet-stream'],
      limit: '50mb',
    }),
    (req, res) => {
      if (Buffer.isBuffer(req.body)) {
        const rawMime = String(req.headers['x-media-type'] || req.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const result = saveUploadedBuffer(uploadsDir, rawMime, req.body);
        if (!result.ok) {
          return res.status(result.errorStatus).json({ ok: false, error: result.error });
        }
        return res.status(201).json(result);
      }

      const { dataUrl } = req.body || {};
      if (!dataUrl || typeof dataUrl !== 'string') {
        return res.status(400).json({ ok: false, error: 'Media file binary or dataUrl is required.' });
      }

      const match = dataUrl.match(/^data:((?:image|video|audio)\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        return res.status(400).json({
          ok: false,
          error: 'Unsupported media format. Allowed: PNG/JPG/WEBP/GIF, MP4/WEBM/MOV, MP3/WAV/OGG/M4A.',
        });
      }

      const mime = match[1].toLowerCase();
      const result = saveUploadedBuffer(uploadsDir, mime, Buffer.from(match[2], 'base64'));
      if (!result.ok) {
        return res.status(result.errorStatus).json({ ok: false, error: result.error });
      }

      return res.status(201).json(result);
    }
  );

  return router;
}

module.exports = { createUploadRoutes };
