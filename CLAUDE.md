# Lantern Reader (formerly Pocket Read Aloud)

Free, private read-aloud tool for people with dyslexia and reading difficulties: Chrome MV3
extension + local TTS server (Kyutai Pocket TTS, CPU, voice cloning) + installers + website.
Kenneth didn't learn to read until 12; it stays free forever. Bar: "feels like a trillion-dollar
company made it". Every user-facing word: short, plain, friendly US English.
Repo: github.com/psdwizzard/Lantern-Reader (public, personal account **psdwizzard**; repo-local
git identity). Local folder is still `~/Developer/Pocket-Read-Aloud`.

## Layout
```
extension/   MV3, plain JS, no build. manifest "Lantern Reader" 2.0.0
  background.js   service worker (importScripts ui/settings.js, ui/api.js): read sessions, chunking,
                  translation routing, per-site voices, mixes, highlight plan, Docs clipboard, relay
  offscreen.js    audio player (pitch-preserving speed, ordered queue) + clipboard (Docs only)
  content.js      selection + fallback tab player; onpage.js: CSS Highlight API sentence/word
                  highlight, shadow-root mini-player, ruler, Alt+click word, Clean page (vendor/Readability.js)
  popup.*         voice picker, speed, per-site switch, cog → settings.html (Connection, Tricky words,
                  Look, About w/ hidden Emerald theme: click About logo 5x), library.html (Voice Library,
                  Add-a-voice wizard, Mixes)
  ui/             tokens.css, components.css, fonts.css, settings.js (chrome.storage.sync, per-key,
                  oversized keys fall back to storage.local), api.js (LanternApi.serverFetch adds
                  X-Lantern header; connectionFrom = one base-URL rule), hear.js (THE preview player),
                  voices.js, voice-wizard.js, wav.js, look.js, icons.js
  fonts/          OpenDyslexic, Lexend, Atkinson Hyperlegible (OFL)
server/      FastAPI. app.py, translation.py (MarianMT, English pivot, >>por<< for en->pt),
             normalize.py (num2words, digit fallback), tests/ (pytest, 13 passing)
installer/macos/  Swift menu-bar app + first-run setup + DMG (build.sh -> dist/, gitignored)
website/     static site (index.html, faq.html, assets/). Deployed by .github/workflows/pages.yml
             to GitHub Pages at lanternreader.net (DNS at DreamHost)
docs/        plan.md (v2), progress.md, devblog.md, design/ (Fable spec + mockups + build shots),
             kyutai-email-draft.md
CREDITS.md   all third-party licences
```

## Run
- `./run.sh` (or `run.bat`): `.venv`, deps, uvicorn on :8020. Env: HOST, PORT, VOICES_DIR,
  WARM_VOICE, PREPARE_VOICES, PYTHON; personal values in gitignored `local.env`.
- Live dev server: `nohup ./run.sh > server.log 2>&1 &` from this folder; restart after server edits.
- Tests: `cd server && ../.venv/bin/python -m pytest -q`. JS: `node --check` each file.
- Extension: chrome://extensions → Load unpacked → `extension/`. Reload after edits.
- Mac app: `installer/macos/build.sh` (test on another port, never touch :8020).

## Server contract (extension and Mac app depend on it)
- Every request needs `X-Lantern: 1` except GET /health, /voices, /languages, /speakers,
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
- CPU beats MPS for Pocket TTS on Apple Silicon.
- Voices never go in this public repo. Kenneth's 92 clips live in PRIVATE psdwizzard/Pocket-Voices
  (`local.env` VOICES_DIR). `*.wav`, `.voice_cache/`, `website/assets/reel.mp4` (cloned VO),
  `promo/reel/assets/sfx/`, `.kirby/`, `dist/` are gitignored.
- Don't name "Green Lantern" anywhere (the Emerald theme is the easter egg).
- Intel Macs can't run the engine (torch ≥2.5 needs Apple silicon); the Mac app says so.
- DreamHost API (1Password Employee/dreamhost, Bearer, api.dreamhost.com/v1) only does DNS,
  not hosting or uploads.

## Current state (2026-12-10)
- Phases 1–5 and 7 done; Phase 6 Mac app built and tested end to end (unsigned). Independent
  review's 20 findings fixed; extension fixes untested in real Chrome (see docs/progress.md).
- Website live-ish: "Coming soon" app buttons + GitHub link + Linux/Intel-Mac test call-out;
  reel hidden until re-rendered with the new name.
- Waiting on Kenneth: Apple Developer ID (6 weeks pending), HF OAuth app, Chrome Web Store,
  Kyutai email (after site is up), trademark check, "Why we built this" text.
- Next: real-Chrome test of the extension, Windows installer + tray app (Kenneth's PC),
  server CACHE_DIR env var, reel rebrand.
