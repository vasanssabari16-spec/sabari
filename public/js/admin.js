(() => {
  const state = {
    settings: {},
    notices: [],
    activeDisplay: {},
    deviceStatus: { esp32: {}, tvScreensConnected: 0 },
    recentCommands: [],
    voiceLogs: [],
    authRequired: false,
  };

  let ws = null;
  let confirmResolver = null;
  let recognition = null;
  let isListening = false;

  const $ = (id) => document.getElementById(id);

  const TAB_META = {
    home: ['Command Center', 'Real-time overview for 32" HDMI Notice Board & Display Controller'],
    notices: ['Notice Management', 'Create, edit, or broadcast text, image, video, and audio notices'],
    voice: ['AI Voice Assistant', 'Control the notice board hands-free with natural speech'],
    esp32: ['Display Controller', 'Monitor hardware connection and command acknowledgements'],
    settings: ['Branding & Ticker Setup', 'Customize college identity and scrolling TV bulletin'],
  };

  // =========================================================================
  // Initialization & Live Clock
  // =========================================================================
  async function init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    startClock();
    setupTabs();
    setupCategoryPills();
    setupMediaTypePills();
    setupNoticeForm();
    setupVoiceAssistant();
    setupEsp32Controls();
    setupSettingsForm();
    setupConfirmModal();
    setupActionSheet();
    setupLogout();

    const todayStr = new Date().toISOString().slice(0, 10);
    $('noticeDateInput').value = todayStr;

    const loaded = await loadBootstrap();
    if (loaded) {
      connectWebSocket();
    }
  }

  function startClock() {
    const update = () => {
      const now = new Date();
      $('liveDateTime').textContent = now.toLocaleString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    };
    update();
    setInterval(update, 1000);
  }

  async function authFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = sessionStorage.getItem('adminToken');
    if (token) {
      headers['X-Admin-Token'] = token;
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
    if (res.status === 401) {
      sessionStorage.removeItem('adminToken');
      window.location.href = '/login';
    }
    return res;
  }

  async function loadBootstrap() {
    try {
      const res = await authFetch('/api/bootstrap');
      if (res.status === 401) return false;
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to load dashboard data');

      applyState(data);
      return true;
    } catch (err) {
      showToast(`Failed to connect to server: ${err.message}`, 'error');
      return false;
    }
  }

  function setupLogout() {
    const handleLogout = async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        sessionStorage.removeItem('adminToken');
        window.location.href = '/login';
      }
    };
    $('logoutBtn')?.addEventListener('click', handleLogout);
    $('mobileLogoutBtn')?.addEventListener('click', handleLogout);
  }

  function connectWebSocket() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = sessionStorage.getItem('adminToken');
    const qs = token ? `&token=${encodeURIComponent(token)}` : '';
    ws = new WebSocket(`${proto}//${location.host}/ws?role=admin${qs}`);

    ws.onopen = () => {
      $('wsStatusBanner').classList.add('hidden');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'SNAPSHOT') {
          applyState(msg.data);
          refreshLogs();
        } else if (msg.type === 'DEVICE_STATUS') {
          state.deviceStatus = msg.data;
          renderDeviceStatus();
        }
      } catch {
        // ignore invalid messages
      }
    };

    ws.onclose = (ev) => {
      if (ev.code === 1008) {
        window.location.href = '/login';
        return;
      }
      $('wsStatusBanner').classList.remove('hidden');
      setTimeout(connectWebSocket, 3000);
    };
  }

  async function refreshLogs() {
    try {
      const res = await authFetch('/api/esp32/status');
      const data = await res.json();
      if (data.ok) {
        state.recentCommands = data.recentCommands || [];
        renderEsp32Commands();
      }
      const boot = await authFetch('/api/bootstrap').then((r) => r.json());
      if (boot.ok) {
        state.voiceLogs = boot.voiceLogs || [];
        renderVoiceLogs();
        renderHomeActivity();
      }
    } catch {
      // ignore transient errors
    }
  }

  function applyState(data) {
    if (data.settings) state.settings = data.settings;
    if (data.notices) state.notices = data.notices;
    if (data.activeDisplay) state.activeDisplay = data.activeDisplay;
    if (data.deviceStatus) state.deviceStatus = data.deviceStatus;
    if (data.recentCommands) state.recentCommands = data.recentCommands;
    if (data.voiceLogs) state.voiceLogs = data.voiceLogs;
    if (data.authRequired !== undefined) state.authRequired = Boolean(data.authRequired);

    $('logoutBtn')?.classList.toggle('hidden', !state.authRequired);
    $('mobileLogoutBtn')?.classList.toggle('hidden', !state.authRequired);

    renderAll();
  }

  function renderAll() {
    renderBranding();
    renderStats();
    renderHomePreview();
    renderNoticeHistory();
    renderDeviceStatus();
    renderEsp32Commands();
    renderVoiceLogs();
    renderHomeActivity();
    renderSettingsForm();
  }

  // =========================================================================
  // Rendering
  // =========================================================================
  function renderBranding() {
    const name = state.settings.collegeName || 'Notice Board';
    const sub = state.settings.collegeSubtitle || '';
    const logo = state.settings.logoUrl || '/assets/college-logo.svg';

    if ($('headerCollegeName')) $('headerCollegeName').textContent = 'Notice Board';
    if ($('sheetCollegeName')) $('sheetCollegeName').textContent = name;
    if ($('headerCollegeSubtitle')) $('headerCollegeSubtitle').textContent = sub;
    if ($('headerLogo')) $('headerLogo').src = logo;
    if ($('mobileLogo')) $('mobileLogo').src = logo;
    if ($('previewMiniCollege')) $('previewMiniCollege').textContent = name;
  }

  function isNoticePinned(n) {
    if (!n) return false;
    if (n.isPinned !== undefined) return Boolean(n.isPinned);
    return Boolean(
      n.isAnnouncement ||
        n.category === 'announcement' ||
        n.priority === 'important' ||
        n.priority === 'urgent'
    );
  }

  function renderStats() {
    const total = state.notices.length;
    const announcements = state.notices.filter(isNoticePinned).length;

    if ($('statTotalNotices')) $('statTotalNotices').textContent = total;
    if ($('navNoticeCount')) $('navNoticeCount').textContent = total;
    if ($('statAnnouncementsCount')) $('statAnnouncementsCount').textContent = `${announcements} pinned`;

    const isCleared = Boolean(state.activeDisplay.isCleared);
    if ($('statTvDisplayState')) $('statTvDisplayState').textContent = isCleared ? 'Standby' : 'Displaying';
    if ($('statTvScreens')) $('statTvScreens').textContent = `${state.deviceStatus.tvScreensConnected || 0} screen(s) live`;

    const espOnline = Boolean(state.deviceStatus.esp32?.online);
    if ($('statEsp32State')) $('statEsp32State').textContent = espOnline ? 'Online' : 'Offline';
    if ($('statEsp32Meta')) {
      $('statEsp32Meta').textContent = espOnline
        ? `IP ${state.deviceStatus.esp32.ip || 'Connected'}`
        : 'Waiting for controller';
    }

    if ($('statStorageMode')) $('statStorageMode').textContent = 'Connected';
    if ($('sidebarStoragePill')) $('sidebarStoragePill').textContent = 'Active';
    if ($('statAiEngine')) $('statAiEngine').textContent = 'Voice Ready';
    if ($('voiceEngineLabel')) $('voiceEngineLabel').textContent = 'Voice Ready';
  }

  function renderHomePreview() {
    const d = state.activeDisplay || {};
    const box = $('homePreviewBox');
    const badge = $('homeDisplayBadge');
    const posterEl = $('homePreviewPoster');
    const videoEl = $('homePreviewVideo');
    const audioChip = $('homePreviewAudioBadge');
    if (!box || !badge) return;

    if (d.isCleared) {
      box.classList.add('cleared');
      badge.textContent = 'STANDBY';
      badge.className = 'live-status-badge standby';
      if ($('homePreviewCategory')) $('homePreviewCategory').textContent = 'STANDBY';
      if ($('homePreviewTitle')) $('homePreviewTitle').textContent = 'No Active Notice';
      if ($('homePreviewDescription')) {
        $('homePreviewDescription').textContent = 'Publish a notice to display on the TV.';
      }
      if ($('homePreviewDate')) $('homePreviewDate').textContent = d.noticeDate || '';
      posterEl?.classList.add('hidden');
      if (posterEl) posterEl.src = '';
      videoEl?.classList.add('hidden');
      videoEl?.pause();
      videoEl?.removeAttribute('src');
      audioChip?.classList.add('hidden');
    } else {
      box.classList.remove('cleared');
      badge.textContent = 'LIVE';
      badge.className = 'live-status-badge';
      if ($('homePreviewCategory')) {
        $('homePreviewCategory').textContent = String(d.category || 'general').toUpperCase();
      }
      if ($('homePreviewTitle')) $('homePreviewTitle').textContent = d.title || 'Notice';
      if ($('homePreviewDescription')) {
        $('homePreviewDescription').textContent =
          d.description ||
          (d.videoUrl
            ? 'Video active on TV'
            : d.posterUrl
            ? 'Image active on TV'
            : d.audioUrl
            ? 'Audio active on TV'
            : '');
      }
      if ($('homePreviewDate')) $('homePreviewDate').textContent = d.noticeDate || '';

      if (d.videoUrl) {
        posterEl.classList.add('hidden');
        posterEl.src = '';
        if (videoEl.getAttribute('src') !== d.videoUrl) {
          videoEl.setAttribute('src', d.videoUrl);
        }
        videoEl.classList.remove('hidden');
        videoEl.play?.().catch(() => {});
      } else if (d.posterUrl) {
        videoEl.classList.add('hidden');
        videoEl.pause();
        videoEl.removeAttribute('src');
        posterEl.src = d.posterUrl;
        posterEl.classList.remove('hidden');
      } else {
        posterEl.classList.add('hidden');
        posterEl.src = '';
        videoEl.classList.add('hidden');
        videoEl.pause();
        videoEl.removeAttribute('src');
      }

      audioChip.classList.toggle('hidden', !d.audioUrl);
    }
  }

  function renderNoticeHistory() {
    const query = ($('historySearchInput').value || '').toLowerCase().trim();
    const catFilter = $('historyCategoryFilter').value;

    const filtered = state.notices.filter((n) => {
      const matchCat = catFilter === 'all' || n.category === catFilter;
      const matchText =
        !query ||
        n.title.toLowerCase().includes(query) ||
        (n.description || '').toLowerCase().includes(query);
      return matchCat && matchText;
    });

    $('historyCountBadge').textContent = String(filtered.length);
    const list = $('noticeHistoryList');

    if (!filtered.length) {
      list.innerHTML = '<p class="muted-empty">No matching notices in history.</p>';
      return;
    }

    list.innerHTML = '';
    for (const n of filtered) {
      const isActive =
        !state.activeDisplay.isCleared && state.activeDisplay.activeNoticeId === n.id;

      const item = document.createElement('article');
      item.className = `notice-item${isActive ? ' is-active' : ''}`;

      const liveIndicator = isActive
        ? '<span class="live-inline-dot">Live</span>'
        : '';

      const priorityBadge =
        n.priority === 'urgent'
          ? '<span class="badge badge-red">Urgent</span>'
          : n.priority === 'important'
          ? '<span class="badge badge-blue">Important</span>'
          : '';

      const mediaTag = n.videoUrl
        ? '<span class="badge badge-outline">Video</span>'
        : n.audioUrl
        ? '<span class="badge badge-outline">Audio</span>'
        : '';

      const pinned = isNoticePinned(n);
      const pinnedBadge = pinned
        ? '<span class="badge badge-green">Pinned</span>'
        : '';

      const thumbHtml = n.posterUrl
        ? `<img src="${escapeHtml(n.posterUrl)}" alt="Notice thumbnail" class="notice-thumb-box" loading="lazy" />`
        : '';

      item.innerHTML = `
        <div class="notice-item-main">
          <div class="notice-item-copy">
            <div class="notice-item-top">
              <span class="notice-cat-dot">${escapeHtml(n.category)}</span>
              ${liveIndicator}
              ${priorityBadge}
              ${pinnedBadge}
              ${mediaTag}
            </div>
            <h4>${escapeHtml(n.title)}</h4>
            <p>${escapeHtml(n.description || 'Media notice')}</p>
          </div>
          ${thumbHtml}
        </div>
        <div class="notice-item-foot">
          <span class="notice-date-label tabular">${escapeHtml(n.noticeDate || '')}</span>
          <div class="notice-actions">
            ${
              isActive
                ? ''
                : `<button class="btn btn-primary btn-sm" data-action="display" data-id="${n.id}">Display</button>`
            }
            <button class="btn ${pinned ? 'btn-sky' : 'btn-secondary'} btn-sm" data-action="pin" data-id="${n.id}">${
        pinned ? 'Unpin' : 'Pin'
      }</button>
            <button class="btn btn-secondary btn-sm" type="button" data-toggle-more="${n.id}" aria-label="More actions">⋯</button>
            <div class="more-menu-popover hidden" id="moreMenu-${n.id}">
              <button type="button" data-action="edit" data-id="${n.id}">Edit</button>
              <button type="button" class="danger" data-action="delete" data-id="${n.id}">Delete</button>
            </div>
          </div>
        </div>
      `;
      list.appendChild(item);
    }
  }

  function renderDeviceStatus() {
    const esp = state.deviceStatus.esp32 || {};
    const online = Boolean(esp.online);

    const headerPill = $('headerEspStatus');
    headerPill.className = `status-pill ${online ? 'online' : 'offline'}`;
    $('headerEspStatusText').textContent = online ? 'Online' : 'Offline';

    $('espOnlineVal').textContent = online ? 'Online (Connected)' : 'Offline (Waiting)';
    $('espOnlineVal').className = online ? 'text-success' : 'text-danger';
    $('espDeviceIdVal').textContent = esp.deviceId || 'ESP32-BOARD-01';
    $('espIpVal').textContent = esp.ip || '—';
    $('espRssiVal').textContent = esp.rssi !== null && esp.rssi !== undefined ? `${esp.rssi} dBm` : '—';
    $('espUptimeVal').textContent = esp.uptimeSec ? `${esp.uptimeSec}s` : '—';
    $('espLastSeenVal').textContent = esp.lastSeen
      ? new Date(esp.lastSeen).toLocaleTimeString()
      : 'Never';
    $('espLastCmdVal').textContent = esp.lastCommand || '—';
    $('espAckVal').textContent = esp.lastCommandStatus || 'idle';
  }

  function formatCommandLabel(cmd) {
    const map = {
      SHOW_NOTICE: 'Displayed Notice',
      UPDATE_NOTICE: 'Updated Active Notice',
      CLEAR_DISPLAY: 'Cleared TV Screen',
      PING: 'Connection Ping',
    };
    return map[cmd] || String(cmd || 'Control Signal');
  }

  function formatIntentLabel(intent) {
    const map = {
      SHOW_TODAY_NOTICE: 'Latest Notice',
      SHOW_EXAM_TIMETABLE: 'Exam Timetable',
      SHOW_ANNOUNCEMENTS: 'Announcements',
      PLAY_VIDEO: 'Play Video',
      PLAY_AUDIO: 'Play Audio',
      CHANGE_NOTICE: 'Switch Notice',
      CREATE_NOTICE: 'New Notice',
      DELETE_NOTICE: 'Delete Notice',
      CLEAR_DISPLAY: 'Clear TV',
      CHECK_STATUS: 'Device Status',
      UNKNOWN: 'Unrecognized',
    };
    return map[intent] || String(intent || 'Command');
  }

  function formatShortTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function renderEsp32Commands() {
    const list = $('espCommandsList');
    const cmds = state.recentCommands || [];
    if (!cmds.length) {
      list.innerHTML = '<p class="muted-empty">No commands sent yet.</p>';
      return;
    }

    list.innerHTML = cmds
      .map((c) => {
        const isAck = c.status === 'acknowledged';
        const dotClass = isAck ? 'ok' : 'warn';
        const statusText = isAck ? 'Delivered' : 'Pending';
        const detail = c.payload?.title || c.payload?.reason || 'Board sync';
        return `
      <div class="activity-item">
        <div class="activity-top">
          <span class="activity-title">
            <span class="activity-dot ${dotClass}"></span>
            <span>${escapeHtml(formatCommandLabel(c.command))}</span>
          </span>
          <span class="activity-status">${statusText} • ${escapeHtml(formatShortTime(c.createdAt))}</span>
        </div>
        <div class="muted-sm">${escapeHtml(detail)}</div>
      </div>`;
      })
      .join('');
  }

  function renderVoiceLogs() {
    const list = $('voiceLogsList');
    const logs = state.voiceLogs || [];
    if (!logs.length) {
      list.innerHTML = '<p class="muted-empty">No commands yet.</p>';
      return;
    }

    list.innerHTML = logs
      .map(
        (v) => `
      <div class="activity-item">
        <div class="activity-top">
          <span class="activity-title">
            <span class="activity-dot info"></span>
            <span>"${escapeHtml(v.transcript)}"</span>
          </span>
          <span class="activity-status">${escapeHtml(formatIntentLabel(v.intent))} • ${escapeHtml(
          formatShortTime(v.createdAt)
        )}</span>
        </div>
        <div class="muted-sm">${escapeHtml(v.assistantReply || '')}</div>
      </div>`
      )
      .join('');
  }

  function renderHomeActivity() {
    const list = $('homeActivityList');
    if (!list) return;
    const merged = [
      ...(state.voiceLogs || []).slice(0, 4).map((v) => ({
        title: `Voice: "${v.transcript}"`,
        detail: v.assistantReply,
        badge: v.intent,
        time: v.createdAt,
      })),
      ...(state.recentCommands || []).slice(0, 4).map((c) => ({
        title: `Controller: ${c.command}`,
        detail: `Status: ${c.status}`,
        badge: 'HARDWARE',
        time: c.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.time) - new Date(a.time))
      .slice(0, 6);

    if (!merged.length) {
      list.innerHTML = '<p class="muted-empty">No recent voice or hardware activity yet.</p>';
      return;
    }

    list.innerHTML = merged
      .map(
        (m) => `
      <div class="activity-item">
        <div class="activity-top">
          <strong>${escapeHtml(m.title)}</strong>
          <span class="badge badge-outline">${escapeHtml(m.badge)}</span>
        </div>
        <div class="muted-sm">${escapeHtml(m.detail || '')} • ${new Date(
          m.time
        ).toLocaleTimeString()}</div>
      </div>`
      )
      .join('');
  }

  function renderSettingsForm() {
    $('settingCollegeName').value = state.settings.collegeName || '';
    $('settingCollegeSubtitle').value = state.settings.collegeSubtitle || '';
    $('settingLogoUrl').value = state.settings.logoUrl || '/assets/college-logo.svg';
    $('settingScrollingBanner').value = state.settings.scrollingBanner || '';
    $('settingTickerSpeed').value = state.settings.tickerSpeedSec || 42;
  }

  // =========================================================================
  // Tab Navigation & Category Pills
  // =========================================================================
  function setupTabs() {
    document.querySelectorAll('.nav-tab[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
      });
    });
    document.querySelectorAll('[data-tab-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tabTarget);
      });
    });
  }

  function switchTab(tabName) {
    document.querySelectorAll('.nav-tab[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    const meta = TAB_META[tabName];
    if (meta && $('pageHeading') && $('pageSubheading')) {
      $('pageHeading').textContent = meta[0];
      $('pageSubheading').textContent = meta[1];
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setupCategoryPills() {
    const container = $('categoryPills');
    const select = $('noticeCategoryInput');
    container.querySelectorAll('.pill-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        setSelectedCategory(btn.dataset.value);
      });
    });
    select.addEventListener('change', () => setSelectedCategory(select.value));
  }

  function setSelectedCategory(value) {
    $('noticeCategoryInput').value = value;
    $('categoryPills')
      .querySelectorAll('.pill-opt')
      .forEach((b) => b.classList.toggle('active', b.dataset.value === value));
  }

  function setupActionSheet() {
    const sheet = $('headerActionSheet');
    const menuBtn = $('headerMenuBtn');
    const closeBtn = $('closeActionSheetBtn');
    if (!sheet || !menuBtn) return;

    const closeSheet = () => {
      sheet.classList.add('hidden');
      sheet.setAttribute('aria-hidden', 'true');
    };

    menuBtn.addEventListener('click', () => {
      sheet.classList.remove('hidden');
      sheet.setAttribute('aria-hidden', 'false');
    });

    closeBtn?.addEventListener('click', closeSheet);
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet || e.target.closest('[data-close-sheet]')) {
        closeSheet();
      }
    });
  }

  function setMediaAttachMode(attachMode) {
    const mode = ['upload', 'url', 'text'].includes(attachMode) ? attachMode : 'upload';
    $('mediaModeTabs')
      ?.querySelectorAll('.seg-btn')
      .forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('mediaUploadZone')?.classList.toggle('hidden', mode !== 'upload');
    $('mediaUrlModeWrap')?.classList.toggle('hidden', mode !== 'url');
    if (mode === 'text') {
      setSelectedMediaType('text');
    } else if (mode === 'url' && $('noticeMediaTypeInput')?.value === 'text') {
      setSelectedMediaType('image');
    }
  }

  function setupMediaTypePills() {
    const modeTabs = $('mediaModeTabs');
    modeTabs?.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setMediaAttachMode(btn.dataset.mode);
      });
    });

    const container = $('mediaTypePills');
    const select = $('noticeMediaTypeInput');
    container.querySelectorAll('.pill-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        setSelectedMediaType(btn.dataset.media);
      });
    });
    select.addEventListener('change', () => setSelectedMediaType(select.value));
  }

  function setSelectedMediaType(value) {
    const mode = ['text', 'image', 'video', 'audio'].includes(value) ? value : 'text';
    $('noticeMediaTypeInput').value = mode;
    $('mediaTypePills')
      .querySelectorAll('.pill-opt')
      .forEach((b) => b.classList.toggle('active', b.dataset.media === mode));
    syncVisibleMediaPanels(mode);
  }

  function syncVisibleMediaPanels(mode = $('noticeMediaTypeInput').value) {
    const hasPoster = Boolean($('noticePosterUrlInput').value.trim());
    const hasVideo = Boolean($('noticeVideoUrlInput').value.trim());
    const hasAudio = Boolean($('noticeAudioUrlInput').value.trim());

    $('mediaImagePanel').classList.toggle('hidden', mode !== 'image' && !hasPoster);
    $('mediaVideoPanel').classList.toggle('hidden', mode !== 'video' && !hasVideo);
    $('mediaAudioPanel').classList.toggle('hidden', mode !== 'audio' && !hasAudio);
  }

  // =========================================================================
  // Notice Management Actions
  // =========================================================================
  function setPosterPreview(url) {
    const clean = (url || '').trim();
    $('noticePosterUrlInput').value = clean;
    if (clean) {
      $('posterPreviewImg').src = clean;
      $('posterPreviewWrap').classList.remove('hidden');
    } else {
      $('posterPreviewImg').src = '';
      $('posterPreviewWrap').classList.add('hidden');
    }
    syncVisibleMediaPanels();
  }

  function setVideoPreview(url) {
    const clean = (url || '').trim();
    $('noticeVideoUrlInput').value = clean;
    const player = $('videoPreviewPlayer');
    if (clean) {
      player.src = clean;
      $('videoPreviewWrap').classList.remove('hidden');
    } else {
      player.pause();
      player.removeAttribute('src');
      player.load();
      $('videoPreviewWrap').classList.add('hidden');
    }
    syncVisibleMediaPanels();
  }

  function setAudioPreview(url) {
    const clean = (url || '').trim();
    $('noticeAudioUrlInput').value = clean;
    const player = $('audioPreviewPlayer');
    if (clean) {
      player.src = clean;
      $('audioPreviewWrap').classList.remove('hidden');
    } else {
      player.pause();
      player.removeAttribute('src');
      player.load();
      $('audioPreviewWrap').classList.add('hidden');
    }
    syncVisibleMediaPanels();
  }

  async function uploadRawMediaFile(file, kindLabel) {
    const res = await authFetch('/api/uploads/media', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Media-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || `${kindLabel} upload failed`);
    return data;
  }

  function setupNoticeForm() {
    $('noticeDescInput').addEventListener('input', () => {
      $('descCharCount').textContent = `${$('noticeDescInput').value.length} / 1200`;
    });

    $('noticePosterUrlInput').addEventListener('input', () => {
      setPosterPreview($('noticePosterUrlInput').value);
    });

    $('noticeVideoUrlInput').addEventListener('input', () => {
      setVideoPreview($('noticeVideoUrlInput').value);
    });

    $('noticeAudioUrlInput').addEventListener('input', () => {
      setAudioPreview($('noticeAudioUrlInput').value);
    });

    $('removePosterBtn').addEventListener('click', () => {
      $('noticePosterFile').value = '';
      setPosterPreview('');
    });

    $('removeVideoBtn').addEventListener('click', () => {
      $('noticeVideoFile').value = '';
      setVideoPreview('');
    });

    $('removeAudioBtn').addEventListener('click', () => {
      $('noticeAudioFile').value = '';
      setAudioPreview('');
    });

    const handleImageFile = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        showToast('Image must be under 5 MB.', 'error');
        return;
      }
      try {
        showToast('Uploading photo...', 'info');
        const data = await uploadRawMediaFile(file, 'Image');
        setSelectedMediaType('image');
        setPosterPreview(data.url);
        showToast('Photo uploaded and ready!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    };

    $('noticePosterFile')?.addEventListener('change', handleImageFile);
    $('noticeQuickCameraFile')?.addEventListener('change', handleImageFile);

    $('noticeVideoFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 50 * 1024 * 1024) {
        showToast('Video must be under 50 MB.', 'error');
        return;
      }
      try {
        showToast('Uploading video...', 'info');
        const data = await uploadRawMediaFile(file, 'Video');
        setSelectedMediaType('video');
        setVideoPreview(data.url);
        showToast('Video uploaded and ready for 32" TV!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    $('noticeAudioFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 25 * 1024 * 1024) {
        showToast('Audio file must be under 25 MB.', 'error');
        return;
      }
      try {
        showToast('Uploading audio...', 'info');
        const data = await uploadRawMediaFile(file, 'Audio');
        setSelectedMediaType('audio');
        setAudioPreview(data.url);
        showToast('Audio uploaded and ready for playback!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    let isSubmittingNotice = false;
    $('noticeForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isSubmittingNotice) return;
      const editingId = $('editingNoticeId').value;
      const payload = {
        title: $('noticeTitleInput').value.trim(),
        description: $('noticeDescInput').value.trim(),
        category: $('noticeCategoryInput').value,
        priority: $('noticePriorityInput').value,
        noticeDate: $('noticeDateInput').value,
        mediaType: $('noticeMediaTypeInput').value,
        posterUrl: $('noticePosterUrlInput').value.trim() || null,
        videoUrl: $('noticeVideoUrlInput').value.trim() || null,
        audioUrl: $('noticeAudioUrlInput').value.trim() || null,
        mediaMuted: $('noticeMediaMutedInput').checked,
        publishNow: $('noticePublishNowInput').checked,
        isPinned: $('noticePinnedInput').checked,
      };

      if (!payload.description && !payload.posterUrl && !payload.videoUrl && !payload.audioUrl) {
        showToast('Please enter a notice description or attach an image, video, or audio file.', 'error');
        return;
      }

      isSubmittingNotice = true;
      const submitBtn = $('sendNoticeBtn');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const url = editingId ? `/api/notices/${editingId}` : '/api/notices';
        const method = editingId ? 'PUT' : 'POST';
        const res = await authFetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Failed to save notice');

        resetNoticeForm();
        await loadBootstrap();
        showToast(
          editingId ? 'Notice updated successfully!' : 'Notice sent to 32" TV display!',
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        isSubmittingNotice = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    $('cancelEditBtn')?.addEventListener('click', resetNoticeForm);
    $('clearDisplayBtn')?.addEventListener('click', handleClearDisplay);
    $('homeClearDisplayBtn')?.addEventListener('click', handleClearDisplay);

    $('historySearchInput').addEventListener('input', renderNoticeHistory);
    $('historyCategoryFilter').addEventListener('change', renderNoticeHistory);

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.notice-actions')) {
        document.querySelectorAll('.more-menu-popover').forEach((m) => m.classList.add('hidden'));
      }
    });

    $('noticeHistoryList').addEventListener('click', async (e) => {
      const moreBtn = e.target.closest('button[data-toggle-more]');
      if (moreBtn) {
        e.stopPropagation();
        const targetId = `moreMenu-${moreBtn.dataset.toggleMore}`;
        document.querySelectorAll('.more-menu-popover').forEach((m) => {
          if (m.id !== targetId) m.classList.add('hidden');
        });
        $(targetId)?.classList.toggle('hidden');
        return;
      }

      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;
      const notice = state.notices.find((n) => n.id === id);
      if (!notice) return;

      if (action === 'edit') {
        $('editingNoticeId').value = notice.id;
        $('noticeTitleInput').value = notice.title;
        $('noticeDescInput').value = notice.description || '';
        $('descCharCount').textContent = `${(notice.description || '').length} / 1200`;
        setSelectedCategory(notice.category);
        $('noticePriorityInput').value = notice.priority;
        $('noticeDateInput').value = notice.noticeDate || new Date().toISOString().slice(0, 10);
        $('noticeMediaMutedInput').checked = Boolean(notice.mediaMuted);
        $('noticePinnedInput').checked = isNoticePinned(notice);
        setPosterPreview(notice.posterUrl || '');
        setVideoPreview(notice.videoUrl || '');
        setAudioPreview(notice.audioUrl || '');
        const inferredMode =
          notice.mediaType ||
          (notice.videoUrl ? 'video' : notice.posterUrl ? 'image' : notice.audioUrl ? 'audio' : 'text');
        setMediaAttachMode(inferredMode === 'text' ? 'text' : 'upload');
        setSelectedMediaType(inferredMode);
        $('noticeFormHeading').textContent = 'Edit Existing Notice';
        $('sendNoticeBtnText').textContent = 'Update Notice';
        $('cancelEditBtn').classList.remove('hidden');
        switchTab('notices');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (action === 'pin') {
        const nextPinned = !isNoticePinned(notice);
        const res = await authFetch(`/api/notices/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPinned: nextPinned }),
        });
        const data = await res.json();
        if (data.ok) {
          await loadBootstrap();
          showToast(
            nextPinned
              ? `Pinned "${notice.title}" to Important Announcements`
              : `Unpinned "${notice.title}" from Important Announcements`,
            'success'
          );
        }
      } else if (action === 'display') {
        const res = await authFetch(`/api/notices/${id}/display`, { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
          await loadBootstrap();
          showToast(`Displaying "${notice.title}" on TV`, 'success');
        }
      } else if (action === 'delete') {
        const confirmed = await askConfirmation(
          'Delete Notice',
          `Are you sure you want to permanently delete "${notice.title}"?`
        );
        if (!confirmed) return;

        const res = await authFetch(`/api/notices/${id}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.ok) {
          await loadBootstrap();
          showToast('Notice deleted.', 'success');
        }
      }
    });
  }

  function resetNoticeForm() {
    $('editingNoticeId').value = '';
    $('noticeForm').reset();
    $('descCharCount').textContent = '0 / 1200';
    setSelectedCategory('general');
    setPosterPreview('');
    setVideoPreview('');
    setAudioPreview('');
    setSelectedMediaType('text');
    $('noticeMediaMutedInput').checked = false;
    $('noticeDateInput').value = new Date().toISOString().slice(0, 10);
    $('noticePublishNowInput').checked = true;
    $('noticePinnedInput').checked = false;
    $('noticeFormHeading').textContent = 'Publish Notice';
    $('sendNoticeBtnText').textContent = 'Publish to Board';
    $('cancelEditBtn').classList.add('hidden');
  }

  async function handleClearDisplay() {
    try {
      const res = await authFetch('/api/display/clear', { method: 'POST' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to clear display');
      await loadBootstrap();
      showToast('TV Display cleared & controller notified.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // =========================================================================
  // AI Voice Assistant
  // =========================================================================
  function setupVoiceAssistant() {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    const isLocalhost =
      location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const insecureLanOrigin = !window.isSecureContext && !isLocalhost;

    if (!SpeechRecognition || insecureLanOrigin) {
      $('speechSupportWarning').textContent = insecureLanOrigin
        ? 'Live phone microphone requires HTTPS or localhost. Type your command below or tap any Quick Preset chip — both work over Wi-Fi.'
        : 'Web Speech API is unavailable in this browser — use the command input or preset buttons below.';
      $('speechSupportWarning').classList.remove('hidden');
      $('micButton').disabled = true;
      $('micStatusText').textContent = insecureLanOrigin
        ? 'Use text input or Quick Presets below on Wi-Fi'
        : 'Type or tap a preset command below';
    } else {
      recognition = new SpeechRecognition();
      recognition.lang = 'en-IN';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        isListening = true;
        $('micButton').classList.add('listening');
        $('micStatusText').textContent = 'Listening... Speak your command clearly';
      };

      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0].transcript;
        }
        $('voiceTranscriptInput').value = transcript.trim();
        if (event.results[event.results.length - 1].isFinal) {
          processVoiceCommand(transcript.trim());
        }
      };

      recognition.onerror = (event) => {
        $('micStatusText').textContent = `Mic error (${event.error}). Try again or type command below.`;
      };

      recognition.onend = () => {
        isListening = false;
        $('micButton').classList.remove('listening');
        if ($('micStatusText').textContent.startsWith('Listening')) {
          $('micStatusText').textContent = 'Tap microphone and speak a command';
        }
      };

      $('micButton').addEventListener('click', () => {
        if (isListening) {
          recognition.stop();
        } else {
          try {
            recognition.start();
          } catch {
            // ignore duplicate start
          }
        }
      });
    }

    $('voiceCommandForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('voiceTranscriptInput').value.trim();
      if (text) processVoiceCommand(text);
    });

    document.querySelectorAll('.chip[data-cmd]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const cmd = chip.dataset.cmd;
        $('voiceTranscriptInput').value = cmd;
        processVoiceCommand(cmd);
      });
    });
  }

  async function processVoiceCommand(transcript) {
    try {
      $('voiceIntentBadge').textContent = 'PROCESSING...';
      const res = await authFetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Voice processing error');

      $('voiceIntentBadge').textContent = data.intent || 'DONE';
      $('voiceReplyText').textContent = data.assistantReply || 'Processed.';
      speakBack(data.assistantReply);

      if (data.requiresConfirmation && data.pendingAction?.type === 'DELETE_NOTICE') {
        const confirmed = await askConfirmation(
          'Confirm Voice Delete Command',
          `Voice Assistant understood: Delete "${data.pendingAction.noticeTitle}". Do you want to proceed?`
        );

        const confirmRes = await authFetch('/api/ai/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'DELETE_NOTICE',
            noticeId: data.pendingAction.noticeId,
            confirmed,
          }),
        });
        const confirmData = await confirmRes.json();
        $('voiceReplyText').textContent = confirmData.assistantReply;
        speakBack(confirmData.assistantReply);
        showToast(confirmData.assistantReply, confirmed ? 'success' : 'info');
      } else {
        showToast(data.assistantReply, data.intent === 'UNKNOWN' ? 'error' : 'success');
      }

      await loadBootstrap();
    } catch (err) {
      $('voiceIntentBadge').textContent = 'ERROR';
      $('voiceReplyText').textContent = err.message;
      showToast(err.message, 'error');
    }
  }

  function speakBack(text) {
    if (!$('voiceSpeakBackToggle').checked || !('speechSynthesis' in window) || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }

  // =========================================================================
  // Hardware & Settings
  // =========================================================================
  function setupEsp32Controls() {
    $('pingEsp32Btn').addEventListener('click', async () => {
      try {
        const res = await authFetch('/api/esp32/ping', { method: 'POST' });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Ping failed');
        await refreshLogs();
        showToast('PING command queued for display controller.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  function setupSettingsForm() {
    $('settingLogoFile').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        $('settingLogoUrl').value = reader.result;
      };
      reader.readAsDataURL(file);
    });

    $('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        collegeName: $('settingCollegeName').value.trim(),
        collegeSubtitle: $('settingCollegeSubtitle').value.trim(),
        logoUrl: $('settingLogoUrl').value.trim() || '/assets/college-logo.svg',
        scrollingBanner: $('settingScrollingBanner').value.trim(),
        tickerSpeedSec: Number($('settingTickerSpeed').value || 42),
      };

      try {
        const res = await authFetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Failed to update settings');
        await loadBootstrap();
        showToast('College settings saved & pushed to TV!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // =========================================================================
  // Confirmation Modal & Helpers
  // =========================================================================
  function setupConfirmModal() {
    $('confirmCancelBtn').addEventListener('click', () => closeConfirm(false));
    $('confirmApproveBtn').addEventListener('click', () => closeConfirm(true));
  }

  function askConfirmation(title, message) {
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    $('confirmModal').classList.remove('hidden');
    $('confirmModal').setAttribute('aria-hidden', 'false');
    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  function closeConfirm(result) {
    $('confirmModal').classList.add('hidden');
    $('confirmModal').setAttribute('aria-hidden', 'true');
    if (confirmResolver) {
      confirmResolver(result);
      confirmResolver = null;
    }
  }

  let toastTimer = null;
  function showToast(message, type = 'info') {
    const el = $('toast');
    el.textContent = message;
    el.className = `toast ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3600);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
