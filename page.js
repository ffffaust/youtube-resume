// Выполняется в контексте страницы (world: MAIN), чтобы иметь доступ к API плеера YouTube.
// Хранилище недоступно отсюда — общаемся с bridge.js через window.postMessage.
(() => {
  'use strict';
  if (window.__ytResumeLoaded) return;
  window.__ytResumeLoaded = true;

  const TAG = 'ytresume';
  const TICK_MS = 500;          // частота опроса плеера
  const SAVE_EVERY_MS = 2000;   // как часто сохранять во время воспроизведения
  const MIN_POS = 5;            // не сохраняем первые секунды
  const BRIDGE_TIMEOUT_MS = 3000;
  const MAX_SEEK_ATTEMPTS = 4;

  // Видео считается досмотренным, если до конца осталось меньше 20 с (или 10% для коротких).
  const isFinished = (t, d) => d - t < Math.min(20, d * 0.1);

  let cur = null;        // состояние текущего видео
  let lastSentAt = 0;
  let lastSentT = -1;
  let lastState = null;
  let forceSave = false;

  const post = (msg) => window.postMessage({ source: TAG, dir: 'toBridge', ...msg }, location.origin);

  // Ответ bridge.js с сохранённой позицией.
  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const m = e.data;
    if (!m || m.source !== TAG || m.dir !== 'toPage' || m.type !== 'saved') return;
    if (!cur || cur.id !== m.id || !cur.pending) return;
    cur.pending = false;
    cur.target = typeof m.t === 'number' && m.t >= MIN_POS ? m.t : null;
  });

  function pathOk() {
    const p = location.pathname;
    return p === '/watch' || p.startsWith('/embed/') || p.startsWith('/live/');
  }

  function urlVideoId() {
    const u = new URL(location.href);
    if (u.pathname === '/watch') return u.searchParams.get('v');
    const m = u.pathname.match(/^\/(?:embed|live)\/([\w-]{11})/);
    return m ? m[1] : null;
  }

  function getPlayer() {
    const p = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    return p && typeof p.getVideoData === 'function' ? p : null;
  }

  function isAd(player) {
    return player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
  }

  // Явный таймкод в ссылке (&t=, &start=, #t=) уважаем — но только при первом открытии.
  // При перезагрузке той же вкладки (sessionStorage помнит) восстанавливаем свою позицию.
  function isExplicitStart(id) {
    const u = new URL(location.href);
    const hashT = (u.hash.match(/[#&]t=([^&]+)/) || [])[1];
    const t = u.searchParams.get('t') ?? u.searchParams.get('start') ?? u.searchParams.get('time_continue') ?? hashT;
    if (t == null) return false;
    const key = `${TAG}:seen:${id}:${t}`;
    try {
      if (sessionStorage.getItem(key)) return false;
      sessionStorage.setItem(key, '1');
    } catch { /* storage недоступен — считаем таймкод явным */ }
    return true;
  }

  function restoreStep(player, t, state) {
    if (cur.pending) {
      if (Date.now() - cur.requestedAt < BRIDGE_TIMEOUT_MS) return;
      cur.pending = false; // bridge не ответил — работаем без восстановления
    }
    if (cur.target == null || cur.explicit) {
      cur.restored = true;
      return;
    }
    // Ждём, пока плеер реально начнёт воспроизведение (или будет на паузе после старта).
    if (![1, 2, 3].includes(state)) return;

    // Перематываем только вперёд: если плеер уже дальше (например, мини-плеер), не трогаем.
    if (t >= cur.target - 3) {
      if (!cur.okSince) cur.okSince = Date.now();
      else if (Date.now() - cur.okSince > 1500) cur.restored = true; // позиция «устоялась»
      return;
    }
    cur.okSince = 0;
    if (cur.attempts >= MAX_SEEK_ATTEMPTS) {
      cur.restored = true;
      return;
    }
    cur.attempts++;
    player.seekTo(cur.target, true);
  }

  function tick() {
    const player = getPlayer();
    if (!player || !pathOk()) {
      cur = null;
      return;
    }
    if (isAd(player)) return;

    let data;
    try { data = player.getVideoData(); } catch { return; }
    const id = data && data.video_id;
    if (!id) return;

    // При SPA-переходе URL меняется раньше плеера — ждём, пока они совпадут.
    if (location.pathname === '/watch' && urlVideoId() !== id) {
      cur = null;
      return;
    }
    if (data.isLive) return;

    const d = player.getDuration();
    const t = player.getCurrentTime();
    const state = player.getPlayerState(); // -1 не начато, 0 конец, 1 играет, 2 пауза, 3 буфер, 5 готово
    if (!(d > 0) || !isFinite(d)) return;

    if (!cur || cur.id !== id) {
      cur = {
        id,
        pending: true,
        requestedAt: Date.now(),
        target: null,
        attempts: 0,
        okSince: 0,
        restored: false,
        finished: false,
        explicit: isExplicitStart(id),
      };
      lastSentAt = 0;
      lastSentT = -1;
      lastState = null;
      post({ type: 'get', id });
      return;
    }

    if (!cur.restored) {
      restoreStep(player, t, state);
      return;
    }

    if (state === 0 || isFinished(t, d)) {
      if (!cur.finished) {
        cur.finished = true;
        post({ type: 'finish', id });
      }
      lastState = state;
      return;
    }
    cur.finished = false;

    const now = Date.now();
    const justPaused = state === 2 && lastState !== 2;
    lastState = state;
    if (t < MIN_POS) return;

    const due = now - lastSentAt >= SAVE_EVERY_MS && Math.abs(t - lastSentT) >= 0.5;
    if (due || justPaused || forceSave) {
      forceSave = false;
      lastSentAt = now;
      lastSentT = t;
      post({ type: 'save', id, t, d });
    }
  }

  setInterval(tick, TICK_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      forceSave = true;
      tick();
    }
  });
})();
