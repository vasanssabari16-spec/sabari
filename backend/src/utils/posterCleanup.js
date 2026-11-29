const fs = require('fs');
const path = require('path');

const UPLOADS_DIR = path.resolve(__dirname, '../../../public/uploads');

/**
 * Safely delete an unused local uploaded media file from public/uploads/
 * if no remaining notices reference it.
 */
function cleanupUnusedLocalPoster(mediaUrl, remainingNotices = []) {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  if (!mediaUrl.startsWith('/uploads/poster-') && !mediaUrl.startsWith('/uploads/media-')) {
    return false;
  }

  const stillReferenced = remainingNotices.some(
    (n) =>
      n &&
      (n.posterUrl === mediaUrl || n.videoUrl === mediaUrl || n.audioUrl === mediaUrl)
  );
  if (stillReferenced) return false;

  const filename = path.basename(mediaUrl);
  const fullPath = path.resolve(UPLOADS_DIR, filename);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
    return false;
  }

  try {
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }
  } catch {
    // non-fatal cleanup error
  }
  return false;
}

function cleanupUnusedLocalMedia(notice, remainingNotices = []) {
  if (!notice) return false;
  let cleaned = false;
  for (const field of ['posterUrl', 'videoUrl', 'audioUrl']) {
    if (notice[field] && cleanupUnusedLocalPoster(notice[field], remainingNotices)) {
      cleaned = true;
    }
  }
  return cleaned;
}

module.exports = { cleanupUnusedLocalPoster, cleanupUnusedLocalMedia };
