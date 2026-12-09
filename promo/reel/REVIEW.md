# Review: Pocket Read Aloud reel v4

**Render:** `renders/pocket-read-aloud-reel-v4.mp4`. 1920x1080, 30 fps, 58.4 s, -16.1 LUFS.

## v4 changes (feedback on v3)
- No real voice names on screen: comment tags, the voice list and the playlist checkboxes show Voice 1–5.
- The M_Theo voice is gone; comment 1 uses another voice.
- Playlists: pick the "Comments" set, hear two comments in two voices, then see how the set is built (name, tick, save).
- Dictionary: one example. sunnyplot says "Oh, that's great. Maybe I should try that with my basil." It is read with the model's wrong "basil". The entry basil → bay-zil is added, and the same comment is read again.
  - Whisper hears both takes as "basil" (it guesses from context), so only a listen can confirm the difference.
- The Finder drag-and-drop scene is gone. A callout says "Easily add any voice to your voices folder with just 30 seconds of audio." while the last comment is read.

---

## Previous: reel v3

**Render:** `renders/pocket-read-aloud-reel-v3.mp4`. 1920x1080, 30 fps, 63.3 s, -17.4 LUFS (loudnorm target -16).

## v3 changes (feedback: the TTS couldn't say "basil", and it was the first word)
- The page is now "How to grow tomatoes on a balcony" (gardennotes.blog/balcony-tomatoes), with a new photo `assets/tomato-2.png` (fal `google/nano-banana-2.1`).
- All five spoken lines were rewritten for tomatoes and regenerated on the local Pocket TTS server. Whisper large-v3-turbo transcribes every line in the final mix correctly.
- Everything after the first comment moved 0.8 s later to fit the slightly longer lines.
- The end-card music now starts earlier in the bed, so it doesn't run out before the end.
- Basil takes are backed up in `assets/vo/basil-v2/`.

---

## Previous: reel v2

**Render:** `renders/pocket-read-aloud-reel-v2.mp4`. 1920x1080, 30 fps, 62.5 s.
**Responds to v1 feedback:** too fast to follow, no feature explanations, music too loud.

**What changed from v1**
- **Five chapters,** each with an explainer panel bottom-left: Read anything / Fast, All local, Playlists (create the set, then comments), Dictionary, Add any voice.
- **Camera zooms 1.35x on the popup** for every settings step; the cursor moves at 0.3–0.55 s per step and holds between steps.
- **Playlists are shown end to end:** name typed, four voices ticked, Save Playlist, back to Server, pick "Set: Comments".
- **Dictionary entries are typed out** (lol → laugh out loud, imo → in my opinion), then the comment is read.
- **Add a voice:** Finder drop, Refresh List, pick F_Elizabeth, and she reads a fourth comment (new line c4).
- **New music bed:** bed C, fal `elevenlabs/music/v2.5`, 60 s, soft. Volume 0.06 under the voices, 0.16 on the end card.

**Measured**
- `check` passes.
- Voice sections sit at about −18 to −21 dB short-term, against music-only stretches at about −35 dB.
- Mix is −17.4 LUFS, −1.1 dBTP.
- Whisper on the final mix hears every line. It mishears "Pinch" as "Watch" and drops "Best" in c4; the isolated clips transcribe correctly.

**Not checked**
- Nobody has heard it yet.

**Tooling**
- `tools/popups.py`: the popup states, built from the real popup.html structure.
- `tools/page_script.js`: the timeline.
- `tools/build.py`: injects the scoped real style.css. `python3 tools/build.py --measure` writes a native-size measurement page.

**Warnings kept on purpose**
- `line_unread` on popup headers while they zoom past.
- `dead_stretch` at 4–7 s: holding still while the first voice plays.
- `text_below_floor`: the zoomed popup is about 2.2x the real UI.
