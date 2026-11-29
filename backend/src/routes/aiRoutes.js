const express = require('express');

function createAiRoutes({ storage, aiService, realtime, requireAdminAuth }) {
  const router = express.Router();

  router.get('/ai/status', requireAdminAuth, (req, res) => {
    res.json({ ok: true, ready: true });
  });

  /**
   * Process natural-language speech-to-text transcript securely on the backend.
   * Destructive actions (DELETE_NOTICE) ALWAYS return requiresConfirmation: true
   * and do NOT execute until confirmed via /api/ai/confirm.
   */
  router.post('/ai/command', requireAdminAuth, async (req, res, next) => {
    try {
      const { transcript } = req.body || {};
      if (!transcript || !String(transcript).trim()) {
        return res.status(400).json({ ok: false, error: 'Voice command transcript is required.' });
      }

      const [notices, activeDisplay, deviceStatus] = await Promise.all([
        storage.listNotices(),
        storage.getActiveDisplay(),
        storage.getDeviceStatus(),
      ]);

      const parsed = await aiService.interpretCommand(transcript, {
        notices,
        activeDisplay,
      });

      let executedAction = null;
      let pendingAction = null;

      switch (parsed.intent) {
        case 'SHOW_TODAY_NOTICE':
        case 'SHOW_EXAM_TIMETABLE':
        case 'SHOW_ANNOUNCEMENTS':
        case 'PLAY_VIDEO':
        case 'PLAY_AUDIO':
        case 'CHANGE_NOTICE': {
          const targetId = parsed.targetNoticeId;
          const targetNotice = targetId ? notices.find((n) => n.id === targetId) : null;
          if (targetNotice) {
            await storage.displayNotice(targetNotice.id, 'ai-voice');
            const cmd = await storage.enqueueEsp32Command('SHOW_NOTICE', {
              noticeId: targetNotice.id,
              title: targetNotice.title,
              description: targetNotice.description,
              category: targetNotice.category,
              priority: targetNotice.priority,
              mediaType: targetNotice.mediaType || 'text',
              hasPoster: Boolean(targetNotice.posterUrl),
              hasVideo: Boolean(targetNotice.videoUrl),
              hasAudio: Boolean(targetNotice.audioUrl),
              posterUrl: targetNotice.posterUrl || null,
              videoUrl: targetNotice.videoUrl || null,
              audioUrl: targetNotice.audioUrl || null,
              mediaMuted: Boolean(targetNotice.mediaMuted),
            });
            realtime.broadcastToEsp32('COMMAND', cmd);
            await realtime.broadcastFullState();
            executedAction = { type: parsed.intent, notice: targetNotice };
          }
          break;
        }

        case 'CREATE_NOTICE': {
          if (parsed.newTitle || parsed.newDescription) {
            const created = await storage.createNotice(
              {
                title: parsed.newTitle || 'Voice Notice',
                description: parsed.newDescription || parsed.newTitle,
                category: parsed.category || 'general',
                priority: parsed.priority || 'normal',
              },
              { publishNow: true, updatedBy: 'ai-voice' }
            );
            const cmd = await storage.enqueueEsp32Command('SHOW_NOTICE', {
              noticeId: created.id,
              title: created.title,
              description: created.description,
              category: created.category,
              priority: created.priority,
            });
            realtime.broadcastToEsp32('COMMAND', cmd);
            await realtime.broadcastFullState();
            executedAction = { type: 'CREATE_NOTICE', notice: created };
          }
          break;
        }

        case 'CLEAR_DISPLAY': {
          const cleared = await storage.clearDisplay('ai-voice');
          const cmd = await storage.enqueueEsp32Command('CLEAR_DISPLAY', {
            reason: 'Cleared via AI Voice Assistant',
          });
          realtime.broadcastToEsp32('COMMAND', cmd);
          await realtime.broadcastFullState();
          executedAction = { type: 'CLEAR_DISPLAY', activeDisplay: cleared };
          break;
        }

        case 'DELETE_NOTICE': {
          const target = parsed.targetNoticeId
            ? notices.find((n) => n.id === parsed.targetNoticeId)
            : null;
          if (target) {
            pendingAction = {
              type: 'DELETE_NOTICE',
              noticeId: target.id,
              noticeTitle: target.title,
            };
          }
          break;
        }

        case 'CHECK_STATUS': {
          executedAction = {
            type: 'CHECK_STATUS',
            deviceStatus,
          };
          parsed.assistantReply = `ESP32 is currently ${
            deviceStatus.esp32.online ? 'ONLINE' : 'OFFLINE'
          }, and ${deviceStatus.tvScreensConnected} TV display screen(s) are connected.`;
          break;
        }

        default:
          break;
      }

      await storage.addVoiceLog({
        transcript: String(transcript).trim(),
        intent: parsed.intent,
        requiresConfirmation: Boolean(pendingAction),
        assistantReply: parsed.assistantReply,
      });

      res.json({
        ok: true,
        transcript: String(transcript).trim(),
        intent: parsed.intent,
        targetNoticeId: parsed.targetNoticeId || null,
        assistantReply: parsed.assistantReply,
        requiresConfirmation: Boolean(pendingAction),
        pendingAction,
        executedAction,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Execute a confirmed destructive voice command (e.g., Delete Notice).
   */
  router.post('/ai/confirm', requireAdminAuth, async (req, res, next) => {
    try {
      const { type, noticeId, confirmed } = req.body || {};
      if (!confirmed) {
        return res.json({
          ok: true,
          cancelled: true,
          assistantReply: 'Deletion cancelled. No notices were removed.',
        });
      }

      if (type === 'DELETE_NOTICE' && noticeId) {
        const result = await storage.deleteNotice(noticeId);
        if (!result.deleted) {
          return res.status(404).json({ ok: false, error: 'Notice was already deleted or not found.' });
        }
        if (result.wasActive) {
          const cmd = await storage.enqueueEsp32Command('CLEAR_DISPLAY', {
            reason: 'Active notice deleted via confirmed voice command',
          });
          realtime.broadcastToEsp32('COMMAND', cmd);
        }
        await realtime.broadcastFullState();
        return res.json({
          ok: true,
          deleted: true,
          deletedNotice: result.deletedNotice,
          assistantReply: `Deleted notice "${result.deletedNotice.title}".`,
        });
      }

      res.status(400).json({ ok: false, error: 'Invalid confirmation action.' });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createAiRoutes };
