"""Pocket Read Aloud local TTS server: Kyutai Pocket TTS with voice cloning.

API (compatible with the XTTS api server the extension originally used):
  GET  /speakers                      -> [{name, voice_id, preview_url}]
  GET  /speakers_list                 -> ["name", ...]
  POST /tts_to_audio/  {text, speaker_wav, language} -> audio/wav
  GET  /tts_stream?text=&speaker_wav=&language=      -> streamed audio/wav
Relay-mode aliases (same server behind a tunnel):
  GET  /api/tts/speakers
  POST /api/tts/synthesize  {text, voiceId, language} -> audio/wav

Config (env vars, see run.sh): VOICES_DIR, HOST, PORT, WARM_VOICE.
"""
import io
import logging
import os
import struct
import threading
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel

from pocket_tts import TTSModel
from pocket_tts.models.model_state import export_model_state

from normalize import normalize

log = logging.getLogger("readaloud")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

ROOT = Path(__file__).resolve().parent
VOICES_DIR = Path(os.environ.get("VOICES_DIR", ROOT / "voices")).expanduser()
CACHE_DIR = ROOT / ".voice_cache"

# ── Model ────────────────────────────────────────────────────────────────────
t0 = time.perf_counter()
tts = TTSModel.load_model(language="english")
if not tts.has_voice_cloning:
    raise SystemExit(
        "Pocket TTS loaded WITHOUT voice cloning (gated weights not accessible).\n"
        "Accept the terms at https://huggingface.co/kyutai/pocket-tts and run `hf auth login`."
    )
SR = tts.sample_rate
log.info("Pocket TTS loaded in %.1fs (sample rate %d, cpu threads %d)",
         time.perf_counter() - t0, SR, torch.get_num_threads())

# One generation at a time: the model is not thread-safe, and the CPU is the bottleneck anyway.
gen_lock = threading.Lock()
_states: dict[str, object] = {}


def list_voices() -> list[str]:
    if not VOICES_DIR.is_dir():
        return []
    return sorted(p.stem for p in VOICES_DIR.glob("*.wav") if not p.name.startswith("."))


def voice_path(voice_id: str) -> Path:
    name = Path(voice_id).name  # strip any directories a client sends
    if name.lower().endswith(".wav"):
        name = name[:-4]
    p = VOICES_DIR / f"{name}.wav"
    if not p.is_file():
        raise HTTPException(404, f"Unknown voice '{voice_id}'. See GET /speakers.")
    return p


def voice_state(voice_id: str):
    """Voice conditioning state: memory cache -> .safetensors disk cache -> encode the wav."""
    wav = voice_path(voice_id)
    key = f"{wav.stem}-{int(wav.stat().st_mtime)}"
    if key in _states:
        return _states[key]
    CACHE_DIR.mkdir(exist_ok=True)
    cached = CACHE_DIR / f"{key}.safetensors"
    t = time.perf_counter()
    if cached.exists():
        state = tts.get_state_for_audio_prompt(cached)
        how = "loaded cached"
    else:
        # truncate=True caps long reference clips at 30 s (Pocket TTS resamples to 24 kHz itself).
        state = tts.get_state_for_audio_prompt(wav, truncate=True)
        export_model_state(state, cached)
        how = "encoded"
    log.info("voice %s: %s in %.2fs", wav.stem, how, time.perf_counter() - t)
    _states[key] = state
    return state


def synth_chunks(text: str, voice_id: str):
    """Yield float32 numpy chunks for text in the given voice."""
    spoken = normalize(text)
    if not spoken:
        return
    with gen_lock:
        state = voice_state(voice_id)
        for a in tts.generate_audio_stream(state, spoken, copy_state=True):
            yield a.detach().float().cpu().numpy().reshape(-1)


def synth_wav(text: str, voice_id: str) -> bytes:
    t = time.perf_counter()
    chunks = list(synth_chunks(text, voice_id))
    audio = np.concatenate(chunks) if chunks else np.zeros(int(SR * 0.1), np.float32)
    buf = io.BytesIO()
    sf.write(buf, np.clip(audio, -1, 1), SR, format="WAV", subtype="PCM_16")
    took = time.perf_counter() - t
    log.info("tts %d chars -> %.2fs audio in %.2fs (%.1fx) [%s]",
             len(text), len(audio) / SR, took, (len(audio) / SR) / max(took, 1e-6), voice_id)
    return buf.getvalue()


def wav_header(sr: int) -> bytes:
    # Streaming WAV header with "unknown" (max) sizes; players read until the stream ends.
    data_size = 0xFFFFFFFF - 36
    return (b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE" +
            b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, sr, sr * 2, 2, 16) +
            b"data" + struct.pack("<I", data_size))


# ── HTTP ─────────────────────────────────────────────────────────────────────
app = FastAPI(title="Pocket Read Aloud")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


class TTSRequest(BaseModel):
    text: str
    speaker_wav: str
    language: str = "en"


class RelayRequest(BaseModel):
    text: str
    voiceId: str
    language: str = "en"


def speakers_payload():
    return [{"name": v, "voice_id": v, "preview_url": f"/sample/{v}.wav"} for v in list_voices()]


@app.get("/speakers")
def speakers():
    return speakers_payload()


@app.get("/speakers_list")
def speakers_list():
    return list_voices()


@app.get("/sample/{name}")
def sample(name: str):
    return FileResponse(voice_path(name), media_type="audio/wav")


@app.post("/tts_to_audio/")
def tts_to_audio(req: TTSRequest):
    return Response(synth_wav(req.text, req.speaker_wav), media_type="audio/wav")


@app.get("/tts_stream")
def tts_stream(text: str = Query(), speaker_wav: str = Query(), language: str = Query("en")):
    voice_path(speaker_wav)  # 404 before streaming starts

    def gen():
        yield wav_header(SR)
        for a in synth_chunks(text, speaker_wav):
            yield (np.clip(a, -1, 1) * 32767).astype("<i2").tobytes()

    return StreamingResponse(gen(), media_type="audio/wav")


@app.get("/api/tts/speakers")
def relay_speakers():
    return speakers_payload()


@app.post("/api/tts/synthesize")
def relay_synthesize(req: RelayRequest):
    return Response(synth_wav(req.text, req.voiceId), media_type="audio/wav")


@app.get("/health")
def health():
    return {"ok": True, "model": "kyutai/pocket-tts", "voices": len(list_voices()),
            "voices_dir": str(VOICES_DIR), "cached_voices": len(_states)}


@app.on_event("startup")
def warm_up():
    # Run one tiny generation so the first real request is fast.
    voices = list_voices()
    if not voices:
        log.warning("No voices in %s. Add .wav reference clips or set VOICES_DIR.", VOICES_DIR)
        return
    warm = os.environ.get("WARM_VOICE") or voices[0]
    try:
        synth_wav("Ready.", warm)
        log.info("Warm-up done with voice %s. %d voices available from %s", warm, len(voices), VOICES_DIR)
    except Exception as e:  # don't block startup on a bad clip
        log.warning("Warm-up failed for %s: %s", warm, e)
