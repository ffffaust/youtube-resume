const POSITION_KEY_PREFIX = 'v:';
const MAX_AGE_DAYS = 180;
const MAX_SAVED_VIDEOS = 3000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function removeStalePositions() {
  const storedItems = await chrome.storage.local.get(null);
  const oldestAllowedTimestamp = Date.now() - MAX_AGE_DAYS * MS_PER_DAY;

  const staleKeys = Object.entries(storedItems)
    .filter(([key]) => key.startsWith(POSITION_KEY_PREFIX))
    .map(([key, { ts: savedAt = 0 }]) => ({ key, savedAt }))
    .sort((a, b) => b.savedAt - a.savedAt)
    .filter(({ savedAt }, index) => index >= MAX_SAVED_VIDEOS || savedAt < oldestAllowedTimestamp)
    .map(({ key }) => key);

  if (staleKeys.length) await chrome.storage.local.remove(staleKeys);
}

chrome.runtime.onStartup.addListener(removeStalePositions);
chrome.runtime.onInstalled.addListener(removeStalePositions);
