# Progress

Plan: `docs/plan.md` (v2, written as Lantern Reader; product is now **Sunlit**). Design: `docs/design/spec.md` + `docs/design/mockups/`.

## Done (2026-12-09)
- [x] Reading fixes: a new selection stops the old read (server drops superseded chunks, 409); right-click always restarts; per-site voices (first version, Sites tab, being replaced by the new UI)
- [x] Research: ElevenReader/competitors, licences (starter voices, fonts, models), names → **Lantern Reader**
- [x] Design spec + mockups by Fable (amber/ink, lantern logo)
- [x] Phase 1a server voice library: `/voices` list/preview/upload/edit/delete+trash/restore, voices.json metadata, 19 starter voices (`starter-*`, open download), runs without cloning (starters only), CORS limited to extensions/localhost, starter prefetch outside gen_lock. Tests: `server/tests/` (9 passing)
- [x] Phase 1b languages: en/es/fr/de/it/pt/nl Pocket TTS models load lazily; local MarianMT translation (`server/translation.py`, pivot via English); `/languages`, `/translate`, `POST /languages/{code}/prepare`
- [x] Shared UI foundation: `extension/ui/` tokens.css, components.css, fonts.css, settings.js (chrome.storage.sync), api.js; bundled fonts in `extension/fonts/` (OFL)

- [x] Phase 2 Voice Library + Add-a-voice wizard (read-aloud script, mic/computer audio, quality check, consent) + Mixes (`extension/library.*`, `ui/voice-wizard.js`, `ui/wav.js`, `ui/hear.js`, `ui/look.js`)
- [x] Phase 3 popup + Settings (About, hidden Emerald theme: click the About logo 5x) + pitch-preserving speed + Read in (ask before download) + per-site switch + chrome.storage.sync; manifest renamed Lantern Reader 2.0.0
- [x] Phase 7 website draft (`website/`, US English, TODO(founder) placeholders)
- [x] Phase 6 research (in plan); Kyutai email draft `docs/kyutai-email-draft.md`
- [x] Server: languages report installed/downloading/download_mb incl. per-language starter voices; English always installed

## Done (2026-12-10)
- [x] Phase 4 reading help: sentence + word highlight (median ~60 ms timing error), mini-player with Back one sentence, ruler, Alt-click a word, Clean page (Readability)
- [x] Phase 5 rename: README, CREDITS.md, server/launcher strings, lantern icons; GitHub repo renamed to psdwizzard/Lantern-Reader (remote updated)
- [x] Phase 6 macOS: menu-bar app + first-run setup + DMG (`installer/macos/build.sh` -> `dist/`), tested end to end on port 8040 (80 s, ~470 MB, 1.4 GB on disk)
- [x] Independent review (20 findings) fixed: server requires `X-Lantern: 1` + allowed Origin, no downloads outside `/languages/{code}/prepare`, per-client superseding, path validation, num2words overflow, `>>por<<` for en->pt, metadata locks; extension: one read at a time, resume after long pause / SW restart, clipboard only on Google Docs (offscreen), safe dictionary regex, error messages for failed reads, per-key sync migration + "Couldn't save", shared baseUrl, no translating unsupported languages, dynamic web-accessible fonts, isTrusted checks, one shared preview player. Server tests: 13 passing

## Done (2026-12-12)
- [x] Website live over HTTPS at lanternreader.net
- [x] Renamed to **Sunlit** after a name clash with lanternreader.com, with names vetted for domains, app stores and trademarks
- [x] Bookcloth identity (`docs/design/sunlit/`) applied to the extension, site and Mac app; design-review fixes done

## Not started / open
- [ ] Kenneth buys sunlitreader.com. Then: move the Pages custom domain and DNS, rename the GitHub repo to Sunlit, and update the URLs (README, site, CREDITS, the Kyutai email)
- [ ] Trademark attorney check on "Sunlit"
- [ ] Real-Chrome test of the redesigned extension
- [ ] Load the updated extension in Chrome and test end to end (browser-only parts untested: offscreen clipboard, 30 s pause, SW restart, dynamic font URLs, mini-player messages)
- [ ] Phase 6 Windows installer + tray app (test on Kenneth's PC); Chrome Web Store listing
- [ ] Server `CACHE_DIR` env var (the Mac app currently runs a copy of the server from Application Support)
- [ ] Untested: tab fallback player, relay mode, wizard read-aloud loop, computer-audio capture, HF OAuth sign-in, start at login
- [ ] Website hosting: lanternreader.net exists on DreamHost (DNS only); DreamHost API key in 1Password (Employee/dreamhost, Bearer auth, api.dreamhost.com/v1). Waiting on Kenneth: publish now or hold
- [ ] Kenneth: Apple Developer ID, HF OAuth app, Chrome Web Store account, Kyutai email, trademark check, "Why we built this" text, new reel with the new name

## Notes
- The live server on :8020 runs from this checkout (`nohup ./run.sh > server.log`); restart it after server changes.
- First use of a new language downloads ~440 MB (plus ~300 MB per translation model); slow on this connection.
