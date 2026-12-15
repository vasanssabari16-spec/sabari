(() => {
  const $ = (id) => document.getElementById(id);
  let lastRenderKey = '';
  let lastTickerText = '';
  let ws = null;
  let idleTimer = null;
  let userSoundPref = 'auto'; // 'auto' | 'on' | 'muted'
  let currentDisplay = null;

  function init() {
    startClock();
    setupFullscreen();
    setupSoundToggle();
    setupIdleCursorHide();
    setupMediaFallbacks();
    fetchBootstrap();
    connectWebSocket();
    setInterval(fetchBootstrap, 30000);
  }

  function setupMediaFallbacks() {
    $('tvLogo').addEventListener('error', () => {
      $('tvLogo').src = '/assets/college-logo.svg';
    });
    $('tvPosterImg').addEventListener('error', () => {
      $('tvPosterWrap').classList.add('hidden');
      if (!currentDisplay?.videoUrl) {
        $('tvNoticeBody').classList.remove('hero-media-stage', 'media-only');
        $('tvNoticeStage').classList.remove('media-mode');
      }
    });

    const videoEl = $('tvVideoPlayer');
    const formatSecs = (sec) => {
      if (!Number.isFinite(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${m}:${String(s).padStart(2, '0')}`;
    };
    const updateVideoMeta = (prefix) => {
      if (!currentDisplay?.videoUrl || currentDisplay.isCleared) return;
      const cur = formatSecs(videoEl.currentTime);
      const dur =
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? ` / ${formatSecs(videoEl.duration)}`
          : '';
      const soundNote = videoEl.muted || videoEl.volume === 0 ? 'Muted' : 'Sound On';
      $('tvUpdatedMeta').textContent = `${prefix} • ${soundNote} (${cur}${dur})`;
    };
    const ensureVideoPlays = () => {
      if (!currentDisplay?.videoUrl || currentDisplay.isCleared) return;
      if (videoEl.paused) {
        const shouldMute =
          userSoundPref === 'muted' ||
          (Boolean(currentDisplay.mediaMuted) && userSoundPref !== 'on');
        tryPlayElement(videoEl, shouldMute);
      }
    };
    videoEl.addEventListener('error', () => {
      if (videoEl.getAttribute('src')) {
        const errCode = videoEl.error?.code;
        $('tvUpdatedMeta').textContent = `Video playback error (code ${errCode || 'unknown'}).`;
      }
    });
    videoEl.addEventListener('loadedmetadata', ensureVideoPlays);
    videoEl.addEventListener('loadeddata', ensureVideoPlays);
    videoEl.addEventListener('canplay', ensureVideoPlays);
    videoEl.addEventListener('playing', () => updateVideoMeta('Video Playing'));
    videoEl.addEventListener('timeupdate', () => {
      if (!videoEl.paused) updateVideoMeta('Video Playing');
    });
    videoEl.addEventListener('pause', () => updateVideoMeta('Video Paused'));
    videoEl.addEventListener('waiting', () => updateVideoMeta('Buffering Video...'));
    videoEl.addEventListener('volumechange', () => {
      updateVideoMeta(videoEl.paused ? 'Video Paused' : 'Video Playing');
      if (!videoEl.muted && videoEl.volume > 0 && currentDisplay?.videoUrl) {
        userSoundPref = 'on';
        $('tvSoundToggleBtn').classList.remove('needs-click');
        $('tvSoundToggleBtn').textContent = 'Sound: On';
      } else if (videoEl.muted && userSoundPref === 'on') {
        userSoundPref = 'muted';
        $('tvSoundToggleBtn').textContent = 'Sound: Muted';
      }
    });

    const audioEl = $('tvAudioPlayer');
    const syncEq = (isPlaying) => {
      $('tvAudioEqHero').classList.toggle('playing', isPlaying);
      $('tvAudioEqBar').classList.toggle('playing', isPlaying);
      $('tvAudioStatusText').textContent = isPlaying
        ? audioEl.muted
          ? 'Audio Muted'
          : 'Audio Playing'
        : 'Audio Ready';
    };
    const ensureAudioPlays = () => {
      if (!currentDisplay?.audioUrl || currentDisplay.isCleared) return;
      if (audioEl.paused) {
        tryPlayElement(audioEl, userSoundPref === 'muted');
      }
    };
    audioEl.addEventListener('error', () => {
      if (audioEl.getAttribute('src')) {
        $('tvAudioStatusText').textContent = 'Audio playback error.';
      }
    });
    audioEl.addEventListener('loadeddata', ensureAudioPlays);
    audioEl.addEventListener('canplay', ensureAudioPlays);
    audioEl.addEventListener('play', () => syncEq(true));
    audioEl.addEventListener('playing', () => syncEq(true));
    audioEl.addEventListener('pause', () => syncEq(false));
    audioEl.addEventListener('ended', () => syncEq(false));
    audioEl.addEventListener('volumechange', () => syncEq(!audioEl.paused));
  }

  function setupSoundToggle() {
    const btn = $('tvSoundToggleBtn');
    const updateBtnLabel = (needsClick = false) => {
      btn.classList.toggle('needs-click', needsClick);
      if (needsClick) {
        btn.textContent = 'Tap to Enable Sound';
      } else if (userSoundPref === 'muted') {
        btn.textContent = 'Sound: Muted';
      } else if (userSoundPref === 'on') {
        btn.textContent = 'Sound: On';
      } else {
        btn.textContent = 'Sound: Auto';
      }
    };

    btn.addEventListener('click', async () => {
      const videoEl = $('tvVideoPlayer');
      const audioEl = $('tvAudioPlayer');
      const videoIsCurrentlyMuted =
        Boolean(currentDisplay?.videoUrl) && (videoEl.muted || videoEl.volume === 0);
      const audioIsCurrentlyMuted =
        Boolean(currentDisplay?.audioUrl) && (audioEl.muted || audioEl.volume === 0);
      const shouldTurnOn =
        userSoundPref === 'muted' ||
        btn.classList.contains('needs-click') ||
        videoIsCurrentlyMuted ||
        audioIsCurrentlyMuted;

      if (shouldTurnOn) {
        userSoundPref = 'on';
        videoEl.volume = 1;
        videoEl.muted = false;
        videoEl.defaultMuted = false;
        videoEl.removeAttribute('muted');
        audioEl.volume = 1;
        audioEl.muted = false;
        audioEl.defaultMuted = false;
        audioEl.removeAttribute('muted');
        if (currentDisplay?.videoUrl && !$('tvVideoWrap').classList.contains('hidden')) {
          try {
            await videoEl.play();
          } catch {
            // ignore playback rejection
          }
        }
        if (currentDisplay?.audioUrl && !$('tvAudioBar').classList.contains('hidden')) {
          try {
            await audioEl.play();
          } catch {
            // ignore playback rejection
          }
        }
        updateBtnLabel(false);
      } else {
        userSoundPref = 'muted';
        videoEl.muted = true;
        audioEl.muted = true;
        updateBtnLabel(false);
      }
    });

    updateBtnLabel(false);
  }

  function startClock() {
    const tick = () => {
      const now = new Date();
      $('tvTime').textContent = now.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      $('tvDate').textContent = now.toLocaleDateString(undefined, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    };
    tick();
    setInterval(tick, 1000);
  }

  function setupFullscreen() {
    $('fullscreenBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
  }

  function setupIdleCursorHide() {
    const resetIdle = () => {
      document.body.classList.remove('idle-cursor');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        document.body.classList.add('idle-cursor');
      }, 4500);
    };
    window.addEventListener('mousemove', resetIdle);
    window.addEventListener('touchstart', resetIdle);
    resetIdle();
  }

  async function fetchBootstrap() {
    try {
      const res = await fetch('/api/tv/state');
      const data = await res.json();
      if (data.ok) renderSnapshot(data);
    } catch {
      // retry via WebSocket / interval
    }
  }

  function connectWebSocket() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws?role=tv`);

    ws.onopen = () => {
      setSyncStatus(true, 'Live');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'SNAPSHOT') {
          renderSnapshot(msg.data);
        }
      } catch {
        // ignore invalid payload
      }
    };

    ws.onclose = () => {
      setSyncStatus(false, 'Offline');
      setTimeout(connectWebSocket, 2500);
    };
  }

  function setSyncStatus(online, label) {
    const pill = $('tvSyncPill');
    pill.className = `tv-live-pill ${online ? 'online' : 'offline'}`;
    $('tvSyncText').textContent = label;
  }

  function renderSnapshot(data) {
    if (data.settings) renderSettings(data.settings);
    if (data.activeDisplay) renderActiveNotice(data.activeDisplay);
    if (data.notices) {
      const activeId =
        data.activeDisplay && !data.activeDisplay.isCleared
          ? data.activeDisplay.activeNoticeId
          : null;
      renderAnnouncements(data.notices, activeId);
      renderTicker(data.settings, data.notices);
    }
  }

  function renderSettings(settings) {
    $('tvCollegeName').textContent = settings.collegeName || 'Digital Notice Board';
    const sub = String(settings.collegeSubtitle || '').trim();
    const subEl = $('tvCollegeSubtitle');
    if (sub && !/smart campus digital notice board/i.test(sub)) {
      subEl.textContent = sub;
      subEl.classList.remove('hidden');
    } else {
      subEl.textContent = '';
      subEl.classList.add('hidden');
    }
    $('tvLogo').src = settings.logoUrl || '/assets/college-logo.svg';

    const speed = Math.max(20, Number(settings.tickerSpeedSec || 38));
    document.documentElement.style.setProperty('--ticker-speed', `${speed}s`);
  }

  function stopAndResetMedia() {
    const videoEl = $('tvVideoPlayer');
    const audioEl = $('tvAudioPlayer');
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
    audioEl.pause();
    audioEl.removeAttribute('src');
    audioEl.load();
    $('tvVideoWrap').classList.add('hidden');
    $('tvPosterWrap').classList.add('hidden');
    $('tvAudioHero').classList.add('hidden');
    $('tvAudioBar').classList.add('hidden');
    $('tvAudioEqHero').classList.remove('playing');
    $('tvAudioEqBar').classList.remove('playing');
  }

  async function tryPlayElement(el, preferMuted) {
    const muteTarget = Boolean(preferMuted);
    el.volume = 1;
    el.defaultMuted = muteTarget;
    el.muted = muteTarget;
    if (muteTarget) {
      el.setAttribute('muted', '');
    } else {
      el.removeAttribute('muted');
    }

    try {
      await el.play();
      if (!muteTarget) {
        $('tvSoundToggleBtn').classList.remove('needs-click');
        $('tvSoundToggleBtn').textContent = userSoundPref === 'on' ? 'Sound: On' : 'Sound: Auto';
      }
      return true;
    } catch {
      el.defaultMuted = true;
      el.muted = true;
      el.setAttribute('muted', '');
      try {
        await el.play();
      } catch {
        // will retry on canplay/loadeddata
      }
      if (!muteTarget) {
        $('tvSoundToggleBtn').classList.add('needs-click');
        $('tvSoundToggleBtn').textContent = 'Tap to Enable Sound';
      }
      return false;
    }
  }

  function renderActiveNotice(display) {
    currentDisplay = display;
    const stage = $('tvNoticeStage');
    const bodyEl = $('tvNoticeBody');
    const textWrap = $('tvNoticeTextWrap');
    const posterWrap = $('tvPosterWrap');
    const posterImg = $('tvPosterImg');
    const videoWrap = $('tvVideoWrap');
    const videoEl = $('tvVideoPlayer');
    const audioHero = $('tvAudioHero');
    const audioBar = $('tvAudioBar');
    const audioEl = $('tvAudioPlayer');

    const renderKey = [
      display.activeNoticeId,
      display.updatedAt,
      display.isCleared,
      display.mediaType || '',
      display.posterUrl || '',
      display.videoUrl || '',
      display.audioUrl || '',
      Boolean(display.mediaMuted),
    ].join('|');

    const changed = lastRenderKey && lastRenderKey !== renderKey;
    if (lastRenderKey === renderKey) return;
    lastRenderKey = renderKey;

    stage.classList.remove('media-mode', 'standby');
    bodyEl.classList.remove('hero-media-stage', 'media-only');

    if (display.isCleared) {
      stage.classList.add('standby');
      textWrap.classList.remove('hidden');
      stopAndResetMedia();
      posterImg.src = '';

      $('tvCategoryBadge').textContent = 'STANDBY';
      $('tvPriorityBadge').classList.add('hidden');
      $('tvNoticeDate').textContent = '';
      $('tvNoticeTitle').textContent = 'No Active Notice';
      $('tvNoticeDescription').textContent =
        'Publish a notice from the Admin app to display it here.';
      $('tvUpdatedMeta').textContent = `Updated ${formatTime(display.updatedAt)}`;
    } else {
      const catLabels = {
        general: 'GENERAL',
        exam: 'EXAM',
        announcement: 'ANNOUNCEMENT',
        event: 'EVENT',
      };
      $('tvCategoryBadge').textContent =
        catLabels[display.category] || String(display.category || 'NOTICE').toUpperCase();

      const prioBadge = $('tvPriorityBadge');
      if (display.priority === 'urgent' || display.priority === 'important') {
        prioBadge.textContent = display.priority.toUpperCase();
        prioBadge.className = `tv-prio-badge ${display.priority}`;
      } else {
        prioBadge.className = 'tv-prio-badge hidden';
      }

      $('tvNoticeDate').textContent = display.noticeDate || '';
      $('tvNoticeTitle').textContent = display.title || 'Notice';
      const desc = (display.description || '').trim();
      $('tvNoticeDescription').textContent = desc;
      $('tvUpdatedMeta').textContent = `Updated ${formatTime(display.updatedAt)}`;

      const hasVideo = Boolean(display.videoUrl);
      const hasPoster = !hasVideo && Boolean(display.posterUrl);
      const hasAudio = Boolean(display.audioUrl);

      if (hasVideo) {
        posterImg.src = '';
        posterWrap.classList.add('hidden');
        audioHero.classList.add('hidden');
        stage.classList.add('media-mode');
        bodyEl.classList.add('hero-media-stage');
        videoWrap.classList.remove('hidden');

        const shouldMuteVideo =
          userSoundPref === 'muted' || (Boolean(display.mediaMuted) && userSoundPref !== 'on');
        if (videoEl.getAttribute('src') !== display.videoUrl) {
          videoEl.defaultMuted = true;
          videoEl.muted = true;
          videoEl.setAttribute('muted', '');
          videoEl.setAttribute('src', display.videoUrl);
          videoEl.load();
        }
        tryPlayElement(videoEl, shouldMuteVideo);

        if (desc) {
          textWrap.classList.remove('hidden');
        } else {
          textWrap.classList.add('hidden');
          bodyEl.classList.add('media-only');
        }
      } else if (hasPoster) {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoWrap.classList.add('hidden');
        audioHero.classList.add('hidden');
        stage.classList.add('media-mode');
        bodyEl.classList.add('hero-media-stage');

        posterImg.src = display.posterUrl;
        posterWrap.classList.remove('hidden');
        if (desc) {
          textWrap.classList.remove('hidden');
        } else {
          textWrap.classList.add('hidden');
          bodyEl.classList.add('media-only');
        }
      } else if (hasAudio) {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoWrap.classList.add('hidden');
        posterImg.src = '';
        posterWrap.classList.add('hidden');
        bodyEl.classList.add('hero-media-stage');
        audioHero.classList.remove('hidden');
        if (desc) {
          textWrap.classList.remove('hidden');
        } else {
          textWrap.classList.add('hidden');
          bodyEl.classList.add('media-only');
        }
      } else {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoWrap.classList.add('hidden');
        posterImg.src = '';
        posterWrap.classList.add('hidden');
        audioHero.classList.add('hidden');
        textWrap.classList.remove('hidden');
      }

      if (hasAudio) {
        audioBar.classList.remove('hidden');
        if (audioEl.getAttribute('src') !== display.audioUrl) {
          audioEl.setAttribute('src', display.audioUrl);
          audioEl.load();
        }
        tryPlayElement(audioEl, userSoundPref === 'muted');
      } else {
        audioEl.pause();
        audioEl.removeAttribute('src');
        audioEl.load();
        audioBar.classList.add('hidden');
      }
    }

    if (changed) {
      stage.classList.remove('flash-update');
      void stage.offsetWidth;
      stage.classList.add('flash-update');
    }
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

  function renderAnnouncements(notices, activeId = null) {
    const important = notices
      .filter((n) => n && (!activeId || n.id !== activeId) && isNoticePinned(n))
      .sort((a, b) => {
        const aPin = a.isPinned === true ? 1 : 0;
        const bPin = b.isPinned === true ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
      })
      .slice(0, 4);

    $('tvAsideCount').textContent = String(important.length);
    const container = $('tvAnnouncementsList');
    if (!important.length) {
      container.innerHTML = '<p class="tv-ann-empty">No other pinned notices</p>';
      return;
    }

    container.innerHTML = important
      .map((item) => {
        const cls = [
          'tv-ann-card',
          item.priority === 'urgent' ? 'urgent' : '',
          item.category === 'exam' ? 'exam' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `
      <article class="${cls}">
        <div class="tv-ann-top">
          <span class="tv-ann-pill">${escapeHtml(String(item.category || 'general').toUpperCase())}</span>
          <span class="tv-ann-date">${escapeHtml(item.noticeDate || '')}</span>
        </div>
        <h4>${escapeHtml(item.title)}</h4>
        ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}
      </article>`;
      })
      .join('');
  }

  function renderTicker(settings, notices) {
    const parts = [];
    const customBanner = String(settings?.scrollingBanner || '').trim();
    if (customBanner && !/powered by ai voice assistant/i.test(customBanner)) {
      parts.push(customBanner);
    }
    notices.slice(0, 4).forEach((n) => {
      parts.push(`${n.title}`);
    });
    const nextText = parts.join('     •     ');
    const wrap = $('tvTickerWrap');
    if (!nextText) {
      wrap.classList.add('hidden');
      lastTickerText = '';
      return;
    }
    wrap.classList.remove('hidden');
    if (nextText !== lastTickerText) {
      lastTickerText = nextText;
      $('tvTickerText').textContent = nextText;
    }
  }

  function formatTime(iso) {
    if (!iso) return 'Just now';
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
