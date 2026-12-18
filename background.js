// Периодическая чистка хранилища: старые записи и переполнение.
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // 180 дней
const MAX_ITEMS = 3000;

async function cleanup() {
  const all = await chrome.storage.local.get(null);
  const now = Date.now();
  const entries = Object.entries(all)
    .filter(([k]) => k.startsWith('v:'))
    .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));

  const toRemove = entries
    .filter(([, v], i) => i >= MAX_ITEMS || now - (v.ts || 0) > MAX_AGE_MS)
    .map(([k]) => k);

  if (toRemove.length) await chrome.storage.local.remove(toRemove);
}

chrome.runtime.onStartup.addListener(cleanup);
chrome.runtime.onInstalled.addListener(cleanup);
