# Dev blog

## 2026-12-12 — Renamed to Sunlit, "Bookcloth" redesign, site live over HTTPS

**What changed:**
- **Website live:** lanternreader.net now serves over HTTPS (GitHub Pages, cert to 2027-03-09). Re-adding the custom domain is what kicked off the stuck certificate.
- **Why the rename:** lanternreader.com is a live app with the same name ("Lantern Reader – News & Podcasts", on iOS) and a near-identical brown and amber look. We dropped the name before launch.
- **Name choice:** a name agent vetted ~75 options (domains, App Store, Chrome Web Store, US trademark search). Kenneth picked **Sunlit**. sunlitreader.com/.app/.org were free on 2026-12-12 and are not bought yet. This is not legal trademark clearance.
- **Rename** (Codex gpt-6-sol), across the extension, server, Mac app, website and docs:
  - Lantern-metaphor copy was reworded plainly.
  - The Mac app moved to `installer/macos/Sunlit/` as `com.sunlitreader.mac`, `dist/Sunlit.app` and `dist/Sunlit-2.0.0.dmg`. It moves the old App Support folder to the new one once.
  - The server accepts `X-Sunlit` and the legacy `X-Lantern`.
  - Storage keys keep their `lantern` prefix on purpose.
- **Brand:** made with the canvas-design skill. The philosophy is "Paper Daylight", and there were two boards in `docs/design/sunlit/`. Kenneth picked **Bookcloth**:
  - colors: paper #FBF7EF, forest #1F3A2E, peach sun #F2A07B, terracotta #9C4A2A, highlight #FFE58A
  - type: Young Serif for the name only, Atkinson Hyperlegible for everything else
  - the mark is a half-sun on two lines of text
- **Redesign** (Opus) applied Bookcloth everywhere (dark forest is the default) and dropped the glow motif. It also fixed the design review's findings:
  - Dyslexic mode now adds spacing instead of tightening it.
  - New hero ("Hear any page in a voice you love."), a "Get Sunlit free" button that leads to a Get started section, and a mobile "Send the link to my computer" button.
  - Paragraphs are capped at 62ch, and light-mode buttons have edges.
  - Hint text passes AA, and the technical credits sit behind a disclosure.
  - The mini player uses 15px labels; the Library and popup polish is done.
  - The Mac menu-bar icon is a monochrome template image.
  - The palette is the same in tokens.css, site.css, Brand.swift and onpage.js.
  - Screenshots are in `docs/design/sunlit/shots/`.

**State:**
- 13 server tests pass, and every JS file passes `node --check`.
- The live :8020 server runs the new code (111 voices, both headers checked).
- Sunlit.app and the DMG are built (unsigned).

**Where we left off:** this push deploys the redesigned site. Kenneth should:
- reload the extension in Chrome
- delete the old Lantern Reader.app, which grabs port 8020 if opened

**Open / TODO:**
- Kenneth to buy sunlitreader.com. Then move the Pages domain and DNS, and rename the GitHub repo to Sunlit (URLs still point to psdwizzard/Lantern-Reader and lanternreader.net).
- Trademark attorney check on "Sunlit".
- Kyutai email: hold until the domain and repo rename are done, then update the links in `docs/kyutai-email-draft.md`.
- The LaunchAgent label is still `net.lanternreader.server` (local only).
- Kirby is offline. Evidence is pending in `.kirby/sunlit-direction-r1/` and `.kirby/sunlit-closeout-r1/`.

## 2026-12-10 — Lantern Reader: rebuild, review fixes, Mac app, website

**What changed:** Pocket Read Aloud became **Lantern Reader**, a free reading tool for people with
dyslexia. New server voice library API (upload/record/trash, 19 CC0/CC-BY starter voices, runs
without the gated cloning model), 7 languages with local MarianMT translation (opt-in downloads
only), Fable-designed popup/Settings/Voice Library/Add-a-voice wizard/Mixes, on-page sentence +
word highlighting, mini-player, ruler, Alt+click a word, Clean page, dyslexia fonts, Emerald
easter egg, settings sync via chrome.storage.sync. Renamed everywhere (repo now
psdwizzard/Lantern-Reader, new lantern icons, CREDITS.md). Mac menu-bar app + first-run setup +
DMG in `installer/macos/`. An independent Opus review found 20 bugs; all fixed (server now needs
`X-Lantern: 1` + allowed Origin, no surprise downloads, one read at a time, resume after long
pause, clipboard only on Google Docs, safe dictionary, visible error messages). Website at
`website/` with "Coming soon" app buttons, a GitHub link and a Linux/Intel-Mac call for testers,
deployed by GitHub Pages to lanternreader.net (DNS at DreamHost).
**State:** Server tests 13/13; live server smoke-tested (403 without handshake, 409 for
uninstalled language, 0.15 s first audio). Mac app tested end to end on port 8040.
**Where we left off:** Load the updated extension in real Chrome and test; then Windows installer.
**Open / TODO:** Apple Developer ID (pending 6 weeks), HF OAuth app, Chrome Web Store, Kyutai
email (send once the site is up), reel re-render with the new name, server CACHE_DIR, Kirby
imports for reel v3/v4 and the new lantern icon.

