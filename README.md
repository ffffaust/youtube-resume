# YouTube Resume

A Chrome extension that remembers where you stopped in each YouTube video and resumes playback from that position
after you reload the tab, reopen the video, or restart the browser.

## Installation

1. Download the project: **Code → Download ZIP** and unpack it, or clone the repository. Don't delete or move the folder
   afterwards: Chrome loads the extension directly from it.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (the toggle in the top right corner).
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Reload any YouTube tabs that are already open (the extension starts working in them only after a reload).

After editing the files, click ⟳ on the extension's card in `chrome://extensions` and reload your YouTube tabs.

## How it works

| File | Role |
|---|---|
| `page.js` | Runs in the page context and tracks the video through the player API (`getVideoData`, `getCurrentTime`, `seekTo`). |
| `bridge.js` | Content script: stores positions in `chrome.storage.local` and saves the latest position when the tab closes. |
| `background.js` | On browser startup, removes entries older than 180 days and keeps at most 3000 videos. |

There is no UI: the extension works silently. To turn it off, use its toggle in `chrome://extensions`.

Rules:
- the position is saved every 2 seconds, immediately on pause, and when you leave the tab;
- nothing is saved or restored while an ad is playing;
- the position of a finished video (the last ~20 seconds) is forgotten, so next time it starts from the beginning;
- live streams, Shorts, and hover previews are ignored;
- a link with a timestamp (`&t=…`) is respected the first time you open it; when you reload the same tab,
  your own position is restored;
- it only seeks forward: if the player is already past the saved position, it is left alone.

## Limitations

- If you leave the video page while the video keeps playing in the miniplayer, the position is not saved during that time.
- The extension relies on YouTube's internal player API; if YouTube changes it, `page.js` may need an update.
