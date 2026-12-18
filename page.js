(() => {
  'use strict';

  if (window.__ytResumeLoaded) return;
  window.__ytResumeLoaded = true;

  const MESSAGE_TAG = 'ytresume';
  const POLL_INTERVAL_MS = 500;
  const SAVE_INTERVAL_MS = 2000;
  const BRIDGE_TIMEOUT_MS = 3000;
  const RESTORE_SETTLE_MS = 1500;
  const MIN_POSITION_SEC = 5;
  const MIN_SAVE_DELTA_SEC = 0.5;
  const RESTORE_TOLERANCE_SEC = 3;
  const MAX_SEEK_ATTEMPTS = 4;
  const PlayerState = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 };
  const STARTED_STATES = [PlayerState.PLAYING, PlayerState.PAUSED, PlayerState.BUFFERING];

  let session = null;

  const isFinished = (position, duration) => duration - position < Math.min(20, duration * 0.1);

  const isAdPlaying = (player) =>
    player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');

  const isVideoPage = () =>
    location.pathname === '/watch' || /^\/(embed|live)\//.test(location.pathname);

  const sendToBridge = (message) =>
    window.postMessage({ source: MESSAGE_TAG, dir: 'toBridge', ...message }, location.origin);

  function findPlayer() {
    const player =
      document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    return typeof player?.getVideoData === 'function' ? player : null;
  }

  function hasPlayerCaughtUpWithUrl(playerVideoId) {
    if (location.pathname !== '/watch') return true;
    return new URLSearchParams(location.search).get('v') === playerVideoId;
  }

  function getTimestampFromUrl() {
    const query = new URLSearchParams(location.search);
    const hashTimestamp = location.hash.match(/[#&]t=([^&]+)/)?.[1];
    return query.get('t') ?? query.get('start') ?? query.get('time_continue') ?? hashTimestamp ?? null;
  }

  function isFirstOpenOfTimestampedLink(videoId) {
    const timestamp = getTimestampFromUrl();
    if (timestamp === null) return false;

    const openedLinkKey = `${MESSAGE_TAG}:seen:${videoId}:${timestamp}`;
    try {
      if (sessionStorage.getItem(openedLinkKey)) return false;
      sessionStorage.setItem(openedLinkKey, '1');
    } catch {
      return true;
    }
    return true;
  }

  function startSession(videoId) {
    session = {
      videoId,
      startedAt: Date.now(),
      isAwaitingSavedPosition: true,
      savedPosition: null,
      shouldKeepUrlTimestamp: isFirstOpenOfTimestampedLink(videoId),
      isRestoreDone: false,
      seekAttempts: 0,
      reachedSavedPositionAt: null,
      isFinishReported: false,
      lastSavedAt: 0,
      lastSavedPosition: -1,
      lastPlayerState: null,
    };
    sendToBridge({ type: 'get', id: videoId });
  }

  function receiveSavedPosition({ id: videoId, t: position }) {
    if (session?.videoId !== videoId || !session.isAwaitingSavedPosition) return;
    session.isAwaitingSavedPosition = false;
    if (typeof position === 'number' && position >= MIN_POSITION_SEC) {
      session.savedPosition = position;
    }
  }

  function continueRestoring(player, { position, playerState }) {
    if (session.isAwaitingSavedPosition) {
      if (Date.now() - session.startedAt < BRIDGE_TIMEOUT_MS) return;
      session.isAwaitingSavedPosition = false;
    }

    if (session.savedPosition === null || session.shouldKeepUrlTimestamp) {
      session.isRestoreDone = true;
      return;
    }

    if (!STARTED_STATES.includes(playerState)) return;

    const hasReachedSavedPosition = position >= session.savedPosition - RESTORE_TOLERANCE_SEC;
    if (hasReachedSavedPosition) {
      session.reachedSavedPositionAt ??= Date.now();
      session.isRestoreDone = Date.now() - session.reachedSavedPositionAt > RESTORE_SETTLE_MS;
      return;
    }

    session.reachedSavedPositionAt = null;
    if (session.seekAttempts >= MAX_SEEK_ATTEMPTS) {
      session.isRestoreDone = true;
      return;
    }
    session.seekAttempts++;
    player.seekTo(session.savedPosition, true);
  }

  function reportFinishOnce() {
    if (session.isFinishReported) return;
    session.isFinishReported = true;
    sendToBridge({ type: 'finish', id: session.videoId });
  }

  function trackProgress({ position, duration, playerState }, { saveImmediately }) {
    const wasJustPaused =
      playerState === PlayerState.PAUSED && session.lastPlayerState !== PlayerState.PAUSED;
    session.lastPlayerState = playerState;

    if (playerState === PlayerState.ENDED || isFinished(position, duration)) {
      reportFinishOnce();
      return;
    }
    session.isFinishReported = false;

    if (position < MIN_POSITION_SEC) return;

    const isPeriodicSaveDue =
      Date.now() - session.lastSavedAt >= SAVE_INTERVAL_MS &&
      Math.abs(position - session.lastSavedPosition) >= MIN_SAVE_DELTA_SEC;
    if (!isPeriodicSaveDue && !wasJustPaused && !saveImmediately) return;

    session.lastSavedAt = Date.now();
    session.lastSavedPosition = position;
    sendToBridge({ type: 'save', id: session.videoId, t: position, d: duration });
  }

  function pollPlayer({ saveImmediately = false } = {}) {
    const player = findPlayer();
    if (!player || !isVideoPage()) {
      session = null;
      return;
    }
    if (isAdPlaying(player)) return;

    const { video_id: videoId, isLive } = player.getVideoData() ?? {};
    if (!videoId) return;
    if (!hasPlayerCaughtUpWithUrl(videoId)) {
      session = null;
      return;
    }
    if (isLive) return;

    const playback = {
      position: player.getCurrentTime(),
      duration: player.getDuration(),
      playerState: player.getPlayerState(),
    };
    const hasKnownDuration = playback.duration > 0 && Number.isFinite(playback.duration);
    if (!hasKnownDuration) return;

    if (session?.videoId !== videoId) {
      startSession(videoId);
    } else if (!session.isRestoreDone) {
      continueRestoring(player, playback);
    } else {
      trackProgress(playback, { saveImmediately });
    }
  }

  window.addEventListener('message', ({ source, data }) => {
    const isFromBridge = source === window && data?.source === MESSAGE_TAG && data.dir === 'toPage';
    if (isFromBridge && data.type === 'saved') receiveSavedPosition(data);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pollPlayer({ saveImmediately: true });
  });

  setInterval(pollPlayer, POLL_INTERVAL_MS);
})();
