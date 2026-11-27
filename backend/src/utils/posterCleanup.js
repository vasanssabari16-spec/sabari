const fs = require('fs');
const path = require('path');

const UPLOADS_DIR = path.resolve(__dirname, '../../../public/uploads');

/**
 * Safely delete an unused local uploaded poster file from public/uploads/
 * if no remaining notices reference it.
 */
function cleanupUnusedLocalPoster(posterUrl, remainingNotices = []) {
  if (!posterUrl || typeof posterUrl !== 'string') return false;
  if (!posterUrl.startsWith('/uploads/poster-')) return false;

  const stillReferenced = remainingNotices.some(
    (n) => n && n.posterUrl === posterUrl
  );
  if (stillReferenced) return false;

  const filename = path.basename(posterUrl);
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

module.exports = { cleanupUnusedLocalPoster };
