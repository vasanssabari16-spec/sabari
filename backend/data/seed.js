/**
 * Clean initial state for the Smart Digital Notice Board.
 * Starts without dummy AI notices so only real admin-published notices appear.
 */
function createInitialState() {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  return {
    settings: {
      collegeName: 'Sri Tech Institute of Engineering',
      collegeSubtitle: '',
      logoUrl: '/assets/college-logo.svg',
      tickerSpeedSec: 42,
      scrollingBanner: '',
    },
    notices: [],
    activeDisplay: {
      isCleared: true,
      activeNoticeId: null,
      title: 'No Active Notice',
      description: 'Publish a notice from the Admin app to display it here.',
      category: 'general',
      priority: 'normal',
      noticeDate: today,
      mediaType: 'text',
      posterUrl: null,
      videoUrl: null,
      audioUrl: null,
      mediaMuted: false,
      updatedAt: now,
      updatedBy: 'system',
    },
    deviceStatus: {
      esp32: {
        deviceId: 'ESP32-BOARD-01',
        online: false,
        wifiConnected: false,
        ip: null,
        rssi: null,
        firmwareVersion: null,
        uptimeSec: 0,
        freeHeap: null,
        lastSeen: null,
        lastCommand: null,
        lastCommandStatus: 'idle',
        lastAckAt: null,
      },
      tvScreensConnected: 0,
    },
    esp32Commands: [],
    voiceLogs: [],
  };
}

module.exports = { createInitialState };
