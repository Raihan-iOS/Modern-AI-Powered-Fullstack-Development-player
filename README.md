# Arc Player

Arc plays direct video, compatible HLS streams, and YouTube videos. Its playlist stores links, folders, playback positions, and saved AI notes in the current browser. It does not copy media into GitHub or automatically sync edits between devices.

The classes that ship with the site are in `src/data/defaultLibrary.json` (the same Arc library backup that Playlist export writes). A browser with no saved library loads that file, so the classes and folders are there on a first visit, including incognito. A browser that already has a library keeps it, and also receives bundled classes it does not already have and has not removed. To add or change a shipped class, edit that file (or replace it with a new export) and redeploy. Playback positions in the file are not copied onto other browsers.

## Run locally

Use Node.js 24 and run `npm ci` followed by `npm run dev`.

## GitHub Pages

Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The Pages workflow builds and publishes `dist` from `main`. The site uses relative asset URLs so it can run below the repository path.

To move a playlist from localhost or another browser, open **Playlist → Export backup** in the old instance, then choose **Import backup** on the new site. Keep your backup private because it can contain saved lesson URLs and study notes. Existing entries with matching IDs are kept on import.

The local Google HLS relay and FFmpeg export need the Node server. GitHub Pages is static. On Pages, HLS hosts must allow browser playback directly. A signed YouTube link opens in the official player when its id is the recoverable video id. A `videoplayback` link whose id starts with `o-` is only a stream id, so Arc can't map it. Video-only itags such as 137 have no audio until you paste the watch link.

## AI summaries and quizzes

Under a YouTube video, the **AI** section can build a study note (**Make Summary**) or an interactive quiz (**Quiz**). The prose is Bangla. Code and technical terms stay in English. A timestamp seeks the player, and each code block has a copy button.

A prepared class in `src/data/tutorials.json` (schema version 2, with `codeSource: "frames"`) opens immediately and is preferred over the worker, because those notes were built from screenshots and include the on-screen code. The Class 04 entry that ships today is the older short note. It is only an offline fallback: when `VITE_AI_API_URL` is set, **Make Summary** asks the worker instead. The Pages site still builds if that URL is missing, and the short note still opens.

The worker in `server/` reads captions (including Bangla auto-captions) and asks Gemini for a section-by-section note plus a list of every code block it can justify. It does **not** send the YouTube video. These classes are unlisted, and Gemini returns 403 for an unlisted watch URL. The note is marked as transcript-only, and the panel says on-screen code could not be read. Set `GEMINI_VIDEO_INPUT` to `true` in `server/wrangler.toml` only for a public video; the worker then sends the watch URL at low media resolution, in 15-minute ranges when the transcript is longer than 15 minutes, and falls back to the transcript on 403. A 503 from Gemini is retried twice with backoff, then the panel says Gemini is busy. Each video and type is cached in Workers KV under `study:v2:` and in this browser under `arc-study-cache-v2`, so a click does not generate it again. Token counts are written to the worker log. New generations stay limited to 10 per hour per IP.

The model is `gemini-3.5-flash` (`GEMINI_MODEL`). A failed call shows the model name and Gemini's reason.

### Prepare a class from screenshots

This does not upload the video. It keeps the tokens to changed frames plus the transcript.

1. Install `yt-dlp` and `ffmpeg`.
2. From the repo, with `GEMINI_API_KEY` set:

```bash
npm run prepare-tutorial -- GD07TrnIS0c --dry-run
npm run prepare-tutorial -- GD07TrnIS0c
```

`--dry-run` downloads the video (up to 720p), takes one frame every 15 seconds plus scene changes, drops near-duplicate frames with a perceptual hash, and prints the kept frame count and a token estimate. Scene extraction uses variable frame rate so ffmpeg does not duplicate each cut to the source fps, then keeps scene frames at least 2 seconds apart and at most 400 of them. It does not call Gemini. The real run sends those frames in batches of 8 at low resolution (about 280 tokens each on Gemini 3), asks for the code verbatim, then writes the summary and quiz with the same schema as the worker. It prints estimated and actual `usageMetadata` totals and updates `src/data/tutorials.json`. Commit that file and redeploy Pages. `--interval=15` can be 10 to 20.

A two-hour class stays one transcript call on the worker. The optional video path is several 15-minute calls and is off. The prepare script never sends the file, only the frames that changed.

### Secrets and the one variable

Add these on GitHub under **Settings → Secrets and variables → Actions**.

Secrets:

1. `GEMINI_API_KEY` — create a key at [Google AI Studio](https://aistudio.google.com/apikey). This is the free-tier Gemini key. It is stored on the worker, not in the Pages bundle.
2. `CLOUDFLARE_API_TOKEN` — an API token whose permissions are **Account → Workers Scripts → Edit** and **Account → Workers KV Storage → Edit**.
3. `CLOUDFLARE_ACCOUNT_ID` — the 32-character account id on the Cloudflare dashboard (Workers overview, or the account id in the dashboard URL).

Variable (not a secret):

4. `VITE_AI_API_URL` — the worker origin after the first deploy, with no path and no trailing slash. Example: `https://arc-player-ai.<your-subdomain>.workers.dev`.

The Pages workflow reads `VITE_AI_API_URL` at build time. If the variable is missing, the site still builds and the AI section explains that generation is not configured.

### One-time setup

1. Create the Gemini key and the Cloudflare token, and copy the account id.
2. Add the three secrets above. You do not create the KV namespace by hand. The deploy script finds or creates a namespace titled `arc-player-study` and binds it as `STUDY_CACHE`.
3. Push to `main`, or run **Actions → Deploy AI worker → Run workflow**. If the secrets are absent, that workflow skips and Pages is left as it is. The worker log prints the `workers.dev` URL.
4. Put that URL in the `VITE_AI_API_URL` variable.
5. Run **Actions → Deploy Arc to GitHub Pages** so the site is rebuilt with the URL. Changing the variable does nothing until Pages is built again.

The worker allows `https://raihan-ios.github.io` plus local `http://localhost` and `http://127.0.0.1`. Set the worker variable `ALLOWED_ORIGINS` (comma-separated) if you add another origin. New generations are limited to 10 per hour per IP. A saved result does not count.

To try the worker on your machine, put `GEMINI_API_KEY=...` in `server/.dev.vars` (this file stays untracked) and run `npx wrangler dev --config server/wrangler.toml`. Point the Vite app at it with `VITE_AI_API_URL=http://127.0.0.1:8787` in `.env.local`, then run `npm run dev`.

## AI video analysis

This panel is separate from the summaries and quizzes above. Open **AI video analysis** under a video, enter your own [Gemini API key](https://aistudio.google.com/apikey), choose a language, and click **Analyze with Gemini**. The app remembers the key in browser memory until you reload. It is not included in backups or deployment files. The video URL, captions, or selected clip is sent directly to Google's Gemini API when you request analysis and uses your Google quota.

Gemini can analyze supported public YouTube videos from the link. For restricted YouTube videos and other sources, add captions or a local video file up to 512 MiB. Larger files are temporarily uploaded to Gemini so they can be processed. Captions alone cannot verify on-screen actions. Generated notes are saved to the selected video, and timestamps can seek the player when they refer to the full video.

If a signed Google Video link is silent, paste the YouTube watch or share link under the player. Arc keeps that entry's folder, name, progress, and notes, and honors a `t=` or `start` time.