## 2026-12-07 (evening): private voice library

**What changed:** The 92 active reference clips and the personal playlists now live in a separate
PRIVATE repo, `psdwizzard/Pocket-Voices` (cloned at `~/Developer/Pocket-Voices`; copied with `cp -p`
so file mtimes, and therefore the `.safetensors` cache keys, still match). Kenneth's gitignored
`local.env` now points `VOICES_DIR` there instead of the old XTTS speakers folder. `/health`
documents `prepared_voices` in the README.
**State:** All 92/92 voices prepared from the new folder. Pocket-Read-Aloud, Pocket-Voices and the
retired XTTS-Read-Aloud README are all pushed.
**Where we left off:** Nothing in flight. Restart the server once to pick up the new `VOICES_DIR`.
**Open / TODO:** README screenshot; test run.bat on Windows; Kirby icon feedback still pending import
(service offline). The old XTTS-Read-Aloud folder still holds uncommitted prototype code and a 9 GB
`bakeoff/` (envs + HF cache) that can be deleted once nothing else is needed from it.

## 2026-12-07 (later): transparent icon, private playlists

**What changed:** The icon background is knocked out (transparent), and the logo is cropped tight so it fills
16/32/48/128 and `docs/logo.png`. The extension now also loads an optional, gitignored
`extension/voiceSets.local.json` on top of `voiceSets.json`, so personal playlists stay off GitHub.
**State:** Server and extension are working in daily use from this folder.
**Then:** the server now prepares every voice in the background at startup (idle-only, so reads always win;
92 voices took 81 s on the M5 Pro, ~11 MB each on disk). Reading during preparation stayed at 0.2–0.5 s.
Non-PCM clips (the 32-bit float `seaman.wav`) are converted on the fly.
**Open / TODO:** README screenshot; test run.bat on Windows.

## 2026-12-07 — From XTTS Read Aloud to Pocket Read Aloud

**Bake-off.** XTTS was slow to first audio, so we benchmarked four small voice-cloning TTS
models on an Apple M5 Pro: Kyutai Pocket TTS, Qwen3-TTS 0.6B (MLX), NeuTTS Nano and Marvis.
Pocket TTS won on speed (~23 ms to first streamed audio, 12.6× real time, on CPU) and won
Kenneth's listening test. Scripts and results stay in the old repo's `bakeoff/` folder.

**New server.** `server/app.py` is a FastAPI drop-in for the XTTS API server (same
`/speakers` and `/tts_to_audio/` contract, plus `/tts_stream`, relay aliases and `/health`).
Generation is serialized with a lock; voice conditioning states are cached in memory and on
disk as `.safetensors`, so a voice is encoded once (1–2 s). `normalize.py` spells out numbers,
times, dates, units and common abbreviations, since Pocket TTS reads digits literally. The
server refuses to start if the gated voice-cloning weights are not available.

**Extension speedups.** The speech pipeline was rewritten: text is split into sentence chunks
(the first chunk is a single sentence), fetched with up to 2 requests in flight and 3 chunks
ahead, and played strictly in order through the offscreen player. Stop now aborts everything
immediately. Result: about 0.4 s to first audio per sentence and ~11× real time end to end.

**Rebrand.** New project folder with `extension/` + `server/` + launchers. Renamed to Pocket
Read Aloud (manifest v1.0.0, popup, context menus, `[Pocket]` log prefix). The orange palette
became mint/teal on a near-black navy, inspired by the Pocket TTS logo, with a `--on-accent`
token so button text stays readable in both themes. Direct/localhost:8020 is now the default
connection; relay is an advanced option. Added `run.sh` (macOS/Linux) and `run.bat` (Windows),
a user-facing README with per-platform install steps, and MIT license 2024-2026.

**Icons.** Generated 8 options on fal (`google/nano-banana-2.1`): speech bubble, pocket, minimal
waveform, and blob mascot. Kenneth picked A1, a smiling mint speech bubble with sound waves on navy. The
16/32/48 px sizes are cropped tighter so they read in the toolbar; `docs/logo.png` (512) heads the README.

**Personal settings.** `run.sh`/`run.bat` load an optional, gitignored `local.env` (e.g.
`VOICES_DIR=...`), so Kenneth's own voices folder never lands in the repo. The built-in
`voiceSets.json` ships empty (the old one listed personal voice files).

**Published** as github.com/psdwizzard/Pocket-Read-Aloud (public). The old XTTS-Read-Aloud
README now points here.

**Open:** a popup screenshot for the README; run.bat has not been run on a real Windows box yet;
the extension still hard-codes port 8020.
