# Credits

Sunlit is free and open source (MIT). It stands on the work of these people and
projects. Thank you.

## Speech
- **Kyutai Pocket TTS** — the voice model. Code MIT; model weights CC-BY-4.0.
  <https://github.com/kyutai-labs/pocket-tts>
  - Starter voices and the no-cloning model: `kyutai/pocket-tts-without-voice-cloning` (CC-BY-4.0).
  - Voice cloning: `kyutai/pocket-tts` (CC-BY-4.0, gated; you accept Kyutai's terms on Hugging Face).
  - Kyutai's rules apply: only clone a voice with the speaker's permission, and never to deceive
    or impersonate anyone.

## Starter voices
The starter voices ship as Kyutai's pre-computed voice embeddings. Their source recordings are:
- **VCTK corpus** (CSTR, University of Edinburgh) — CC-BY-4.0.
- **Voice-Zero** (readings from LibriVox, public domain) — CC0.
- **The Voice Donation Project** — CC0.
- **Alba MacKenna** — CC-BY-4.0.

Left out on purpose: `cosette` and `jean` (non-commercial licence) and any Kyutai voice whose
licence we could not verify.

## Reading in other languages
- **MarianMT "opus-mt" translation models** by Helsinki-NLP (University of Helsinki), via
  Hugging Face Transformers. Most are CC-BY-4.0; `opus-mt-ROMANCE-en` is Apache-2.0.
  <https://github.com/Helsinki-NLP/Opus-MT>

## Letters (fonts, all SIL Open Font License 1.1)
- **OpenDyslexic** by Abbie Gonzalez.
- **Lexend** by Bonnie Shaver-Troup, Thomas Jockin and the Lexend project.
- **Atkinson Hyperlegible** by the Braille Institute of America.
- **Young Serif** by Bastien Sozeau (noirblancrouge) and the Young Serif Project Authors. Used for the
  Sunlit name and big headings. <https://github.com/noirblancrouge/YoungSerif>

Licence texts are in `extension/fonts/` and `website/assets/fonts/`.

## Code
- **Mozilla Readability** 0.6.0 (Apache-2.0) — powers "Clean page". `extension/vendor/Readability.js`.
- **FastAPI**, **Uvicorn**, **PyTorch**, **Hugging Face Transformers / Hub** — the local server.

## People
- Thanks to **[fal.ai](https://fal.ai)** for their help in developing this project.
- Sunlit grew out of [XTTS Read Aloud](https://github.com/psdwizzard/XTTS-Read-Aloud),
  Pocket Read Aloud and Lantern Reader.
