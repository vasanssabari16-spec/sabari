const express = require('express');

function buildEsp32NoticePayload(notice) {
  return {
    noticeId: notice.id,
    title: notice.title,
    description: notice.description,
    category: notice.category,
    priority: notice.priority,
    mediaType: notice.mediaType || 'text',
    hasPoster: Boolean(notice.posterUrl),
    hasVideo: Boolean(notice.videoUrl),
    hasAudio: Boolean(notice.audioUrl),
    posterUrl: notice.posterUrl || null,
    videoUrl: notice.videoUrl || null,
    audioUrl: notice.audioUrl || null,
    mediaMuted: Boolean(notice.mediaMuted),
  };
}

function createNoticeRoutes({ storage, realtime, requireAdminAuth }) {
  const router = express.Router();

  // List all notices + active display state
  router.get('/notices', async (req, res, next) => {
    try {
      const [notices, activeDisplay] = await Promise.all([
        storage.listNotices(),
        storage.getActiveDisplay(),
      ]);
      res.json({ ok: true, notices, activeDisplay, total: notices.length });
    } catch (err) {
      next(err);
    }
  });

  // Create and optionally publish a new notice immediately
  router.post('/notices', requireAdminAuth, async (req, res, next) => {
    try {
      const {
        title,
        description = '',
        category,
        priority,
        noticeDate,
        mediaType,
        posterUrl = null,
        videoUrl = null,
        audioUrl = null,
        mediaMuted = false,
        publishNow = true,
        isAnnouncement,
        isPinned,
      } = req.body || {};

      if (!title || !String(title).trim()) {
        return res.status(400).json({ ok: false, error: 'Notice title is required.' });
      }
      const hasMediaOrDesc =
        (description && String(description).trim()) ||
        (posterUrl && String(posterUrl).trim()) ||
        (videoUrl && String(videoUrl).trim()) ||
        (audioUrl && String(audioUrl).trim());
      if (!hasMediaOrDesc) {
        return res.status(400).json({
          ok: false,
          error: 'Provide a notice description, poster image, video, or audio file.',
        });
      }

      const notice = await storage.createNotice(
        {
          title,
          description,
          category,
          priority,
          noticeDate,
          mediaType,
          posterUrl,
          videoUrl,
          audioUrl,
          mediaMuted,
          isAnnouncement,
          isPinned,
        },
        { publishNow: Boolean(publishNow), updatedBy: 'admin' }
      );

      if (publishNow) {
        const cmd = await storage.enqueueEsp32Command('SHOW_NOTICE', buildEsp32NoticePayload(notice));
        realtime.broadcastToEsp32('COMMAND', cmd);
      }

      await realtime.broadcastFullState();
      res.status(201).json({ ok: true, notice });
    } catch (err) {
      next(err);
    }
  });

  // Edit an existing notice
  router.put('/notices/:id', requireAdminAuth, async (req, res, next) => {
    try {
      const { id } = req.params;
      const {
        title,
        description,
        category,
        priority,
        noticeDate,
        mediaType,
        posterUrl,
        videoUrl,
        audioUrl,
        mediaMuted,
        isAnnouncement,
        isPinned,
      } = req.body || {};

      if (title !== undefined && !String(title).trim()) {
        return res.status(400).json({ ok: false, error: 'Notice title cannot be empty.' });
      }

      const updated = await storage.updateNotice(
        id,
        {
          title,
          description,
          category,
          priority,
          noticeDate,
          mediaType,
          posterUrl,
          videoUrl,
          audioUrl,
          mediaMuted,
          isAnnouncement,
          isPinned,
        },
        'admin'
      );

      if (!updated) {
        return res.status(404).json({ ok: false, error: 'Notice not found.' });
      }

      const activeDisplay = await storage.getActiveDisplay();
      if (activeDisplay.activeNoticeId === id && !activeDisplay.isCleared) {
        const cmd = await storage.enqueueEsp32Command('UPDATE_NOTICE', buildEsp32NoticePayload(updated));
        realtime.broadcastToEsp32('COMMAND', cmd);
      }

      await realtime.broadcastFullState();
      res.json({ ok: true, notice: updated });
    } catch (err) {
      next(err);
    }
  });

  // Publish an existing notice from history onto the TV display
  router.post('/notices/:id/display', requireAdminAuth, async (req, res, next) => {
    try {
      const notice = await storage.displayNotice(req.params.id, 'admin');
      if (!notice) {
        return res.status(404).json({ ok: false, error: 'Notice not found.' });
      }

      const cmd = await storage.enqueueEsp32Command('SHOW_NOTICE', buildEsp32NoticePayload(notice));
      realtime.broadcastToEsp32('COMMAND', cmd);
      await realtime.broadcastFullState();

      res.json({ ok: true, notice });
    } catch (err) {
      next(err);
    }
  });

  // Clear the active TV display
  router.post('/display/clear', requireAdminAuth, async (req, res, next) => {
    try {
      const activeDisplay = await storage.clearDisplay('admin');
      const cmd = await storage.enqueueEsp32Command('CLEAR_DISPLAY', {
        reason: 'Admin cleared display',
      });
      realtime.broadcastToEsp32('COMMAND', cmd);
      await realtime.broadcastFullState();

      res.json({ ok: true, activeDisplay });
    } catch (err) {
      next(err);
    }
  });

  // Delete a notice by ID
  router.delete('/notices/:id', requireAdminAuth, async (req, res, next) => {
    try {
      const result = await storage.deleteNotice(req.params.id);
      if (!result.deleted) {
        return res.status(404).json({ ok: false, error: 'Notice not found.' });
      }

      if (result.wasActive) {
        const cmd = await storage.enqueueEsp32Command('CLEAR_DISPLAY', {
          reason: 'Active notice deleted',
        });
        realtime.broadcastToEsp32('COMMAND', cmd);
      }

      await realtime.broadcastFullState();
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createNoticeRoutes };
