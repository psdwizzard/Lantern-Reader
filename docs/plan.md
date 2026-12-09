# Plan v2: the free reader that makes ElevenLabs nervous

**Why:** a free, private, local read-aloud tool for people with dyslexia and other reading
difficulties. It should be good enough that nobody would guess it's free. The audience includes
kids and adults who struggle to read, so every screen has to work for someone who reads
slowly: short words, big targets, icons with labels, sound wherever possible.

**North star:** it should feel like a trillion-dollar company made it. If someone can follow it
by ear, it's easy enough.

Old plan items still open (screenshot, Windows/Linux test, v1 tag, Web Store) are folded into
Phases 6–7 below.

---

## Decisions needed before building

| # | Decision | Recommendation |
|---|---|---|
| D1 | **Name** | **Decided: Lantern Reader.** Tagline TBD: "Lighting the way to a better future" (Kenneth) or "Light the way to reading". Still to do: a proper trademark and store check before the public launch. |
| D2 | **Voice-cloning weights are gated** (`kyutai/pocket-tts` needs a Hugging Face login and accepting terms; access is auto-approved). | **Decided:** the installer has a friendly Hugging Face step: "As part of the installation you'll need a Hugging Face account…" plus a "why?" link to the website FAQ. It opens sign-up and the model's terms page, takes a token, and confirms access. HF sign-up has a bot check, so the account itself can't be created automatically. The app works before this step using starter voices from the ungated `kyutai/pocket-tts-without-voice-cloning`; adding a voice unlocks after it. Also draft an email asking Kyutai for permission to mirror the weights. Kenneth sends it. |
| D3 | **Starter voices** | Ship the 18 CC0/CC-BY Kyutai voices (VCTK set, alba, the voice-zero four, javert, marius) with a credits file. Leave out cosette and jean (non-commercial licence) and the four voices whose licence couldn't be verified. |
| D4 | **Build order** | As below. |

---

## Added 2026-12-09 (Kenneth)
- **Word-synced highlighting:** Pocket TTS gives no word timings, so estimate each word's time from its share of the chunk's speech (after silence trimming). Sentence highlighting ships first; word timing is refined later.
- **Speed control:** keep pitch the same when speeding up or slowing down.
- **Read language:** "this page is English, read it to me in Spanish". Translate locally (Argos Translate / opus-mt on the server, offline), then read it with that language's Pocket TTS model. Supported languages: en, fr, de, it, pt, es, nl. Language models load on first use.
- **Reading help switches:** sentence/word highlight, ruler, reader view and click-a-word each have their own on/off switch.
- **Sync between computers with no infrastructure:** store settings, the dictionary, site voices and favourites in `chrome.storage.sync`, which syncs through the user's Chrome account for free. Voice audio stays on each machine.

## Design decisions (2026-12-09, from Fable's spec, see docs/design/spec.md)
- Brand: Lantern Reader, warm amber on deep ink, lantern logo whose flame is a Play triangle. In-app tagline "Light the way to reading"; the website uses "Lighting the way to a better future".
- Defaults for Fable's open questions: plain section names ("Tricky words", "Clean page", "Look"); the mini-player gets "Back one sentence"; spoken help uses the current voice; "Sounds like: Female / Male / Other"; Mixes live in the Voice Library, with a link from Settings.
- Kenneth: the server-down state says **"Your lantern has gone out"**, with a **"Light it again"** button.
- Kenneth: Settings gets an **About** tab covering the models used (Kyutai Pocket TTS plus the translation models, with licences), a short "why we built this" (Kenneth to edit), and credits.
- Kenneth: a **hidden green reskin**: click the lantern logo on About 5 times to switch to an "Emerald" theme (all amber becomes emerald) and repeat to switch back. Don't name "Green Lantern" in the app (DC trademark).

## Phase 1: Server voice library API
The extension can't write files, so the server owns the voices folder.

- `voices.json` next to the .wav files holds the details for each voice: name, sex, accent, age range, style/tone, language, favourite, created, source (uploaded / recorded mic / recorded computer audio / starter).
- `GET /voices` returns the list with details. `GET /voices/{id}/preview` returns a short cached sample sentence.
- `POST /voices` uploads a WAV plus details and saves it into the right folder. The browser turns uploads (mp3, m4a, recordings) into WAV first, so the server needs no ffmpeg. The voice is then pre-encoded so its first use is instant.
- `PATCH /voices/{id}` edits details. `DELETE` moves the voice to `voices/.trash` (undoable).
- Starter voices come from Pocket TTS's built-in embeddings and are read-only.
- Safety: localhost only, CORS limited to the extension's own origin, upload size cap, safe file names.

