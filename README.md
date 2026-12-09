<p align="center"><img src="docs/logo.png" width="160" alt="Lantern Reader logo"></p>

# Lantern Reader

**Light the way to reading.** Select text on any web page and hear it read aloud in a natural
voice, even your own or a loved one's. Free. Private. No account.

Lantern Reader is a Chrome extension plus a small text-to-speech app that runs entirely on your
own computer, built on [Kyutai Pocket TTS](https://github.com/kyutai-labs/pocket-tts). It was
made for people with dyslexia and other reading difficulties, by someone who couldn't read until
he was twelve. It will always be free.

> **Just want to use it?** The installers and a plain-language guide live on the Lantern Reader
> website (see `website/`). This README is for people who want to run it from source.

## What it does

- **Reads any page, fast.** About 0.4 s from Play to the first word on an Apple M5 Pro; reading
  then runs ~11× faster than real time on an ordinary CPU. No GPU needed.
- **Your voices.** Add a voice from a short clip: upload a file, record with the microphone, or
  record computer audio. A step-by-step helper reads the script out loud first, so you don't
  have to read it. 19 free starter voices work straight away.
- **Highlights as it reads.** The sentence and the word being spoken light up on the page.
- **Reading help, each with its own switch:** reading ruler, Clean page (a calm, distraction-free
  view), Alt-click any word to hear it, back one sentence.
- **Letters that are easier to read:** OpenDyslexic, Lexend or Atkinson Hyperlegible, plus text
  size and light/dark themes.
- **Speed control** that keeps the voice's pitch natural.
- **Read in another language.** Hear an English page in Spanish, French, German, Italian,
  Portuguese or Dutch. Translation happens on your computer too. Languages are optional
  downloads; nothing extra downloads unless you ask.
- **Voice per website**, **Mixes** (a random voice from a group each time), and **Tricky words**
  (teach it how to say names and jargon).
- **Settings follow you** to your other computers through your Chrome account. Voices stay on
  each computer.
- **Private.** Text and audio never leave your machine.

## Run from source

You need **Python 3.10+**, **git** and **Google Chrome** (or another Chromium browser). The first
run downloads PyTorch and the English voice model (roughly 1–2 GB).

```bash
git clone https://github.com/psdwizzard/Lantern-Reader.git
cd Lantern-Reader
./run.sh          # Windows: run.bat
```

Then load the extension:
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Pin Lantern Reader to the toolbar.

Highlight text and press **Play**, right-click → **Read aloud with Lantern**, or press
`Ctrl+Shift+S`.

### Adding your own voices (optional Hugging Face step)

The starter voices work with no account. Making **new** voices uses Kyutai's voice-cloning model,
which is *gated*: you need a free Hugging Face account and to accept Kyutai's terms once.

1. Create an account at <https://huggingface.co/join>.
2. Accept the terms at <https://huggingface.co/kyutai/pocket-tts> (approval is automatic).
3. Log in: `.venv/bin/hf auth login` (Windows: `.venv\Scripts\hf.exe auth login`).
4. Restart the server.

The installers do this for you with a guided step.

Only clone voices you have the right to use: your own, or ones you have clear permission for.

## Launcher options

Set these in the environment or in a `local.env` file next to `run.sh` (not committed):

| Variable | Default | What it does |
|---|---|---|
| `HOST` | `127.0.0.1` | `0.0.0.0` makes the server reachable from other machines |
| `PORT` | `8020` | Server port (the extension expects 8020) |
| `VOICES_DIR` | `server/voices` | Folder of voices (`.wav` + `voices.json`) |
| `WARM_VOICE` | first voice | Voice pre-loaded at startup |
| `PREPARE_VOICES` | `1` | Set to `0` to skip preparing all voices in the background |
| `PYTHON` | `python3.12`, else `python3` | Interpreter used to create `.venv` (`run.sh` only) |

### Another computer on your network

Run `HOST=0.0.0.0 ./run.sh` on the server machine, then enter its IP address in Lantern's
Settings → Connection. Only do this on a network you trust: the server has no authentication.

### Relay mode (behind a reverse proxy)

If you expose the server over HTTPS (for example a Cloudflare Tunnel with Cloudflare Access),
choose **Relay** in Settings → Connection and enter the public URL. The extension then calls
`/api/tts/speakers` and `/api/tts/synthesize` and sends your browser's cookies.

## Troubleshooting

**"Your lantern has gone out"** — the extension can't reach the server. Start it (`./run.sh` or
the Lantern app) and press **Light it again**.

**"address already in use"** — something else is on port 8020, often an older copy of this
server. Close it and try again.

**Can't add a voice** — the voice-cloning model isn't set up yet. Do the Hugging Face step above.

**A language says it needs a download** — languages are optional. Accept the download in
Settings, or pick English.

## API

The server listens on `http://localhost:8020`.

| Method & path | What it does |
|---|---|
| `GET /voices` | Voice list with details (name, sex, accent, style, language, favourite, source) |
| `GET /voices/{id}/preview` | Short cached sample in that voice |
| `POST /voices` | Upload a WAV plus details (multipart) |
| `PATCH /voices/{id}` / `DELETE /voices/{id}` | Edit details / move to trash |
| `POST /voices/trash/{trash_id}/restore` | Undo a delete |
| `GET /tts_stream` | `?text=&speaker_wav=&language=` → streamed `audio/wav` |
| `POST /tts_to_audio/` | `{text, speaker_wav, language}` → `audio/wav` (XTTS-compatible) |
| `POST /translate` | Local translation between supported languages |
| `GET /languages` | `?source=xx` → which languages are installed / downloading / size |
| `POST /languages/{code}/prepare` | Download and warm a language |
| `GET /speakers`, `/speakers_list`, `/sample/{name}` | Legacy XTTS-style voice list |
| `GET /api/tts/speakers`, `POST /api/tts/synthesize` | Relay mode |
| `GET /health` | Server status |

## Credits and licence

See [CREDITS.md](CREDITS.md). Thanks to **[fal.ai](https://fal.ai)** for their help in
developing this project, and to **[Kyutai](https://kyutai.org)** for Pocket TTS.

[MIT](LICENSE) © 2024-2026 Kenneth Loebenberg. Model weights, starter voices, translation models
and fonts keep their own licences (CC-BY-4.0, CC0, Apache-2.0, SIL OFL), listed in CREDITS.md.
