const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');

const { createApp } = require('../backend/server');

describe('Smart Digital Notice Board Integration Tests', () => {
  let server;
  let realtime;
  let storage;
  let baseUrl;
  let wsUrl;
  let tempDir;
  let adminToken;
  const TEST_ESP32_TOKEN = 'test-esp32-token-123';
  const TEST_EMAIL = 'admin@testcollege.edu';
  const TEST_PASSWORD = 'StrongTestPassword@2026';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notice-board-test-'));
    const dbPath = path.join(tempDir, 'test-db.json');

    const appBundle = await createApp({
      port: 0,
      storageMode: 'local',
      dataFilePath: dbPath,
      adminEmail: TEST_EMAIL,
      adminPassword: TEST_PASSWORD,
      adminPin: '',
      sessionSecret: 'test-session-secret-key',
      esp32DeviceToken: TEST_ESP32_TOKEN,
      authRateLimitMax: 50,
      ai: { provider: 'nlp', groqApiKey: '', geminiApiKey: '', openaiApiKey: '' },
    });

    server = appBundle.server;
    realtime = appBundle.realtime;
    storage = appBundle.storage;

    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;

    // Authenticate once for admin tests
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    });
    const loginData = await loginRes.json();
    assert.equal(loginData.ok, true);
    adminToken = loginData.token;
  });

  after(async () => {
    realtime.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await storage.flush();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('protects /, serves /login, and serves public /tv with security headers', async () => {
    // Unauthenticated / redirects to /login
    const unauthAdmin = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(unauthAdmin.status, 302);
    assert.equal(unauthAdmin.headers.get('location'), '/login');

    // Login page is accessible
    const loginPage = await fetch(`${baseUrl}/login`);
    assert.equal(loginPage.status, 200);
    const loginHtml = await loginPage.text();
    assert.match(loginHtml, /Sign In — Smart Digital Notice Board/);

    // Authenticated / serves Admin Dashboard
    const adminRes = await fetch(`${baseUrl}/`, {
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(adminRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    const adminHtml = await adminRes.text();
    assert.match(adminHtml, /Admin Dashboard — Smart Digital Notice Board/);

    // Public TV Display is accessible without admin auth
    const tvRes = await fetch(`${baseUrl}/tv`);
    assert.equal(tvRes.status, 200);
    const tvHtml = await tvRes.text();
    assert.match(tvHtml, /Digital Notice Board — TV Display/);
  });

  it('keeps public /api/tv/state free of internal logs and vendor buzzwords', async () => {
    const publicRes = await fetch(`${baseUrl}/api/tv/state`);
    assert.equal(publicRes.status, 200);
    const pubBody = await publicRes.json();
    assert.equal(pubBody.ok, true);
    assert.ok(pubBody.settings);
    assert.ok(pubBody.activeDisplay);
    assert.ok(Array.isArray(pubBody.notices));
    assert.equal('voiceLogs' in pubBody, false);
    assert.equal('recentCommands' in pubBody, false);
    assert.equal('deviceStatus' in pubBody, false);

    // Unauthenticated /api/bootstrap and /api/esp32/status must be blocked
    const unauthBoot = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(unauthBoot.status, 401);
    const unauthEsp = await fetch(`${baseUrl}/api/esp32/status`);
    assert.equal(unauthEsp.status, 401);

    // Authenticated /api/bootstrap exposes clean product data without secret keys or vendor buzzwords
    const authBoot = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(authBoot.status, 200);
    const bootBody = await authBoot.json();
    assert.equal(bootBody.ok, true);
    assert.equal('groqApiKey' in bootBody, false);
    assert.equal('geminiApiKey' in bootBody, false);
    assert.equal('openaiApiKey' in bootBody, false);
    assert.equal('ai' in bootBody, false);
  });

  it('supports Notice CRUD, display switching, and Clear Display', async () => {
    const createRes = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'AI Lab Seminar Tomorrow',
        description: 'Attendance mandatory at 11 AM in Seminar Hall.',
        category: 'general',
        priority: 'important',
        publishNow: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const { notice } = await createRes.json();
    assert.equal(notice.title, 'AI Lab Seminar Tomorrow');

    const editRes = await fetch(`${baseUrl}/api/notices/${notice.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'AI Lab Seminar Updated',
        description: 'Rescheduled to 2:00 PM in Seminar Hall.',
        isPinned: true,
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = await editRes.json();
    assert.equal(edited.notice.title, 'AI Lab Seminar Updated');
    assert.equal(edited.notice.isPinned, true);

    const listRes = await fetch(`${baseUrl}/api/notices`);
    const listBody = await listRes.json();
    assert.equal(listBody.activeDisplay.title, 'AI Lab Seminar Updated');
    assert.equal(listBody.activeDisplay.isCleared, false);

    const clearRes = await fetch(`${baseUrl}/api/display/clear`, {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.activeDisplay.isCleared, true);

    const delRes = await fetch(`${baseUrl}/api/notices/${notice.id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(delRes.status, 200);
  });

  it('processes AI voice commands without exposing vendor names and requires delete confirmation', async () => {
    // Seed a real exam notice for the AI voice command test
    await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'Semester Examination Timetable',
        description: 'Theory exams start Monday at 9:30 AM.',
        category: 'exam',
        priority: 'urgent',
        publishNow: false,
      }),
    });

    const examRes = await fetch(`${baseUrl}/api/ai/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({ transcript: 'Display examination timetable.' }),
    });
    const examData = await examRes.json();
    assert.equal(examData.intent, 'SHOW_EXAM_TIMETABLE');
    assert.equal('engineUsed' in examData, false);
    assert.equal(examData.executedAction.notice.category, 'exam');

    const createRes = await fetch(`${baseUrl}/api/ai/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        transcript: 'Change the notice to Robotics Workshop starts at 3 PM in ECE Block',
      }),
    });
    const createData = await createRes.json();
    assert.equal(createData.intent, 'CREATE_NOTICE');
    const createdId = createData.executedAction.notice.id;

    const delAskRes = await fetch(`${baseUrl}/api/ai/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({ transcript: 'Delete the active notice.' }),
    });
    const delAskData = await delAskRes.json();
    assert.equal(delAskData.intent, 'DELETE_NOTICE');
    assert.equal(delAskData.requiresConfirmation, true);
    assert.equal(delAskData.pendingAction.noticeId, createdId);

    const cancelRes = await fetch(`${baseUrl}/api/ai/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        type: 'DELETE_NOTICE',
        noticeId: createdId,
        confirmed: false,
      }),
    });
    assert.equal((await cancelRes.json()).cancelled, true);

    const approveRes = await fetch(`${baseUrl}/api/ai/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        type: 'DELETE_NOTICE',
        noticeId: createdId,
        confirmed: true,
      }),
    });
    assert.equal((await approveRes.json()).deleted, true);
  });

  it('enforces ESP32 device token authentication and completes heartbeat + command ACK flow', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/esp32/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'ESP32-BOARD-01' }),
    });
    assert.equal(unauthRes.status, 401);

    const pingRes = await fetch(`${baseUrl}/api/esp32/ping`, {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(pingRes.status, 200);
    const { command } = await pingRes.json();

    const hbRes = await fetch(`${baseUrl}/api/esp32/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Token': TEST_ESP32_TOKEN,
      },
      body: JSON.stringify({
        deviceId: 'ESP32-BOARD-01',
        ip: '192.168.1.99',
        rssi: -52,
        uptimeSec: 45,
        freeHeap: 210000,
      }),
    });
    assert.equal(hbRes.status, 200);
    const hbData = await hbRes.json();
    assert.equal(hbData.deviceStatus.online, true);
    assert.ok(hbData.pendingCommands.some((c) => c.id === command.id));

    const ackRes = await fetch(`${baseUrl}/api/esp32/ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Token': TEST_ESP32_TOKEN,
      },
      body: JSON.stringify({
        commandId: command.id,
        message: 'PONG acknowledged',
      }),
    });
    assert.equal(ackRes.status, 200);
    assert.equal((await ackRes.json()).command.status, 'acknowledged');
  });

  it('pushes real-time SNAPSHOT updates to TV WebSocket and blocks unauthorized Admin WebSocket', async () => {
    // Unauthorized admin WS must close with 1008
    const unauthWs = new WebSocket(`${wsUrl}?role=admin`);
    const closeCode = await new Promise((resolve) => {
      unauthWs.on('close', (code) => resolve(code));
    });
    assert.equal(closeCode, 1008);

    // Public TV WS connects and receives updates without deviceStatus leakage
    const ws = new WebSocket(`${wsUrl}?role=tv`);
    const firstMsg = await new Promise((resolve, reject) => {
      ws.on('message', (raw) => resolve(JSON.parse(raw.toString())));
      ws.on('error', reject);
    });
    assert.equal(firstMsg.type, 'SNAPSHOT');
    assert.equal('deviceStatus' in firstMsg.data, false);

    const waitForUpdate = new Promise((resolve) => {
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString());
        if (parsed.type === 'SNAPSHOT' && parsed.data.activeDisplay.title === 'Live WebSocket Notice') {
          resolve(parsed);
        }
      });
    });

    await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'Live WebSocket Notice',
        description: 'Pushed instantly to TV screen.',
        publishNow: true,
      }),
    });

    const pushed = await waitForUpdate;
    assert.equal(pushed.data.activeDisplay.title, 'Live WebSocket Notice');
    await new Promise((resolve) => {
      ws.once('close', resolve);
      ws.close();
    });
  });

  it('uploads poster, cleans up deleted poster files from disk, sanitizes XSS URLs, and handles 400/404 cleanly', async () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const upRes = await fetch(`${baseUrl}/api/uploads/poster`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({ dataUrl: tinyPng }),
    });
    assert.equal(upRes.status, 201);
    const upData = await upRes.json();
    const uploadedPath = path.resolve(__dirname, '../public', upData.url.replace(/^\//, ''));
    assert.equal(fs.existsSync(uploadedPath), true);

    const posterNoticeRes = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'Annual Tech Fest Poster',
        posterUrl: upData.url,
        category: 'event',
        publishNow: false,
      }),
    });
    const { notice } = await posterNoticeRes.json();
    assert.equal(notice.posterUrl, upData.url);

    // Delete notice -> orphaned file in public/uploads/ must be cleaned up automatically
    const delRes = await fetch(`${baseUrl}/api/notices/${notice.id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(delRes.status, 200);
    assert.equal(fs.existsSync(uploadedPath), false);

    // XSS sanitization check
    const xssRes = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'XSS Check',
        description: 'Testing sanitization',
        posterUrl: 'javascript:alert(1)',
        videoUrl: 'javascript:alert(2)',
        audioUrl: 'javascript:alert(3)',
        publishNow: false,
      }),
    });
    const xssBody = await xssRes.json();
    assert.equal(xssBody.notice.posterUrl, null);
    assert.equal(xssBody.notice.videoUrl, null);
    assert.equal(xssBody.notice.audioUrl, null);

    // 404 & 400 JSON errors
    assert.equal((await fetch(`${baseUrl}/api/does-not-exist`)).status, 404);
    const badJson = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: '{"broken',
    });
    assert.equal(badJson.status, 400);
  });

  it('supports raw video & audio uploads, multimedia notices, AI voice triggers, and disk cleanup', async () => {
    const fakeMp4 = Buffer.from('00000018667479706d703432', 'hex');
    const vidUpRes = await fetch(`${baseUrl}/api/uploads/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'video/mp4',
        'X-Admin-Token': adminToken,
      },
      body: fakeMp4,
    });
    assert.equal(vidUpRes.status, 201);
    const vidUp = await vidUpRes.json();
    assert.equal(vidUp.kind, 'video');
    assert.match(vidUp.url, /^\/uploads\/media-vid-.*\.mp4$/);
    const vidPath = path.resolve(__dirname, '../public', vidUp.url.replace(/^\//, ''));
    assert.equal(fs.existsSync(vidPath), true);

    const fakeWav = Buffer.from('524946462400000057415645', 'hex');
    const audUpRes = await fetch(`${baseUrl}/api/uploads/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'X-Admin-Token': adminToken,
      },
      body: fakeWav,
    });
    assert.equal(audUpRes.status, 201);
    const audUp = await audUpRes.json();
    assert.equal(audUp.kind, 'audio');
    assert.match(audUp.url, /^\/uploads\/media-aud-.*\.wav$/);
    const audPath = path.resolve(__dirname, '../public', audUp.url.replace(/^\//, ''));
    assert.equal(fs.existsSync(audPath), true);

    // Video-only notice (no description required)
    const vidNoticeRes = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'Annual Tech Expo Promo Video',
        mediaType: 'video',
        videoUrl: vidUp.url,
        category: 'event',
        publishNow: false,
      }),
    });
    assert.equal(vidNoticeRes.status, 201);
    const vidNotice = (await vidNoticeRes.json()).notice;
    assert.equal(vidNotice.mediaType, 'video');
    assert.equal(vidNotice.videoUrl, vidUp.url);

    // Audio-only notice
    const audNoticeRes = await fetch(`${baseUrl}/api/notices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': adminToken,
      },
      body: JSON.stringify({
        title: 'Morning Bell & Principal Audio Message',
        mediaType: 'audio',
        audioUrl: audUp.url,
        category: 'announcement',
        publishNow: false,
      }),
    });
    assert.equal(audNoticeRes.status, 201);
    const audNotice = (await audNoticeRes.json()).notice;
    assert.equal(audNotice.mediaType, 'audio');
    assert.equal(audNotice.audioUrl, audUp.url);

    // AI voice commands: Play video & Play audio
    const playVidVoice = await fetch(`${baseUrl}/api/ai/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken },
      body: JSON.stringify({ transcript: 'Play campus video.' }),
    }).then((r) => r.json());
    assert.equal(playVidVoice.intent, 'PLAY_VIDEO');
    assert.equal(playVidVoice.executedAction.notice.id, vidNotice.id);

    const playAudVoice = await fetch(`${baseUrl}/api/ai/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken },
      body: JSON.stringify({ transcript: 'Play audio announcement.' }),
    }).then((r) => r.json());
    assert.equal(playAudVoice.intent, 'PLAY_AUDIO');
    assert.equal(playAudVoice.executedAction.notice.id, audNotice.id);

    // Verify public TV state reflects videoUrl/audioUrl & ESP32 command has mediaType
    const tvState = await fetch(`${baseUrl}/api/tv/state`).then((r) => r.json());
    assert.equal(tvState.activeDisplay.audioUrl, audUp.url);

    // Delete both notices -> verify orphaned media files on disk are cleaned up
    await fetch(`${baseUrl}/api/notices/${vidNotice.id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    });
    await fetch(`${baseUrl}/api/notices/${audNotice.id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    });
    assert.equal(fs.existsSync(vidPath), false);
    assert.equal(fs.existsSync(audPath), false);
  });
});

describe('Login Enforcement & Rate Limiting', () => {
  it('enforces HttpOnly cookie sessions and brute-force rate limiting', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notice-auth-test-'));
    const bundle = await createApp({
      port: 0,
      storageMode: 'local',
      dataFilePath: path.join(tempDir, 'auth-db.json'),
      adminEmail: 'owner@campus.edu',
      adminPassword: 'OwnerSecretPassword@1',
      sessionSecret: 'cookie-test-secret',
      authRateLimitMax: 3,
      esp32DeviceToken: 'auth-test-esp',
    });

    await new Promise((resolve) => bundle.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${bundle.server.address().port}`;

    try {
      const blocked = await fetch(`${url}/api/notices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Blocked', description: 'Should be 401' }),
      });
      assert.equal(blocked.status, 401);

      // 2 failed attempts
      for (let i = 0; i < 2; i += 1) {
        const bad = await fetch(`${url}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@campus.edu', password: 'wrong' }),
        });
        assert.equal(bad.status, 401);
      }

      // 3rd attempt succeeds and issues HttpOnly cookie
      const okLogin = await fetch(`${url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@campus.edu',
          password: 'OwnerSecretPassword@1',
        }),
      });
      assert.equal(okLogin.status, 200);
      const setCookie = okLogin.headers.get('set-cookie');
      assert.match(setCookie, /snb_session=.*HttpOnly.*SameSite=Lax/);
      const cookiePair = setCookie.split(';')[0];

      // Cookie authorizes admin mutation without header token
      const allowed = await fetch(`${url}/api/notices`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({ title: 'Cookie Auth Works', description: 'Verified!' }),
      });
      assert.equal(allowed.status, 201);

      // 4th attempt hits rate limit (429)
      const rateLimited = await fetch(`${url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@campus.edu', password: 'wrong' }),
      });
      assert.equal(rateLimited.status, 429);
    } finally {
      bundle.realtime.close();
      bundle.server.closeAllConnections?.();
      await new Promise((resolve) => bundle.server.close(resolve));
      await bundle.storage.flush();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
