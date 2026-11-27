(() => {
  const $ = (id) => document.getElementById(id);
  let lastRenderKey = '';
  let lastTickerText = '';
  let ws = null;
  let idleTimer = null;

  function init() {
    startClock();
    setupFullscreen();
    setupIdleCursorHide();
    setupImageFallbacks();
    fetchBootstrap();
    connectWebSocket();
    setInterval(fetchBootstrap, 30000);
  }

  function setupImageFallbacks() {
    $('tvLogo').addEventListener('error', () => {
      $('tvLogo').src = '/assets/college-logo.svg';
    });
    $('tvPosterImg').addEventListener('error', () => {
      $('tvPosterWrap').classList.add('hidden');
      $('tvNoticeBody').classList.remove('with-poster', 'poster-only');
    });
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
        weekday: 'long',
        year: 'numeric',
        month: 'long',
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
      setSyncStatus(false, 'Reconnecting');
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
      renderAnnouncements(data.notices);
      renderTicker(data.settings, data.notices);
    }
  }

  function renderSettings(settings) {
    $('tvCollegeName').textContent = settings.collegeName || 'College Digital Notice Board';
    $('tvCollegeSubtitle').textContent =
      settings.collegeSubtitle || 'Digital Notice Board';
    $('tvLogo').src = settings.logoUrl || '/assets/college-logo.svg';

    const speed = Math.max(20, Number(settings.tickerSpeedSec || 42));
    document.documentElement.style.setProperty('--ticker-speed', `${speed}s`);
  }

  function renderActiveNotice(display) {
    const stage = $('tvNoticeStage');
    const bodyEl = $('tvNoticeBody');
    const textWrap = $('tvNoticeTextWrap');
    const posterWrap = $('tvPosterWrap');
    const posterImg = $('tvPosterImg');

    const renderKey = `${display.activeNoticeId}-${display.updatedAt}-${display.isCleared}-${display.posterUrl || ''}`;
    const changed = lastRenderKey && lastRenderKey !== renderKey;
    lastRenderKey = renderKey;

    if (display.isCleared) {
      stage.classList.add('standby');
      bodyEl.classList.remove('with-poster', 'poster-only');
      textWrap.classList.remove('hidden');
      posterWrap.classList.add('hidden');
      posterImg.src = '';

      $('tvCategoryBadge').textContent = 'DISPLAY CLEARED';
      $('tvPriorityBadge').classList.add('hidden');
      $('tvNoticeDate').textContent = `Cleared: ${formatTime(display.updatedAt)}`;
      $('tvNoticeTitle').textContent = 'No Active Notice Currently Displayed';
      $('tvNoticeDescription').textContent =
        'New announcements published by the college administration will appear here automatically.';
      $('tvUpdatedMeta').textContent = `Updated ${formatTime(display.updatedAt)}`;
    } else {
      stage.classList.remove('standby');
      const catLabels = {
        general: 'GENERAL NOTICE',
        exam: 'EXAMINATION TIMETABLE',
        announcement: 'COLLEGE ANNOUNCEMENT',
        event: 'CAMPUS EVENT',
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

      $('tvNoticeDate').textContent = display.noticeDate ? `Date: ${display.noticeDate}` : 'Today';
      $('tvNoticeTitle').textContent = display.title || 'Notice';
      const desc = (display.description || '').trim();
      $('tvNoticeDescription').textContent = desc;
      $('tvUpdatedMeta').textContent = `Last updated at ${formatTime(display.updatedAt)}`;

      if (display.posterUrl) {
        posterImg.src = display.posterUrl;
        posterWrap.classList.remove('hidden');
        if (desc) {
          textWrap.classList.remove('hidden');
          bodyEl.classList.add('with-poster');
          bodyEl.classList.remove('poster-only');
        } else {
          textWrap.classList.add('hidden');
          bodyEl.classList.remove('with-poster');
          bodyEl.classList.add('poster-only');
        }
      } else {
        posterImg.src = '';
        posterWrap.classList.add('hidden');
        textWrap.classList.remove('hidden');
        bodyEl.classList.remove('with-poster', 'poster-only');
      }
    }

    if (changed) {
      stage.classList.remove('flash-update');
      void stage.offsetWidth;
      stage.classList.add('flash-update');
    }
  }

  function renderAnnouncements(notices) {
    const important = notices
      .filter(
        (n) =>
          n.isAnnouncement ||
          n.category === 'announcement' ||
          n.category === 'exam' ||
          n.priority === 'important' ||
          n.priority === 'urgent'
      )
      .slice(0, 3);

    const container = $('tvAnnouncementsList');
    if (!important.length) {
      container.innerHTML = '<p class="tv-ann-empty">No important announcements at this time.</p>';
      return;
    }

    container.innerHTML = important
      .map(
        (item) => `
      <article class="tv-ann-card ${item.priority === 'urgent' ? 'urgent' : ''}">
        <div>
          <div class="tv-ann-top">
            <span class="tv-ann-pill">${escapeHtml(item.category.toUpperCase())}</span>
            <span class="tv-ann-date">${escapeHtml(item.noticeDate || '')}</span>
          </div>
          <h4>${escapeHtml(item.title)}</h4>
        </div>
        <p>${escapeHtml(item.description)}</p>
      </article>`
      )
      .join('');
  }

  function renderTicker(settings, notices) {
    const parts = [];
    if (settings?.scrollingBanner) parts.push(settings.scrollingBanner);
    notices.slice(0, 3).forEach((n) => {
      parts.push(`[${n.category.toUpperCase()}] ${n.title}`);
    });
    const nextText = parts.join('     •     ');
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
