<p align="center"><img src="docs/logo.png" width="160" alt="Pocket Read Aloud logo"></p>

# Pocket Read Aloud

**Highlight text, hear it almost instantly, in a voice you cloned from a short clip. Everything runs on your own computer.**

Pocket Read Aloud is a Chrome extension plus a small local text-to-speech server, built on
[Kyutai Pocket TTS](https://github.com/kyutai-labs/pocket-tts). Pocket TTS clones a voice from
10–30 seconds of audio and runs comfortably on an ordinary CPU, so no GPU, cloud account or
subscription is needed.

<!-- Screenshot: add a popup screenshot here. -->

## Features

- **Starts talking fast.** Text is read sentence by sentence: the first sentence plays while the
  next ones are still being generated.
- **Your voices.** Drop a short `.wav` clip in a folder and it becomes a voice.
- **Stop anytime.** A Stop button in the popup, or press `Ctrl+Shift+S` again.
- **Voice sets.** Group voices into a playlist and each read picks one at random. Sets can be
  made in the extension, or kept in a private `extension/voiceSets.local.json` (same format as
  `voiceSets.json`, never committed).
- **Dictionary.** Teach it how to pronounce names and jargon.
- **Google Docs support.** Copy text in a Doc and choose *Pocket Read Aloud (copied text)*.
- **Reads numbers like a person.** "1,500", "3:45 pm", "2026" and "5 GB" are spelled out
  properly instead of digit by digit.
- **Private.** Text and audio never leave your machine (unless you choose to run the server
  elsewhere).

### How fast?

Measured on an Apple M5 Pro: about **0.4 s** from pressing play to hearing the first sentence,
and about **11× real time** after that (a 10-second sentence takes under a second to generate).
Speed depends on your CPU; older or low-power machines will be slower but still usable.

## Install

You need **Python 3.10 or newer**, **git**, **Google Chrome** (or another Chromium browser), and a
free **Hugging Face** account. The first run downloads PyTorch and the model, roughly 1–2 GB.

> **Why Hugging Face?** Pocket TTS's voice-cloning weights are *gated*: you accept Kyutai's terms
> once, then log in so the server can download them. Without this step the server refuses to
> start (see [Troubleshooting](#troubleshooting)).

### macOS

1. **Prerequisites.** Python 3.10+ from [python.org](https://www.python.org/downloads/) or
   `brew install python@3.12`. Git comes with the Xcode command line tools (`xcode-select --install`).
2. **Clone.**
   ```bash
   git clone https://github.com/psdwizzard/Pocket-Read-Aloud.git
   cd Pocket-Read-Aloud
   ```
3. **Hugging Face.** Create an account, open <https://huggingface.co/kyutai/pocket-tts> and accept
   the terms, then log in:
   ```bash
   pip install -U huggingface_hub   # provides the `hf` command
   hf auth login
   ```
   No `hf` yet? Run `./run.sh` once; it is then available as `.venv/bin/hf auth login`.
4. **Add voices.** Put 10–30 s clean `.wav` clips in `server/voices/`. The filename is the
   voice name (`Ada.wav` → *Ada*). See [Adding voices](#adding-voices).
5. **Start the server.**
   ```bash
   ./run.sh
   ```
6. **Load the extension** (see [below](#load-the-extension-in-chrome)).

### Windows

1. **Prerequisites.** Python 3.10+ from [python.org](https://www.python.org/downloads/) (tick
   *Add python.exe to PATH*) and [Git for Windows](https://git-scm.com/download/win).
2. **Clone.**
   ```bat
   git clone https://github.com/psdwizzard/Pocket-Read-Aloud.git
   cd Pocket-Read-Aloud
   ```
3. **Hugging Face.** Create an account, accept the terms at
   <https://huggingface.co/kyutai/pocket-tts>, then:
   ```bat
   pip install -U huggingface_hub
   hf auth login
   ```
   Or run `run.bat` once and use `.venv\Scripts\hf.exe auth login`.
4. **Add voices** to `server\voices\`.
5. **Start the server:** double-click `run.bat`, or run it from a terminal.
6. **Load the extension** (see below).

No GPU? No problem. Pocket TTS runs on the CPU; PyTorch is installed automatically.

### Linux

1. **Prerequisites.** Python 3.10+, git and the venv module. On Debian/Ubuntu:
   ```bash
   sudo apt install python3 python3-venv git
   ```
2. **Clone.**
   ```bash
   git clone https://github.com/psdwizzard/Pocket-Read-Aloud.git
   cd Pocket-Read-Aloud
   ```
3. **Hugging Face.** Accept the terms at <https://huggingface.co/kyutai/pocket-tts>, then
   `pip install -U huggingface_hub && hf auth login` (or `.venv/bin/hf auth login` after the
   first run).
4. **Add voices** to `server/voices/`.
5. **Start the server:** `./run.sh`
6. **Load the extension** (see below).

Like on Windows, a GPU is not needed: everything runs on the CPU.

### Load the extension in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `extension/` folder inside this project.
4. Pin Pocket Read Aloud to the toolbar and open the popup.
5. On the **Server** tab, keep **Direct (local)** selected with server `localhost`, click
   **Save**, then **Refresh List** and pick a voice.

Now highlight text on any page and press **▶ Play Selected Text**, right-click → **Pocket Read
Aloud**, or press `Ctrl+Shift+S`.

## Adding voices

- `.wav` files, 10–30 seconds, one speaker, no music or background noise.
- The clip's tone and pacing carry over, so a calm, natural read gives the best results.
- New files show up after **Refresh List**. When the server starts, it prepares every voice in
  the background (about 1 s per voice, once; it pauses whenever you're reading), so every voice
  starts fast. Prepared voices are cached in `server/.voice_cache/` (roughly 11 MB each).
- Keep your voices somewhere else? Create a file named `local.env` next to `run.sh` containing
  `VOICES_DIR=/path/to/clips` (Windows: `VOICES_DIR=C:\path\to\clips`). It is not committed,
  so your settings stay yours. Any setting in the table below works there.

**No voices are included.** Only clone voices you have the right to use: your own, or ones you
have clear permission for.

## Launcher options

Both launchers accept these environment variables:

| Variable | Default | What it does |
|---|---|---|
| `HOST` | `127.0.0.1` | `0.0.0.0` makes the server reachable from other machines |
| `PORT` | `8020` | Server port (the extension's Direct mode expects 8020) |
| `VOICES_DIR` | `server/voices` | Folder of reference clips |
| `WARM_VOICE` | first voice | Voice pre-loaded at startup |
| `PREPARE_VOICES` | `1` | Set to `0` to skip preparing all voices in the background |
| `PYTHON` | `python3.12`, else `python3` | Interpreter used to create `.venv` (`run.sh` only) |

## Optional setups

### Use it from another computer on your network

Run the server on one machine with `HOST=0.0.0.0 ./run.sh` (Windows: `set HOST=0.0.0.0` then
`run.bat`). In the extension on the other machine, choose **Direct (local)** and enter the
server's IP address (for example `192.168.1.20`). You may need to allow port 8020 through the
firewall. Only do this on a network you trust: the server has no authentication.

### Relay mode (behind a reverse proxy)

If you expose the server through HTTPS, for example a Cloudflare Tunnel with Cloudflare Access,
pick **Relay (advanced)** in the popup and enter the public URL. The extension then calls
`/api/tts/speakers` and `/api/tts/synthesize` on that URL and sends your browser's cookies, so
Access sign-in works.

## Troubleshooting

**"Pocket TTS loaded WITHOUT voice cloning"** — the gated weights could not be downloaded.
Accept the terms at <https://huggingface.co/kyutai/pocket-tts> with the same account you
logged in with, run `hf auth login` (or `.venv/bin/hf auth login`), and start the server again.

**"address already in use"** — something else is on port 8020, often an older copy of this
server. Close it and try again.

**No voices in the list** — check that `.wav` files are in `server/voices/` (or your
`VOICES_DIR`), that the server is running, and click **Refresh List**.

**The first sentence in a voice is slow**: this only happens before that voice has been prepared,
for example right after you add a clip, while the background preparation is still running, or with
`PREPARE_VOICES=0`. The clip is encoded in 1–2 s and cached in `server/.voice_cache/`, so later reads start right away.

## API

The server listens on `http://localhost:8020`. Voice IDs are file names without `.wav`
(a `.wav` suffix is also accepted).

| Method & path | Body / query | Returns |
|---|---|---|
| `GET /speakers` | | `[{name, voice_id, preview_url}]` |
| `GET /speakers_list` | | `["name", ...]` |
| `GET /sample/{name}` | | the reference clip |
| `POST /tts_to_audio/` | `{text, speaker_wav, language}` | `audio/wav` |
| `GET /tts_stream` | `?text=&speaker_wav=&language=` | streamed `audio/wav` |
| `GET /api/tts/speakers` | | same as `/speakers` (relay mode) |
| `POST /api/tts/synthesize` | `{text, voiceId, language}` | `audio/wav` (relay mode) |
| `GET /health` | | `{ok, model, voices, voices_dir, cached_voices, prepared_voices}` |

```bash
curl -X POST http://localhost:8020/tts_to_audio/ \
  -H 'Content-Type: application/json' \
  -d '{"text": "Hello from Pocket Read Aloud.", "speaker_wav": "Ada"}' \
  -o hello.wav
```

The API is compatible with the XTTS API server that earlier versions used. `language` is
accepted for compatibility; the model speaks English.

## Acknowledgements

- Thanks to **[fal.ai](https://fal.ai)** for their help in developing this project.
- **[Kyutai](https://kyutai.org)** for [Pocket TTS](https://github.com/kyutai-labs/pocket-tts)
  (code MIT, model weights CC-BY-4.0).
- Pocket Read Aloud grew out of
  [XTTS Read Aloud](https://github.com/psdwizzard/XTTS-Read-Aloud).

## License

[MIT](LICENSE) © 2024-2026 Kenneth Loebenberg. The Pocket TTS model weights are licensed
separately under CC-BY-4.0 by Kyutai.
