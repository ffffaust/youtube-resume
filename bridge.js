// Изолированный content script: связывает page.js с chrome.storage.local.
(() => {
  'use strict';
  const TAG = 'ytresume';
  const MIN_POS = 5;
  const key = (id) => 'v:' + id;
  const isFinished = (t, d) => d - t < Math.min(20, d * 0.1);

  let last = null; // последнее сохранение от page.js: {id, t, d, at}

  // После перезагрузки расширения старые content scripts теряют доступ к chrome.*
  const alive = () => {
    try { return !!chrome.runtime?.id; } catch { return false; }
  };

  const toPage = (msg) => window.postMessage({ source: TAG, dir: 'toPage', ...msg }, location.origin);

  function store(id, t, d) {
    if (!alive()) return;
    try {
      chrome.storage.local.set({ [key(id)]: { t, d, ts: Date.now() } });
    } catch { /* контекст расширения недоступен */ }
  }

  window.addEventListener('message', async (e) => {
    if (e.source !== window) return;
    const m = e.data;
    if (!m || m.source !== TAG || m.dir !== 'toBridge' || typeof m.id !== 'string') return;
    if (!alive()) return;

    try {
      switch (m.type) {
        case 'get': {
          const r = await chrome.storage.local.get(key(m.id));
          toPage({ type: 'saved', id: m.id, t: r[key(m.id)]?.t ?? null });
          break;
        }
        case 'save': {
          if (typeof m.t !== 'number' || typeof m.d !== 'number') return;
          last = { id: m.id, t: m.t, d: m.d, at: Date.now() };
          store(m.id, m.t, m.d);
          break;
        }
        case 'finish': {
          last = null;
          await chrome.storage.local.remove(key(m.id));
          break;
        }
      }
    } catch { /* контекст расширения недоступен */ }
  });

  // При закрытии/перезагрузке вкладки дописываем самую свежую позицию прямо из <video>.
  window.addEventListener('pagehide', () => {
    if (!last || Date.now() - last.at > 10000) return;
    const v = document.querySelector('#movie_player video, .html5-video-player video');
    if (!v) return;
    const player = v.closest('.html5-video-player');
    if (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) return;
    const t = v.currentTime;
    // Защита от мусора: позиция должна быть близка к последней известной.
    if (!(t >= MIN_POS) || Math.abs(t - last.t) > 15 || isFinished(t, last.d)) return;
    store(last.id, t, last.d);
  });
})();
