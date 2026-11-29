const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createInitialState } = require('../../data/seed');
const { sanitizeImageUrl, sanitizeMediaUrl, normalizeMediaType, clampNumber } = require('../utils/validators');
const { cleanupUnusedLocalPoster, cleanupUnusedLocalMedia } = require('../utils/posterCleanup');

/**
 * Unified storage service supporting both:
 * 1) Local persistent JSON store (works immediately out of the box)
 * 2) Firebase Firestore + Realtime Database via firebase-admin
 */
class StorageService {
  constructor(config) {
    this.config = config;
    this.mode = 'local';
    this.fallbackReason = null;
    this.state = null;
    this.firestore = null;
    this.rtdb = null;
    this.writeQueue = Promise.resolve();
  }

  /**
   * Initialize storage backend (Firebase when configured, else Local JSON).
   */
  async init() {
    if (this.config.storageMode === 'firebase') {
      const initialized = await this._initFirebase();
      if (initialized) {
        this.mode = 'firebase';
        await this._ensureFirebaseSeeded();
        return;
      }
    }

    this.mode = this.config.storageMode === 'firebase' ? 'local-fallback' : 'local';
    this._loadLocalFile();
  }

  async _initFirebase() {
    try {
      const admin = require('firebase-admin');
      let credentialObj = null;

      if (this.config.firebase.serviceAccountJson) {
        credentialObj = JSON.parse(this.config.firebase.serviceAccountJson);
      } else if (this.config.firebase.serviceAccountPath) {
        const resolved = path.resolve(
          process.cwd(),
          this.config.firebase.serviceAccountPath
        );
        if (fs.existsSync(resolved)) {
          credentialObj = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        }
      }

      if (!credentialObj) {
        this.fallbackReason =
          'Firebase service account credentials not found; running with local JSON storage.';
        console.warn(`[Storage] ${this.fallbackReason}`);
        return false;
      }

      if (!admin.apps.length) {
        const appOptions = {
          credential: admin.credential.cert(credentialObj),
        };
        if (this.config.firebase.databaseURL) {
          appOptions.databaseURL = this.config.firebase.databaseURL;
        }
        admin.initializeApp(appOptions);
      }

      this.firestore = admin.firestore();
      this.rtdb = this.config.firebase.databaseURL ? admin.database() : null;
      console.log('[Storage] Connected to Firebase Firestore' + (this.rtdb ? ' + Realtime Database' : ''));
      return true;
    } catch (error) {
      this.fallbackReason = `Firebase init failed (${error.message}); using local JSON storage.`;
      console.warn(`[Storage] ${this.fallbackReason}`);
      return false;
    }
  }

