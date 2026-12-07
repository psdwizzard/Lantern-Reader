# Pocket Read Aloud

Chrome MV3 extension + local TTS server (Kyutai Pocket TTS, voice cloning, CPU) in one package.
Highlight text → it is read aloud sentence by sentence in a voice cloned from a short `.wav`.
Rebrand of XTTS Read Aloud (`~/Developer/XTTS-Read-Aloud`, upstream github.com/psdwizzard/XTTS-Read-Aloud).

## Stack & layout
```
extension/   Chrome MV3, plain JS, no build step
  manifest.json      v1.0.0; icons 16/32/48/128 (mint speech bubble, from docs/logo.png)
  background.js      service worker: text prep, dictionary, chunking, fetch queue, context menus, Ctrl+Shift+S
  offscreen.html/js  audio player (ordered queue); content.js is the fallback player + clipboard helper
  popup.html/js      Server / Create Playlist / Dictionary tabs, Play + Stop
  style.css          liquid-glass UI, mint/teal/navy tokens in :root and [data-theme="dark"]
  voiceSets.json     built-in voice sets (references the author's voice filenames)
  create_playlist.*  legacy standalone page (links styles.css, which does not exist; unused by popup)
server/      Python, FastAPI + uvicorn
  app.py             model load, voice-state cache, HTTP API
  normalize.py       numbers/times/dates/units/abbreviations → words (num2words)
  requirements.txt   pocket-tts==4.0.1 (pulls torch), fastapi, uvicorn, soundfile, num2words
  voices/            user .wav clips (gitignored except README.md)
run.sh / run.bat     one-command launchers (macOS+Linux / Windows)
docs/                devblog.md, plan.md, progress.md
```

## Run
- `./run.sh` (or `run.bat`): creates `.venv` (python3.12 preferred, needs 3.10+), installs deps
  when `requirements.txt` changes, warns if not logged in to HF, starts uvicorn from `server/`.
- Env: `HOST` (127.0.0.1), `PORT` (8020), `VOICES_DIR` (server/voices), `WARM_VOICE`, `PREPARE_VOICES` (1), `PYTHON`.
- Extension: `chrome://extensions` → Developer mode → Load unpacked → `extension/`.
  Reload the extension after editing any file in it.
- Checks: `for f in extension/*.js; do node --check $f; done`; JSON-parse `extension/manifest.json`.

## Architecture
- **Extension:** `background.js` preprocesses text (dictionary, URLs), splits it into chunks
  (first chunk = one sentence for fast first audio, later chunks packed to ~200 chars), and
  fetches them with at most 2 requests in flight and at most 3 chunks ahead of playback.
  Audio goes to the offscreen player strictly in order. Stop aborts pending fetches and
  clears the queue. Each read is a session with an id; stale results are dropped.
- **Connection modes:** Direct (default) → `http://<serverIp>:8020/tts_to_audio/`; Relay
  (advanced) → `<relayUrl>/api/tts/synthesize` with `credentials: 'include'` for Cloudflare
  Access. Port 8020 is hard-coded in the extension.
- **Server:** loads Pocket TTS once at import; one `threading.Lock` serializes generation
  (model not thread-safe; CPU bound anyway). Voice states: memory dict → 
  `server/.voice_cache/<name>-<mtime>.safetensors` → encode wav (truncate 30 s). Editing a wav
  changes its mtime and re-encodes. Startup runs a tiny warm-up generation, then a daemon thread
  (`prepare_all_voices`) encodes every uncached voice to disk only while idle (no request waiting
  and 2 s since the last one), so reading always wins. Non-PCM WAVs (e.g. 32-bit float) are
  converted to a temp 16-bit copy before encoding. Cache is ~11 MB per voice.
- `normalize.py` runs on every request before generation: Pocket TTS reads digits literally.

## API contract (keep compatible with the old XTTS server)
- `GET /speakers` → `[{name, voice_id, preview_url}]`; `GET /speakers_list` → `[name]`
- `GET /sample/{name}` → reference wav
- `POST /tts_to_audio/` `{text, speaker_wav, language}` → `audio/wav` (what Direct mode uses)
- `GET /tts_stream?text=&speaker_wav=&language=` → streamed wav (header with max sizes)
- `GET /api/tts/speakers`, `POST /api/tts/synthesize` `{text, voiceId, language}` (Relay mode)
- `GET /health`
- Voice ids are wav stems; a `.wav` suffix and directory parts are stripped. Unknown → 404.

## Why Pocket TTS
Picked in a bake-off on an M5 Pro against Qwen3-TTS 0.6B (MLX), NeuTTS Nano and Marvis.
Pocket TTS won on speed (~23 ms to first streamed audio, 12.6× real time) and on Kenneth's
listening test. End to end in the extension: ~0.4 s to first audio per sentence, ~11× real time.
Bake-off scripts and results live in the old repo (`XTTS-Read-Aloud/bakeoff/`), not here.

## Gotchas
- **Gated weights:** without HF terms accepted + `hf auth login`, Pocket TTS silently loads
  WITHOUT voice cloning; `app.py` checks `tts.has_voice_cloning` and refuses to start.
- **CPU beats MPS** for this model on Apple Silicon; don't move it to `mps`.
- **Port 8020** is fixed in the extension (Direct mode). `PORT` only changes the server side.
- Never commit `.wav` voices, `.voice_cache/`, `.venv/` or `.kirby/` (see `.gitignore`).
- Some source files are CRLF (`background.js`, `popup.js`, `popup.html`, `create_playlist.*`);
  keep line endings as they are to avoid whole-file diffs.
- The speech pipeline (chunking/queue/stop) was rewritten and tested on 2026-12-07; change it
  only with a reason and re-test long reads, Stop, and Google Docs.

## Current state (2026-12-07)
- Project created from XTTS Read Aloud: rebrand, teal/mint palette, Direct/localhost default,
  bundled server and cross-platform launchers. Server prepares all voices in the background at startup.
- Icons done (option A1, speech bubble). Source options + Kenneth's pick live in the private `.kirby/` folder (gitignored); the Kirby feedback record is pending because the service was offline 2026-12-07.
- Personal launcher settings go in gitignored `local.env`. Kenneth's points VOICES_DIR at `~/Developer/Pocket-Voices`, a PRIVATE repo (psdwizzard/Pocket-Voices) holding his 92 clips + `voiceSets.local.json`. Voices must never go in this public repo.
- Published at github.com/psdwizzard/Pocket-Read-Aloud (personal GitHub account psdwizzard; commit with the personal identity, not the work one).
- Next: README screenshot, test run.bat on Windows, maybe Chrome Web Store. See `docs/plan.md`.
