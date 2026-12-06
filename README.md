# Arc Player

Arc plays direct video, compatible HLS streams, and YouTube videos. Its playlist stores links, folders, playback positions, and saved AI notes in the current browser. It does not copy media into GitHub or automatically sync edits between devices.

The classes that ship with the site are in `src/data/defaultLibrary.json` (the same Arc library backup that Playlist export writes). A browser with no saved library loads that file, so the classes and folders are there on a first visit, including incognito. A browser that already has a library keeps it, and also receives bundled classes it does not already have and has not removed. To add or change a shipped class, edit that file (or replace it with a new export) and redeploy. Playback positions in the file are not copied onto other browsers.

## Run locally

Use Node.js 24 and run `npm ci` followed by `npm run dev`.

## GitHub Pages

Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The Pages workflow builds and publishes `dist` from `main`. The site uses relative asset URLs so it can run below the repository path.

To move a playlist from localhost or another browser, open **Playlist → Export backup** in the old instance, then choose **Import backup** on the new site. Keep your backup private because it can contain saved lesson URLs and study notes. Existing entries with matching IDs are kept on import.

The local Google HLS relay and FFmpeg export need the Node server. GitHub Pages is static. On Pages, HLS hosts must allow browser playback directly. A signed YouTube link opens in the official player when its id is the recoverable video id. A `videoplayback` link whose id starts with `o-` is only a stream id, so Arc can't map it. Video-only itags such as 137 have no audio until you paste the watch link.

## AI video analysis

Open **AI video analysis** under a video, enter your own [Gemini API key](https://aistudio.google.com/apikey), choose a language, and click **Analyze with Gemini**. The app remembers the key in browser memory until you reload. It is not included in backups or deployment files. The video URL, captions, or selected clip is sent directly to Google's Gemini API when you request analysis and uses your Google quota.

Gemini can analyze supported public YouTube videos from the link. For restricted YouTube videos and other sources, add captions or a local video file up to 512 MiB. Larger files are temporarily uploaded to Gemini so they can be processed. Captions alone cannot verify on-screen actions. Generated notes are saved to the selected video, and timestamps can seek the player when they refer to the full video.

If a signed Google Video link is silent, paste the YouTube watch or share link under the player. Arc keeps that entry's folder, name, progress, and notes, and honors a `t=` or `start` time.
