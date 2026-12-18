(() => {
  'use strict';

  const MESSAGE_TAG = 'ytresume';
  const MIN_POSITION_SEC = 5;
  const LAST_SAVE_MAX_AGE_MS = 10000;
  const MAX_DRIFT_FROM_LAST_SAVE_SEC = 15;

  let lastSave = null;

  const storageKey = (videoId) => 'v:' + videoId;

  const isFinished = (position, duration) => duration - position < Math.min(20, duration * 0.1);

  const isAdPlaying = (player) =>
    player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');

  function isExtensionContextAlive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }

  async function loadPosition(videoId) {
    const key = storageKey(videoId);
    const stored = await chrome.storage.local.get(key);
    return stored[key]?.t ?? null;
  }

  function storePosition(videoId, position, duration) {
    return chrome.storage.local.set({
      [storageKey(videoId)]: { t: position, d: duration, ts: Date.now() },
    });
  }

  function forgetPosition(videoId) {
    return chrome.storage.local.remove(storageKey(videoId));
  }

  function sendSavedPosition(videoId, position) {
    window.postMessage(
      { source: MESSAGE_TAG, dir: 'toPage', type: 'saved', id: videoId, t: position },
      location.origin,
    );
  }

  async function handlePageMessage({ type, id: videoId, t: position, d: duration }) {
    switch (type) {
      case 'get':
        sendSavedPosition(videoId, await loadPosition(videoId));
        break;
      case 'save':
        if (typeof position !== 'number' || typeof duration !== 'number') return;
        lastSave = { videoId, position, duration, savedAt: Date.now() };
        await storePosition(videoId, position, duration);
        break;
      case 'finish':
        lastSave = null;
        await forgetPosition(videoId);
        break;
    }
  }

  async function ignoreInvalidatedContext(action) {
    if (!isExtensionContextAlive()) return;
    try {
      await action();
    } catch (error) {
      if (isExtensionContextAlive()) console.error('[YouTube Resume]', error);
    }
  }

  function storeFinalPosition() {
    if (!lastSave || Date.now() - lastSave.savedAt > LAST_SAVE_MAX_AGE_MS) return;

    const video = document.querySelector('#movie_player video, .html5-video-player video');
    const player = video?.closest('.html5-video-player');
    if (!video || (player && isAdPlaying(player))) return;

    const position = video.currentTime;
    const isSameVideoTimeline =
      Math.abs(position - lastSave.position) <= MAX_DRIFT_FROM_LAST_SAVE_SEC;
    if (!isSameVideoTimeline || position < MIN_POSITION_SEC) return;
    if (isFinished(position, lastSave.duration)) return;

    ignoreInvalidatedContext(() => storePosition(lastSave.videoId, position, lastSave.duration));
  }

  window.addEventListener('message', ({ source, data }) => {
    const isFromPageScript =
      source === window && data?.source === MESSAGE_TAG && data.dir === 'toBridge';
    if (!isFromPageScript || typeof data.id !== 'string') return;
    ignoreInvalidatedContext(() => handlePageMessage(data));
  });

  window.addEventListener('pagehide', storeFinalPosition);
})();
