# Sunlit (formerly Pocket Read Aloud)

Free, private read-aloud tool for people with dyslexia and reading difficulties: Chrome MV3
extension + local TTS server (Kyutai Pocket TTS, CPU, voice cloning) + installers + website.
Kenneth didn't learn to read until 12; it stays free forever. Bar: "feels like a trillion-dollar
company made it". Every user-facing word: short, plain, friendly US English.
Repo: github.com/psdwizzard/Lantern-Reader (public, personal account **psdwizzard**; repo-local
git identity). Local folder is still `~/Developer/Pocket-Read-Aloud`.

## Layout
```
extension/   MV3, plain JS, no build. manifest "Sunlit" 2.0.0
  background.js   service worker (importScripts ui/settings.js, ui/api.js): read sessions, chunking,
                  translation routing, per-site voices, mixes, highlight plan, Docs clipboard, relay
  offscreen.js    audio player (pitch-preserving speed, ordered queue) + clipboard (Docs only)
  content.js      selection + fallback tab player; onpage.js: CSS Highlight API sentence/word
                  highlight, shadow-root mini-player, ruler, Alt+click word, Clean page (vendor/Readability.js)
  popup.*         voice picker, speed, per-site switch, cog → settings.html (Connection, Tricky words,
                  Look, About w/ hidden Emerald theme: click About logo 5x), library.html (Voice Library,
                  Add-a-voice wizard, Mixes)
  ui/             tokens.css, components.css, fonts.css, settings.js (chrome.storage.sync, per-key,
                  oversized keys fall back to storage.local), api.js (SunlitApi.serverFetch adds
                  X-Sunlit header; connectionFrom = one base-URL rule), hear.js (THE preview player),
                  voices.js, voice-wizard.js, wav.js, look.js, icons.js
  fonts/          OpenDyslexic, Lexend, Atkinson Hyperlegible (OFL)
server/      FastAPI. app.py, translation.py (MarianMT, English pivot, >>por<< for en->pt),
             normalize.py (num2words, digit fallback), tests/ (pytest, 13 passing)
installer/macos/Sunlit/  Swift menu-bar app + first-run setup + DMG (build.sh -> dist/, gitignored)
website/     static site (index.html, faq.html, assets/). Deployed by .github/workflows/pages.yml
             to GitHub Pages at lanternreader.net (DNS at DreamHost)
docs/        plan.md (v2), progress.md, devblog.md, design/ (Fable spec + mockups + build shots),
             kyutai-email-draft.md
CREDITS.md   all third-party licences
```

## Run
- `./run.sh` (or `run.bat`): `.venv`, deps, uvicorn on :8020. Env: HOST, PORT, VOICES_DIR,
  WARM_VOICE, PREPARE_VOICES, PYTHON; personal values in gitignored `local.env`.
- Live dev server: LaunchAgent `net.lanternreader.server` keeps `run.sh` running; kill the :8020 listener to restart it.
- Tests: `cd server && ../.venv/bin/python -m pytest -q`. JS: `node --check` each file.
- Extension: chrome://extensions → Load unpacked → `extension/`. Reload after edits.
- Mac app: `installer/macos/build.sh` (test on another port, never touch :8020).

## Server contract (extension and Mac app depend on it)
- Every request needs `X-Sunlit: 1` (legacy `X-Lantern: 1` also works) except GET /health, /voices, /languages, /speakers,
  /speakers_list, /api/tts/speakers. Non-extension/localhost `Origin` → 403.
- Voices: `/voices` list/preview/upload/PATCH/DELETE→`.trash`/restore; metadata in voices.json;
  19 starter voices `starter-<name>` (ungated model); cloning needs gated `kyutai/pocket-tts`
  (`/health` `cloning:false` without it → starters only, 503 `voice_model_not_set_up`).
- Languages en es fr de it pt nl. Nothing downloads except `POST /languages/{code}/prepare`;
  reads/translate in an uninstalled language → 409 `language_not_installed`.
- Superseding: `read_id` + `client_id`; older reads of the same client get plain-text 409.
- `gen_lock` = one generation at a time; never download while holding it.

## Gotchas
- **CRLF** in extension/background.js, popup.js, popup.html. Keep endings.
- Storage keys keep the old `lantern` prefix so existing settings survive the rename.
- CPU beats MPS for Pocket TTS on Apple Silicon.
- Voices never go in this public repo. Kenneth's 92 clips live in PRIVATE psdwizzard/Pocket-Voices
  (`local.env` VOICES_DIR). `*.wav`, `.voice_cache/`, `website/assets/reel.mp4` (cloned VO),
  `promo/reel/assets/sfx/`, `.kirby/`, `dist/` are gitignored.
- Don't name "Green Sunlit" anywhere (the Emerald theme is the easter egg).
- Intel Macs can't run the engine (torch ≥2.5 needs Apple silicon); the Mac app says so.
- DreamHost API (1Password Employee/dreamhost, Bearer, api.dreamhost.com/v1) only does DNS,
  not hosting or uploads.

## Brand (Sunlit "Bookcloth", 2026-12-12)
- Renamed from Lantern Reader because lanternreader.com is a different live app with the same name.
  Always check the .com, app stores and trademarks before adopting any name.
- Palette source of truth: `extension/ui/tokens.css`, mirrored in `website/assets/site.css`, `Brand.swift`
  and the PALETTE block at the top of `onpage.js`. Change all four together.
  paper #FBF7EF, forest #1F3A2E, peach #F2A07B, terracotta #9C4A2A, word highlight #FFE58A.
  Dark (forest) is the default theme. No glow motifs.
- Type: Young Serif for the name and big headings only; Atkinson Hyperlegible for everything else.
  The mark is a half-sun on two rules. Brand board and philosophy: `docs/design/sunlit/`.
- Storage keys keep the `lantern` prefix on purpose. The server accepts `X-Sunlit` and the legacy `X-Lantern`.

## Current state (2026-12-12)
- Phases 1–5 and 7 done. The Mac app (`installer/macos/Sunlit`, `com.sunlitreader.mac`) is built, unsigned.
  The Bookcloth redesign is applied everywhere. Screenshots: `docs/design/sunlit/shots/`.
- Site live over HTTPS at lanternreader.net (Pages). The domain and the GitHub repo name are still Lantern
  until Kenneth buys sunlitreader.com; then move the Pages domain and DNS, rename the repo, and update URLs.
- The live dev server runs under the LaunchAgent `net.lanternreader.server` (`run.sh`, log in `server.log`).
  Restart it with `kill $(lsof -ti tcp:8020 -sTCP:LISTEN)`. The OLD Lantern Reader.app grabs :8020 if opened;
  it should be deleted.
- Waiting on Kenneth: sunlitreader.com, a trademark attorney check, Apple Developer ID, the HF OAuth app,
  Chrome Web Store, the Kyutai email (after the rename lands), and the "Why we built this" text.
- Next: a real-Chrome test of the redesigned extension, the Windows installer and tray app, server CACHE_DIR, the reel rebrand.
