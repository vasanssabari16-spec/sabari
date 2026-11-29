/**
 * Default initial seed dataset for the Smart Digital Notice Board.
 * Includes college notices, exam timetable, and announcements so the
 * Admin Dashboard and 32-inch TV Display work immediately on first launch.
 */
function createInitialState() {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  const notices = [
    {
      id: 'notice-today-1',
      title: "Today's College Notice: Innovation & Project Expo 2026",
      description:
        'All final-year B.E. / B.Tech students are requested to assemble in the Main Auditorium at 10:30 AM for project review and hardware-software integration verification. Bring your team ID cards and lab records.',
      category: 'general',
      priority: 'important',
      noticeDate: today,
      status: 'active',
      isAnnouncement: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'notice-exam-1',
      title: 'Semester Examination Timetable — Nov / Dec 2026',
      description:
        'Theory Examinations begin on 02 Dec 2026 (FN: 9:30 AM – 12:30 PM). CS8701 Embedded Systems: 02 Dec | EC8751 AI & IoT Architectures: 04 Dec | CS8792 Cloud & Firebase Engineering: 07 Dec. Hall tickets available in Exam Cell.',
      category: 'exam',
      priority: 'urgent',
      noticeDate: today,
      status: 'history',
      isAnnouncement: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'notice-ann-1',
      title: 'Campus Placement Drive — Core Embedded & Full-Stack Roles',
      description:
        'Pre-placement talk for shortlisted final-year students will be held tomorrow at 2:00 PM in Seminar Hall B. Dress code: Formal attire with resume copies.',
      category: 'announcement',
      priority: 'important',
      noticeDate: today,
      status: 'history',
      isAnnouncement: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'notice-gen-2',
      title: 'Digital Library Extended Hours During Exams',
      description:
        'The Central Digital Library and E-Resource Lab will remain open from 8:00 AM to 9:00 PM on all working days until the completion of end-semester examinations.',
      category: 'general',
      priority: 'normal',
      noticeDate: today,
      status: 'history',
      isAnnouncement: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const primary = notices[0];

  return {
    settings: {
      collegeName: 'Sri Tech Institute of Engineering',
      collegeSubtitle: 'Smart Campus Digital Notice Board • Department of ECE & CSE',
      logoUrl: '/assets/college-logo.svg',
      tickerSpeedSec: 42,
      scrollingBanner:
        'Welcome to Sri Tech Institute of Engineering • Smart Digital Notice Board Powered by AI Voice Assistant, Firebase & ESP32',
    },
    notices: notices.map((n, idx) => ({
      ...n,
      mediaType: idx === 0 ? 'image' : 'text',
      posterUrl: idx === 0 ? '/assets/sample-expo-poster.jpg' : null,
      videoUrl: null,
      audioUrl: null,
      mediaMuted: false,
    })),
    activeDisplay: {
      isCleared: false,
      activeNoticeId: primary.id,
      title: primary.title,
      description: primary.description,
      category: primary.category,
      priority: primary.priority,
      noticeDate: primary.noticeDate,
      mediaType: 'image',
      posterUrl: '/assets/sample-expo-poster.jpg',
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
