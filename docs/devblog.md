# Dev blog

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