## Phase 2: Voice Library page (the killer feature)
This is a full page that opens in a new window from Settings or from the voice picker.

- A grid of voice cards, each with a big ▶ preview, name, badges (sex · accent · style) and a favourite star. There's search plus filter chips.
- Selecting a card lets you edit its details in a side panel.
- The **Add a voice** wizard has 3 steps:
  1. **Choose a source:** upload a file / record with the mic / record computer audio (a tab, or the whole screen's audio where the OS allows it).
  2. **Recording help:** a script that is read aloud first, line by line, so the user can repeat it. This is for people who can't easily read the script. There's a live level meter and a timer that aims for 30 s.
  3. **Check, trim and name:** an automatic quality check (too quiet, clipping, too much silence, too short). It picks the best 30 s, and you can hear a test sentence in the new voice before saving. A consent checkbox says "This is my voice, or I have permission."
- Playlists become **Mixes** in the library: groups of voices that pick one at random per read.

## Phase 3: Popup redesign + Settings
- **Popup (main screen):** logo + name, with a ⚙ cog on the right. It holds:
  - Play/Stop.
  - **One big searchable voice picker:** a preview ▶ on each row, favourites first, filters from the details.
  - A speed control.
  - A one-tap "Always use this voice on mail.google.com" switch.
- **Settings page** (full tab):
  - Server connection.
  - Pronunciation dictionary.
  - Site voices list.
  - Voice Library link.
  - Appearance: theme, **reading font** (OpenDyslexic / Lexend / Atkinson Hyperlegible, all OFL), text size.
  - Keyboard shortcut.
- The design spec for the popup, library and settings is written by Fable first and reviewed before coding.

## Phase 4: Reading help (from the ElevenReader/competitor research)
Ranked by value to struggling readers:
1. **Highlight the sentence being read on the actual web page.** We already chunk by sentence, so this needs no word timings. Word-level highlighting comes later.
2. **Reading ruler / line focus** that dims everything except the current line.
3. **Reader view:** a clean, distraction-free page using the dyslexia font, spacing and a background tint.
4. **Click any word to hear it.**
Later: syllable splitting, OCR for images/PDFs, PDF/ePub import.

## Phase 5: Rename and brand
New name everywhere (manifest, popup, server logs, repo, README), new icon if needed, credits file (Kyutai, VCTK, voice-zero, Voice Donation Project, fonts).

## Phase 6: Installers
- **macOS:** a signed .dmg/.pkg app that bundles Python, runs the server as a small menu-bar app and starts at login.
- **Windows:** an installer (.exe) that does the same, with a tray icon.
- First run downloads the model (see D2) and sets up the starter voices.
- Get the extension onto the Chrome Web Store so it installs with one click, with no "load unpacked".
- Fresh-machine tests on macOS and Windows; Linux stays the script.

### Phase 6 approach (research 2026-12-09)
- **Packaging:** a small installer bundles `uv`, which at first run installs a standalone Python 3.12 + venv + CPU torch into `~/Library/Application Support/Lantern Reader/` (Mac) or `%LOCALAPPDATA%\Lantern Reader\` (Windows), with a progress screen. `UV_CACHE_DIR` lives inside the app folder, so it doesn't bloat the user's drive. PyInstaller was rejected because torch makes frozen apps 0.5–1 GB+ and fragile.
- **Running in the background:** on Mac, a tiny Swift menu-bar app spawns uvicorn and uses `SMAppService` to start at login. On Windows, a pystray tray app runs via `pythonw` plus a Startup-folder shortcut. Menu: Open settings / Pause / Quit / Start at login.
- **Extension ↔ server:** localhost HTTP (keep port 8020; the extension polls `/health`).
- **Hugging Face:** a public OAuth app (scopes `read-repos gated-repos request-gated-repos`) with the device-code flow. Try the programmatic access request; fall back to opening the model page so the user can click "Agree". The open no-cloning model works first.
- **Needs Kenneth (cost/accounts):** an Apple Developer ID ($99/yr; without it macOS 15+ needs System Settings → "Open Anyway"); Windows signing (Azure Artifact Signing ~$10/mo, individuals US/Canada only, otherwise an OV certificate); a Chrome Web Store developer account ($5 one-time, needs a privacy policy); registering the HF OAuth app under his HF account; the Edge Add-ons store (free).
- The Windows installer is written here but must be tested on Kenneth's Windows PC.
- **Languages are opt-in (Kenneth):** the installer installs English only. A checklist step asks "Want Lantern to read in other languages too?" and downloads only the ticked ones (~210 MB voice model + ~315 MB translator each; Portuguese's translator is ~930 MB). After install, picking a language that isn't on disk asks before downloading ("Spanish needs a one-time download (about 525 MB). Download now?"). Reads never auto-download a language. Server support: `GET /languages?source=xx` returns installed/downloading/download_mb.

## Phase 7: Website
A static site that a parent or teacher trusts at a glance. It has:
- a "Free. Private. No account." headline
- a demo video (the reel)
- download buttons for Mac and Windows
- how it helps readers
- privacy and credits
- an FAQ

It is not a GitHub page.

---

## Who does what
- Plans and architecture: Opus. UX and visual design spec: **Fable**, reviewed by Opus.
- Server API and bulk implementation: gpt-6-sol from a clear spec. UI implementation needs taste ≥ 7: Opus or Sonnet.
- Reviews: Opus, plus gpt-6-sol as a second opinion.

## Done means
Someone who struggles to read can install it, add their mum's voice, and hear a web page read
in that voice, without reading a single instruction.

## Phase 6 (Mac): what was built (2026-12-10)
`installer/macos/` holds a native menu-bar app and its build script. It replaces the `uv` idea above: the founder avoids `uv`, so the app downloads **python-build-standalone** (CPython 3.12, pinned release + sha256 in `Config.swift`) and uses plain `pip` in a venv.
- **Build:** `installer/macos/build.sh` (swiftc only, no Xcode GUI) → `dist/Lantern Reader.app` (universal, ad-hoc signed) + `dist/Lantern-Reader-<version>.dmg` (~2 MB, branded drag-to-Applications window). `--sign "Developer ID Application: …" --notarize <profile>` for a real release; `HF_OAUTH_CLIENT_ID=…` turns on Hugging Face device sign-in. The icon and DMG art are drawn by the app itself from the logo (`--render-assets`).
- **Where things go:** everything lives in `~/Library/Application Support/Lantern Reader/` (`python/`, `venv/`, `cache/pip`, `huggingface/` = HF_HOME incl. the token file, `voices/`, `logs/`, `server/` = a writable copy of the bundled server). "Uninstall Lantern…" deletes that folder, removes the login item and moves the app to the Trash (optionally keeping a copy of the person's voices in Documents).
- **Menu bar:** lantern icon lit (on) / dim (off). Starts uvicorn on 127.0.0.1:8020 with VOICES_DIR/HF_HOME set, restarts it after a crash (2, 4, 8, 16, 32 s; after 5 crashes in 10 min it shows "Your lantern has gone out — Light it again"), stops it on Quit. If something else already serves the port (a developer's `./run.sh`) it leaves it alone.
- **First run:** Welcome → Getting Lantern ready (real progress + time left from the measured speed; resumes on Try again; plain-English errors) → Languages (opt-in checklist, nothing downloads without a tick; downloads run through the server's `/languages/{code}/prepare` after setup) → Hugging Face (founder's wording, sign-up + terms pages, paste-a-key or device flow, checks the gated file, saves the token; Skip keeps starter voices) → Lantern is lit (Chrome Web Store button, how-to tips, start-at-login switch). Every screen has "Read this to me".
- **Updates:** the server ships inside the app; on launch a changed `requirements.txt` re-runs pip in the background and restarts the server.
- **Testing hooks:** `LANTERN_HOME`, `LANTERN_PORT`, `--setup-cli` (headless setup + self-test incl. crash-restart; `LANTERN_LANGUAGES=en,es`), `--render-shots <dir>` (screens → `docs/design/build-shots/installer-*.png`), `--hf-verify` (token on stdin, prints the verdict only), `LANTERN_DEV_PYTHON` (skip the Python download). Measured 2026-12-10 on ~9 MB/s: core setup 80 s, ~470 MB downloaded, 1.4 GB on disk (venv 1.1 GB); Spanish added 49 s / ~750 MB.
- **Needs the founder:** Apple Developer ID + notary profile; HF OAuth app (client id); Chrome Web Store URL + extension id (`Config.swift`); the real website URL; bundle id (`app.lanternreader.mac`, placeholder). Intel Macs can't run torch ≥ 2.5, so they get a friendly "needs Apple silicon" message.
