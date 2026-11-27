const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB max poster size

function createUploadRoutes({ requireAdminAuth }) {
  const router = express.Router();
  const uploadsDir = path.resolve(__dirname, '../../../public/uploads');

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
    const ext = MIME_EXT[mime];
    if (!ext) {
      return res.status(400).json({
        ok: false,
        error: 'Only PNG, JPG, WEBP, and GIF posters are allowed.',
      });
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return res.status(400).json({
        ok: false,
        error: 'Poster image must be smaller than 5 MB.',
      });
    }

    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const safeFilename = `poster-${crypto.randomUUID().slice(0, 12)}.${ext}`;
    const destPath = path.join(uploadsDir, safeFilename);
    fs.writeFileSync(destPath, buffer);

    res.status(201).json({
      ok: true,
      url: `/uploads/${safeFilename}`,
      sizeBytes: buffer.length,
    });
  });

  return router;
}

module.exports = { createUploadRoutes };