  _loadLocalFile() {
    const filePath = this.config.dataFilePath;
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        this.state = JSON.parse(raw);
        // Ensure ESP32 starts offline until a live heartbeat arrives after server boot
        if (this.state.deviceStatus && this.state.deviceStatus.esp32) {
          this.state.deviceStatus.esp32.online = false;
          this.state.deviceStatus.tvScreensConnected = 0;
        }
        return;
      } catch (err) {
        console.warn('[Storage] Failed to parse existing db.json, recreating seed:', err.message);
      }
    }

    this.state = createInitialState();
    this._saveLocalFileSync();
  }

  _saveLocalFileSync() {
    const filePath = this.config.dataFilePath;
    fs.writeFileSync(filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async _persistLocal() {
    this.writeQueue = this.writeQueue.then(() => {
      if (fs.existsSync(path.dirname(this.config.dataFilePath))) {
        this._saveLocalFileSync();
      }
    });
    return this.writeQueue;
  }

  async flush() {
    return this.writeQueue;
  }

  async _ensureFirebaseSeeded() {
    const settingsDoc = await this.firestore.collection('settings').doc('college').get();
    const noticesSnap = await this.firestore.collection('notices').limit(1).get();
    const seed = createInitialState();

    if (!settingsDoc.exists) {
      await this.firestore.collection('settings').doc('college').set(seed.settings);
    }

    if (noticesSnap.empty) {
      const batch = this.firestore.batch();
      for (const notice of seed.notices) {
        batch.set(this.firestore.collection('notices').doc(notice.id), notice);
      }
      await batch.commit();
      await this._writeDisplayStateFirebase(seed.activeDisplay);
      await this._writeDeviceStatusFirebase(seed.deviceStatus);
    }
  }

  async _writeDisplayStateFirebase(activeDisplay) {
    await this.firestore.collection('state').doc('activeDisplay').set(activeDisplay);
    if (this.rtdb) {
      await this.rtdb.ref('noticeBoard/activeDisplay').set(activeDisplay);
    }
  }

  async _writeDeviceStatusFirebase(deviceStatus) {
    await this.firestore.collection('state').doc('deviceStatus').set(deviceStatus);
    if (this.rtdb) {
      await this.rtdb.ref('noticeBoard/deviceStatus').set(deviceStatus);
    }
  }

  getStorageInfo() {
    return {
      mode: this.mode,
      fallbackReason: this.fallbackReason,
      firebaseConfigured: this.mode === 'firebase',
      rtdbEnabled: Boolean(this.rtdb),
    };
  }

  async getSnapshot() {
    if (this.mode === 'firebase') {
      const [settingsDoc, noticesSnap, displayDoc, deviceDoc, cmdsSnap, voiceSnap] =
        await Promise.all([
          this.firestore.collection('settings').doc('college').get(),
          this.firestore.collection('notices').orderBy('updatedAt', 'desc').get(),
          this.firestore.collection('state').doc('activeDisplay').get(),
          this.firestore.collection('state').doc('deviceStatus').get(),
          this.firestore.collection('esp32_commands').orderBy('createdAt', 'desc').limit(20).get(),
          this.firestore.collection('voice_logs').orderBy('createdAt', 'desc').limit(20).get(),
        ]);

      const seed = createInitialState();
      return {
        settings: settingsDoc.exists ? settingsDoc.data() : seed.settings,
        notices: noticesSnap.docs.map((d) => d.data()),
        activeDisplay: displayDoc.exists ? displayDoc.data() : seed.activeDisplay,
        deviceStatus: deviceDoc.exists ? deviceDoc.data() : seed.deviceStatus,
        esp32Commands: cmdsSnap.docs.map((d) => d.data()),
        voiceLogs: voiceSnap.docs.map((d) => d.data()),
      };
    }

    return JSON.parse(JSON.stringify(this.state));
  }

  async getSettings() {
    if (this.mode === 'firebase') {
      const doc = await this.firestore.collection('settings').doc('college').get();
      return doc.exists ? doc.data() : createInitialState().settings;
    }
    return { ...this.state.settings };
  }

  async updateSettings(patch) {
    const allowed = ['collegeName', 'collegeSubtitle', 'logoUrl', 'tickerSpeedSec', 'scrollingBanner'];
    const current = await this.getSettings();
    const updated = { ...current };
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        if (key === 'logoUrl') {
          updated.logoUrl = sanitizeImageUrl(patch.logoUrl) || '/assets/college-logo.svg';
        } else if (key === 'tickerSpeedSec') {
          updated.tickerSpeedSec = clampNumber(patch.tickerSpeedSec, 15, 120, 42);
        } else {
          updated[key] = String(patch[key]).trim();
        }
      }
    }

    if (this.mode === 'firebase') {
      await this.firestore.collection('settings').doc('college').set(updated);
      return updated;
    }

    this.state.settings = updated;
    await this._persistLocal();
    return updated;
  }

  async listNotices() {
    if (this.mode === 'firebase') {
      const snap = await this.firestore.collection('notices').orderBy('updatedAt', 'desc').get();
      return snap.docs.map((d) => d.data());
    }
    return [...this.state.notices].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  async getNoticeById(id) {
    if (this.mode === 'firebase') {
      const doc = await this.firestore.collection('notices').doc(id).get();
      return doc.exists ? doc.data() : null;
    }
    return this.state.notices.find((n) => n.id === id) || null;
  }

  async getActiveDisplay() {
    if (this.mode === 'firebase') {
      const doc = await this.firestore.collection('state').doc('activeDisplay').get();
      return doc.exists ? doc.data() : createInitialState().activeDisplay;
    }
    return { ...this.state.activeDisplay };
  }

  async createNotice(input, options = { publishNow: true, updatedBy: 'admin' }) {
    const now = new Date().toISOString();
    const id = `notice-${crypto.randomUUID().slice(0, 8)}`;
    const posterUrl = sanitizeImageUrl(input.posterUrl);
    const videoUrl = sanitizeMediaUrl(input.videoUrl, 'video');
    const audioUrl = sanitizeMediaUrl(input.audioUrl, 'audio');
    const mediaType = normalizeMediaType(input.mediaType, { posterUrl, videoUrl, audioUrl });
    const explicitPinned =
      input.isPinned !== undefined
        ? Boolean(input.isPinned)
        : Boolean(
            input.isAnnouncement ||
              input.category === 'announcement' ||
              input.priority === 'important' ||
              input.priority === 'urgent'
          );

    const notice = {
      id,
      title: String(input.title || '').trim(),
      description: String(input.description || '').trim(),
      category: input.category || 'general',
      priority: input.priority || 'normal',
      noticeDate: input.noticeDate || now.slice(0, 10),
      mediaType,
      posterUrl,
      videoUrl,
      audioUrl,
      mediaMuted: Boolean(input.mediaMuted),
      status: options.publishNow ? 'active' : 'history',
      isAnnouncement: Boolean(
        input.isAnnouncement ||
          explicitPinned ||
          input.category === 'announcement' ||
          input.priority === 'important' ||
          input.priority === 'urgent'
      ),
      isPinned: explicitPinned,
      createdAt: now,
      updatedAt: now,
    };

    if (this.mode === 'firebase') {
      if (options.publishNow) {
        const activeSnap = await this.firestore
          .collection('notices')
          .where('status', '==', 'active')
          .get();
        const batch = this.firestore.batch();
        activeSnap.docs.forEach((doc) => {
          batch.update(doc.ref, { status: 'history' });
        });
        batch.set(this.firestore.collection('notices').doc(id), notice);
        await batch.commit();
        await this._setDisplayFromNotice(notice, options.updatedBy);
      } else {
        await this.firestore.collection('notices').doc(id).set(notice);
      }
      return notice;
    }

    if (options.publishNow) {
      this.state.notices.forEach((n) => {
        if (n.status === 'active') n.status = 'history';
      });
    }
    this.state.notices.unshift(notice);

    if (options.publishNow) {
      this.state.activeDisplay = {
        isCleared: false,
        activeNoticeId: notice.id,
        title: notice.title,
        description: notice.description,
        category: notice.category,
        priority: notice.priority,
        noticeDate: notice.noticeDate,
        mediaType: notice.mediaType,
        posterUrl: notice.posterUrl || null,
        videoUrl: notice.videoUrl || null,
        audioUrl: notice.audioUrl || null,
        mediaMuted: Boolean(notice.mediaMuted),
        updatedAt: now,
        updatedBy: options.updatedBy || 'admin',
      };
    }

    await this._persistLocal();
    return notice;
  }

  async _setDisplayFromNotice(notice, updatedBy = 'admin') {
    const mediaType = normalizeMediaType(notice.mediaType, notice);
    const display = {
      isCleared: false,
      activeNoticeId: notice.id,
      title: notice.title,
      description: notice.description,
      category: notice.category,
      priority: notice.priority,
      noticeDate: notice.noticeDate,
      mediaType,
      posterUrl: notice.posterUrl || null,
      videoUrl: notice.videoUrl || null,
      audioUrl: notice.audioUrl || null,
      mediaMuted: Boolean(notice.mediaMuted),
      updatedAt: new Date().toISOString(),
      updatedBy,
    };

    if (this.mode === 'firebase') {
      await this._writeDisplayStateFirebase(display);
      return display;
    }

    this.state.activeDisplay = display;
    await this._persistLocal();
    return display;
  }

  async updateNotice(id, patch, updatedBy = 'admin') {
    const existing = await this.getNoticeById(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const posterUrl =
      patch.posterUrl !== undefined
        ? sanitizeImageUrl(patch.posterUrl)
        : existing.posterUrl || null;
    const videoUrl =
      patch.videoUrl !== undefined
        ? sanitizeMediaUrl(patch.videoUrl, 'video')
        : existing.videoUrl || null;
    const audioUrl =
      patch.audioUrl !== undefined
        ? sanitizeMediaUrl(patch.audioUrl, 'audio')
        : existing.audioUrl || null;
    const mediaType =
      patch.mediaType !== undefined
        ? normalizeMediaType(patch.mediaType, { posterUrl, videoUrl, audioUrl })
        : normalizeMediaType(existing.mediaType, { posterUrl, videoUrl, audioUrl });

    const updated = {
      ...existing,
      title: patch.title !== undefined ? String(patch.title).trim() : existing.title,
      description:
        patch.description !== undefined
          ? String(patch.description).trim()
          : existing.description,
      category: patch.category !== undefined ? patch.category : existing.category,
      priority: patch.priority !== undefined ? patch.priority : existing.priority,
      noticeDate: patch.noticeDate !== undefined ? patch.noticeDate : existing.noticeDate,
      mediaType,
      posterUrl,
      videoUrl,
      audioUrl,
      mediaMuted:
        patch.mediaMuted !== undefined
          ? Boolean(patch.mediaMuted)
          : Boolean(existing.mediaMuted),
      isAnnouncement:
        patch.isAnnouncement !== undefined
          ? Boolean(patch.isAnnouncement)
          : existing.isAnnouncement,
      isPinned:
        patch.isPinned !== undefined
          ? Boolean(patch.isPinned)
          : existing.isPinned,
      updatedAt: now,
    };

    const staleMedia = {
      posterUrl:
        existing.posterUrl && existing.posterUrl !== updated.posterUrl ? existing.posterUrl : null,
      videoUrl:
        existing.videoUrl && existing.videoUrl !== updated.videoUrl ? existing.videoUrl : null,
      audioUrl:
        existing.audioUrl && existing.audioUrl !== updated.audioUrl ? existing.audioUrl : null,
    };

    if (this.mode === 'firebase') {
      await this.firestore.collection('notices').doc(id).set(updated);
      const display = await this.getActiveDisplay();
      if (display.activeNoticeId === id && !display.isCleared) {
        await this._setDisplayFromNotice(updated, updatedBy);
      }
      if (staleMedia.posterUrl || staleMedia.videoUrl || staleMedia.audioUrl) {
        const allNotices = await this.listNotices();
        cleanupUnusedLocalMedia(staleMedia, allNotices);
      }
      return updated;
    }

    const idx = this.state.notices.findIndex((n) => n.id === id);
    this.state.notices[idx] = updated;
    if (staleMedia.posterUrl || staleMedia.videoUrl || staleMedia.audioUrl) {
      cleanupUnusedLocalMedia(staleMedia, this.state.notices);
    }
    if (this.state.activeDisplay.activeNoticeId === id && !this.state.activeDisplay.isCleared) {
      await this._setDisplayFromNotice(updated, updatedBy);
    } else {
      await this._persistLocal();
    }
    return updated;
  }

  async displayNotice(id, updatedBy = 'admin') {
    const target = await this.getNoticeById(id);
    if (!target) return null;

    const now = new Date().toISOString();
    if (this.mode === 'firebase') {
      const activeSnap = await this.firestore
        .collection('notices')
        .where('status', '==', 'active')
        .get();
      const batch = this.firestore.batch();
      activeSnap.docs.forEach((doc) => {
        if (doc.id !== id) batch.update(doc.ref, { status: 'history' });
      });
      batch.update(this.firestore.collection('notices').doc(id), {
        status: 'active',
        updatedAt: now,
      });
      await batch.commit();
      target.status = 'active';
      target.updatedAt = now;
      await this._setDisplayFromNotice(target, updatedBy);
      return target;
    }

    this.state.notices.forEach((n) => {
      if (n.id === id) {
        n.status = 'active';
        n.updatedAt = now;
      } else if (n.status === 'active') {
        n.status = 'history';
      }
    });

    await this._setDisplayFromNotice(target, updatedBy);
    return target;
  }

  async deleteNotice(id) {
    const existing = await this.getNoticeById(id);
    if (!existing) return { deleted: false, wasActive: false };

    const activeDisplay = await this.getActiveDisplay();
    const wasActive = activeDisplay.activeNoticeId === id && !activeDisplay.isCleared;

    if (this.mode === 'firebase') {
      await this.firestore.collection('notices').doc(id).delete();
      if (existing.posterUrl || existing.videoUrl || existing.audioUrl) {
        const remaining = await this.listNotices();
        cleanupUnusedLocalMedia(existing, remaining);
      }
      if (wasActive) {
        await this.clearDisplay('system');
      }
      return { deleted: true, wasActive, deletedNotice: existing };
    }

    this.state.notices = this.state.notices.filter((n) => n.id !== id);
    if (existing.posterUrl || existing.videoUrl || existing.audioUrl) {
      cleanupUnusedLocalMedia(existing, this.state.notices);
    }
    if (wasActive) {
      await this.clearDisplay('system');
    } else {
      await this._persistLocal();
    }
    return { deleted: true, wasActive, deletedNotice: existing };
  }

  async clearDisplay(updatedBy = 'admin') {
    const now = new Date().toISOString();
    const cleared = {
      isCleared: true,
      activeNoticeId: null,
      title: 'Display Cleared',
      description: 'No active notice is currently displayed on the TV board.',
      category: 'general',
      priority: 'normal',
      noticeDate: now.slice(0, 10),
      mediaType: 'text',
      posterUrl: null,
      videoUrl: null,
      audioUrl: null,
      mediaMuted: false,
      updatedAt: now,
      updatedBy,
    };

    if (this.mode === 'firebase') {
      const activeSnap = await this.firestore
        .collection('notices')
        .where('status', '==', 'active')
        .get();
      const batch = this.firestore.batch();
      activeSnap.docs.forEach((doc) => {
        batch.update(doc.ref, { status: 'cleared' });
      });
      await batch.commit();
      await this._writeDisplayStateFirebase(cleared);
      return cleared;
    }

    this.state.notices.forEach((n) => {
      if (n.status === 'active') n.status = 'cleared';
    });
    this.state.activeDisplay = cleared;
    await this._persistLocal();
    return cleared;
  }

  async getDeviceStatus() {
    if (this.mode === 'firebase') {
      const doc = await this.firestore.collection('state').doc('deviceStatus').get();
      return doc.exists ? doc.data() : createInitialState().deviceStatus;
    }
    return JSON.parse(JSON.stringify(this.state.deviceStatus));
  }

  async updateEsp32Status(patch) {
    const current = await this.getDeviceStatus();
    const updated = {
      ...current,
      esp32: {
        ...current.esp32,
        ...patch,
      },
    };

    if (this.mode === 'firebase') {
      await this._writeDeviceStatusFirebase(updated);
      return updated;
    }

    this.state.deviceStatus = updated;
    await this._persistLocal();
    return updated;
  }

  async setTvScreensConnected(count) {
    const current = await this.getDeviceStatus();
    const updated = {
      ...current,
      tvScreensConnected: count,
    };

    if (this.mode === 'firebase') {
      await this._writeDeviceStatusFirebase(updated);
      return updated;
    }

    this.state.deviceStatus = updated;
    await this._persistLocal();
    return updated;
  }

  async enqueueEsp32Command(command, payload = {}) {
    const cmd = {
      id: `cmd-${crypto.randomUUID().slice(0, 8)}`,
      command,
      payload,
      status: 'pending',
      createdAt: new Date().toISOString(),
      acknowledgedAt: null,
      ackMessage: null,
    };

    if (this.mode === 'firebase') {
      await this.firestore.collection('esp32_commands').doc(cmd.id).set(cmd);
      if (this.rtdb) {
        await this.rtdb.ref('noticeBoard/latestCommand').set(cmd);
      }
      await this.updateEsp32Status({
        lastCommand: command,
        lastCommandStatus: 'queued',
      });
      return cmd;
    }

    this.state.esp32Commands.unshift(cmd);
    if (this.state.esp32Commands.length > 30) {
      this.state.esp32Commands = this.state.esp32Commands.slice(0, 30);
    }
    this.state.deviceStatus.esp32.lastCommand = command;
    this.state.deviceStatus.esp32.lastCommandStatus = 'queued';
    await this._persistLocal();
    return cmd;
  }

  async getPendingEsp32Commands() {
    if (this.mode === 'firebase') {
      const snap = await this.firestore
        .collection('esp32_commands')
        .where('status', '==', 'pending')
        .get();
      return snap.docs
        .map((d) => d.data())
        .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
        .slice(0, 10);
    }

    return this.state.esp32Commands
      .filter((c) => c.status === 'pending')
      .reverse();
  }

  async acknowledgeEsp32Command(commandId, ackMessage = 'Executed on ESP32') {
    const now = new Date().toISOString();

    if (this.mode === 'firebase') {
      const ref = this.firestore.collection('esp32_commands').doc(commandId);
      const doc = await ref.get();
      if (!doc.exists) return null;
      const updated = {
        ...doc.data(),
        status: 'acknowledged',
        acknowledgedAt: now,
        ackMessage,
      };
      await ref.set(updated);
      await this.updateEsp32Status({
        lastCommand: updated.command,
        lastCommandStatus: 'acknowledged',
        lastAckAt: now,
      });
      return updated;
    }

    const cmd = this.state.esp32Commands.find((c) => c.id === commandId);
    if (!cmd) return null;
    cmd.status = 'acknowledged';
    cmd.acknowledgedAt = now;
    cmd.ackMessage = ackMessage;
    this.state.deviceStatus.esp32.lastCommand = cmd.command;
    this.state.deviceStatus.esp32.lastCommandStatus = 'acknowledged';
    this.state.deviceStatus.esp32.lastAckAt = now;
    await this._persistLocal();
    return cmd;
  }

  async listRecentCommands() {
    if (this.mode === 'firebase') {
      const snap = await this.firestore
        .collection('esp32_commands')
        .orderBy('createdAt', 'desc')
        .limit(15)
        .get();
      return snap.docs.map((d) => d.data());
    }
    return this.state.esp32Commands.slice(0, 15);
  }

  async addVoiceLog(entry) {
    const item = {
      id: `voice-${crypto.randomUUID().slice(0, 8)}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };

    if (this.mode === 'firebase') {
      await this.firestore.collection('voice_logs').doc(item.id).set(item);
      return item;
    }

    this.state.voiceLogs.unshift(item);
    if (this.state.voiceLogs.length > 20) {
      this.state.voiceLogs = this.state.voiceLogs.slice(0, 20);
    }
    await this._persistLocal();
    return item;
  }
}

module.exports = { StorageService };
