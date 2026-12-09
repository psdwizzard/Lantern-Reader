# Voices

`voices.json` stores editable details for custom voices and favorite flags for built-in
starter voices. It is created on the first edit and written atomically. Existing WAVs
without an entry appear with a name and sex inferred from their filename. Deleted
custom voices and their details are kept in `.trash/` for restoration.

Drop reference clips here to clone a voice. Built-in starter voices are available
without reference clips.

- **Format:** `.wav` (any sample rate; Pocket TTS resamples to 24 kHz).
- **Length:** 10–30 seconds. Longer clips are trimmed to the first 30 s.
- **Quality:** one speaker, clean speech, no music or background noise. The clip's
  tone and pacing carry over to the cloned voice, so pick a calm, natural read.
- **Name:** the filename becomes the voice name. `Ada.wav` shows up as `Ada`.

The server picks up new files right away: click **Refresh List** in the extension
popup. The first sentence in a new voice takes 1–2 s extra while the clip is encoded;
after that the voice is cached in `server/.voice_cache/`.

To use a folder elsewhere, set `VOICES_DIR` before starting the launcher.

Only clone voices you have the right to use.
