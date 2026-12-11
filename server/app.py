"""Sunlit local TTS server: Kyutai Pocket TTS with voice cloning.

API (compatible with the XTTS api server the extension originally used):
  GET  /speakers                      -> [{name, voice_id, preview_url}]
  GET  /speakers_list                 -> ["name", ...]
  POST /tts_to_audio/  {text, speaker_wav, language} -> audio/wav
  GET  /tts_stream?text=&speaker_wav=&language=      -> streamed audio/wav
Relay-mode aliases (same server behind a tunnel):
  GET  /api/tts/speakers
  POST /api/tts/synthesize  {text, voiceId, language} -> audio/wav

Config (env vars, see run.sh): VOICES_DIR, HOST, PORT, WARM_VOICE, PREPARE_VOICES.
"""
import io
import logging
import os
import struct
import collections
import json
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Query, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse, JSONResponse
from pydantic import BaseModel

from pocket_tts import TTSModel
from pocket_tts.models.model_state import export_model_state
from pocket_tts.utils.utils import download_if_necessary, get_predefined_voice

from normalize import normalize
from translation import Superseded, translate

log = logging.getLogger("readaloud")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

ROOT = Path(__file__).resolve().parent
VOICES_DIR = Path(os.environ.get("VOICES_DIR", ROOT / "voices")).expanduser()
CACHE_DIR = ROOT / ".voice_cache"

# ── Model ────────────────────────────────────────────────────────────────────
t0 = time.perf_counter()
tts = TTSModel.load_model(language="english")
CLONING = tts.has_voice_cloning
if not CLONING:
    log.warning("Voice cloning model is not set up; starter voices remain available.")
SR = tts.sample_rate
log.info("Pocket TTS loaded in %.1fs (sample rate %d, cpu threads %d)",
         time.perf_counter() - t0, SR, torch.get_num_threads())

# One generation at a time: the model is not thread-safe, and the CPU is the bottleneck anyway.
gen_lock = threading.Lock()
_states: dict[str, object] = {}
LANGUAGES = {"en": "English", "es": "Spanish", "fr": "French", "de": "German",
             "it": "Italian", "pt": "Portuguese", "nl": "Dutch"}
_models = {"en": tts}
_model_locks = {code: threading.Lock() for code in LANGUAGES}
metadata_lock = threading.RLock()
STARTERS = dict.fromkeys("anna vera fantine eponine azelma mary jane eve alba caro_davy".split(), "female")
STARTERS.update(dict.fromkeys("charles paul george michael javert marius bill_boerst peter_yearsley stuart_bell".split(), "male"))
VOICE_FIELDS = {"name", "sex", "accent", "age", "style", "language", "notes", "favorite", "source", "created"}
PREVIEW_TEXT = "Hi! This is how I sound when I read to you."
PREVIEW_TEXTS = {"en": PREVIEW_TEXT, "es": "¡Hola! Así sueno cuando te leo en voz alta.",
                 "fr": "Bonjour ! Voici ma voix quand je lis pour vous.",
                 "de": "Hallo! So klinge ich, wenn ich dir vorlese.",
                 "it": "Ciao! Questa è la mia voce quando leggo per te.",
                 "pt": "Olá! Esta é a minha voz quando leio para você.",
                 "nl": "Hallo! Zo klink ik als ik je voorlees."}
NO_CLONING = {"error": "voice_model_not_set_up", "message": "Adding and using your own voices needs the one-time voice model setup."}

# Request activity, so background voice preparation always gives way to reading.
_activity = threading.Condition()
_waiting = 0                      # requests queued for or holding gen_lock
_last_request = time.monotonic()  # when the last request finished
IDLE_BEFORE_PREP_S = 2.0

# The extension tags every request with the id of the read it belongs to. When a
# new read starts, requests from older reads are dropped, even mid-generation, so
# the new read doesn't wait behind audio nobody will hear.
_latest_read: collections.OrderedDict[str, str] = collections.OrderedDict()
_replaced: collections.deque = collections.deque(maxlen=64)  # (client, read) pairs


def language_code(value: str) -> str:
    value = value.strip().lower()
    for code, name in LANGUAGES.items():
        if value in (code, name.lower()):
            return code
    voice_error("unsupported_language", f"Unsupported language '{value}'. Choose en, es, fr, de, it, pt or nl.")


# Download sizes (MB) so the extension can ask before downloading anything.
TTS_MODEL_MB = 210
_preparing: set[str] = set()   # languages being downloaded/loaded by prepare_language


def _hub_cache() -> Path:
    from huggingface_hub import constants
    return Path(constants.HF_HUB_CACHE)


def language_installed(lang: str) -> bool:
    """True if this language's voice model is already on disk (no download needed)."""
    name = LANGUAGES[lang].lower()
    model_on_disk = lang in _models or any(_hub_cache().glob(f"models--kyutai--pocket-tts*/snapshots/*/languages/{name}/model.safetensors"))
    # English is the base language: its starter voices download by themselves at startup.
    return model_on_disk and (lang == "en" or starters_installed(lang))


def translator_status(source: str, target: str) -> tuple[bool, int]:
    """(installed, download MB) for the translation models needed from source to target."""
    from translation import MODELS, route
    installed, mb = True, 0
    for pair in route(source, target):
        repo = MODELS[pair]
        folder = _hub_cache() / ("models--" + repo.replace("/", "--"))
        if not any(folder.glob("snapshots/*/*.safetensors")) and not any(folder.glob("snapshots/*/pytorch_model.bin")):
            installed = False
            mb += 930 if "tc-big" in repo else 315
    return installed, mb


def get_model(lang: str):
    lang = language_code(lang)
    with _model_locks[lang]:
        if lang not in _models:
            started = time.perf_counter()
            _models[lang] = TTSModel.load_model(language=LANGUAGES[lang].lower())
            log.info("Pocket TTS %s loaded in %.2fs", lang, time.perf_counter() - started)
    return _models[lang]


def claim_read(read_id: str | None, client_id: str = ""):
    """Record read_id as the newest read; return a check that is true once it is replaced."""
    if not read_id:
        return lambda: False
    with _activity:
        previous = _latest_read.get(client_id)
        if read_id != previous and (client_id, read_id) not in _replaced:
            if previous:
                _replaced.append((client_id, previous))
            _latest_read[client_id] = read_id
        if client_id in _latest_read:
            _latest_read.move_to_end(client_id)
        while len(_latest_read) > 64:
            _latest_read.popitem(last=False)
    return lambda: _latest_read.get(client_id) != read_id


def list_voices() -> list[str]:
    if not VOICES_DIR.is_dir():
        return []
    return sorted(p.stem for p in VOICES_DIR.glob("*.wav") if not p.name.startswith("."))


def all_voice_ids() -> list[str]:
    return (list_voices() if CLONING else []) + [f"starter-{name}" for name in STARTERS]


def voice_error(code: str, message: str, status: int = 400):
    raise HTTPException(status, detail={"error": code, "message": message})


def require_cloning():
    if not CLONING:
        voice_error(NO_CLONING["error"], NO_CLONING["message"], 503)


def metadata_path() -> Path:
    return VOICES_DIR / "voices.json"


def read_metadata() -> dict:
    with metadata_lock:
        return _read_metadata()


def _read_metadata() -> dict:
    path = metadata_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text())
        if not isinstance(data, dict):
            raise ValueError("expected object")
        return data
    except (OSError, ValueError) as exc:
        log.warning("Could not read %s: %s", path, exc)
        return {}


def edit_metadata(change):
    with metadata_lock:
        path = metadata_path()
        data = _read_metadata()
        if path.exists():
            try:
                json.loads(path.read_text())
            except (OSError, ValueError):
                os.replace(path, path.with_name("voices.json.bad"))
        result = change(data)
        VOICES_DIR.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"voices.json.{threading.get_ident()}.tmp")
        try:
            tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
        return result


def display_name(voice_id: str) -> str:
    return re.sub(r"^[FM]_", "", voice_id).replace("_", " ")


def voice_object(voice_id: str, data: dict | None = None) -> dict:
    starter = voice_id.startswith("starter-") and voice_id[8:] in STARTERS
    name = voice_id[8:] if starter else voice_id
    meta = (data if data is not None else read_metadata()).get(voice_id, {})
    if not isinstance(meta, dict):
        meta = {}
    defaults = {"name": name.replace("_", " ").title() if starter else display_name(name),
                "sex": STARTERS[name] if starter else ("female" if name.startswith("F_") else "male" if name.startswith("M_") else ""),
                "accent": "", "age": "", "style": "", "language": "en", "notes": "",
                "favorite": False, "source": "starter" if starter else "existing", "created": ""}
    defaults.update({k: v for k, v in meta.items() if k in VOICE_FIELDS and (not starter or k == "favorite")})
    return {"id": voice_id, **defaults, "kind": "starter" if starter else "custom",
            "preview_url": f"/voices/{voice_id}/preview"}


def check_voice(voice_id: str):
    valid_id(voice_id)
    if voice_id.startswith("starter-") and voice_id[8:] in STARTERS:
        return
    require_cloning()
    voice_path(voice_id)


def slug(name: str) -> str:
    value = re.sub(r"[^A-Za-z0-9_-]+", "_", name.strip()).strip("_-")[:40]
    if not value:
        voice_error("invalid_name", "Please give this voice a name with letters or numbers.")
    return value


def available_id(base: str) -> str:
    candidate, n = base, 2
    while (VOICES_DIR / f"{candidate}.wav").exists() or candidate in STARTERS or candidate.startswith("starter-"):
        suffix = f"_{n}"
        candidate = base[:40-len(suffix)] + suffix
        n += 1
    return candidate


def prepare_one_voice(wav: Path):
    with _activity:
        while _waiting or time.monotonic() - _last_request < IDLE_BEFORE_PREP_S:
            _activity.wait(timeout=IDLE_BEFORE_PREP_S)
    with gen_lock:
        if wav.exists() and not cache_file(wav).exists():
            try:
                encode_to_cache(wav)
            except Exception as exc:
                log.warning("Could not prepare voice %s: %s", wav.stem, exc)


def read_upload(file: UploadFile) -> tuple[np.ndarray, int]:
    raw = file.file.read(25 * 1024 * 1024 + 1)
    if len(raw) > 25 * 1024 * 1024:
        voice_error("file_too_large", "Please choose an audio file smaller than 25 MB.", 413)
    try:
        audio, sr = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    except (RuntimeError, ValueError):
        voice_error("invalid_audio", "Please choose a readable audio file, such as WAV, FLAC, or OGG.")
    if not 3 <= len(audio) / sr <= 300:
        voice_error("invalid_duration", "Please use a recording between 3 seconds and 5 minutes long.")
    audio = audio.mean(axis=1)
    if float(np.sqrt(np.mean(audio.astype(np.float64) ** 2))) < 0.001:
        voice_error("silent_audio", "This recording is too quiet. Please use a clear voice recording.")
    threshold = max(0.001, float(np.max(np.abs(audio))) * 0.01)
    active = np.flatnonzero(np.abs(audio) > threshold)
    audio = audio[active[0]:active[-1] + 1][:30 * sr]
    return audio, sr


def voice_path(voice_id: str) -> Path:
    valid_id(voice_id)
    name = voice_id
    if name.lower().endswith(".wav"):
        name = name[:-4]
    p = VOICES_DIR / f"{name}.wav"
    if not p.is_file():
        raise HTTPException(404, f"Unknown voice '{voice_id}'. See GET /speakers.")
    return p


def valid_id(value: str):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", value) or value.startswith(".") or ".." in value:
        voice_error("invalid_id", "Invalid voice identifier.")


def require_installed(lang: str):
    if lang != "en" and not language_installed(lang):
        raise HTTPException(409, detail={"error": "language_not_installed", "language": lang,
                                         "message": f"Prepare {LANGUAGES[lang]} before reading."})


def require_translation(source: str | None, target: str):
    if source and source != target and not translator_status(source, target)[0]:
        raise HTTPException(409, detail={"error": "language_not_installed", "language": target,
                                         "message": f"Prepare translation from {source} to {target} before reading."})


def cache_file(wav: Path, lang: str = "en") -> Path:
    suffix = "" if lang == "en" else f"-{lang}"
    return CACHE_DIR / f"{wav.stem}-{int(wav.stat().st_mtime)}{suffix}.safetensors"


def encode_to_cache(wav: Path, lang: str = "en"):
    """Encode a reference clip and save it to the disk cache. Caller holds gen_lock."""
    CACHE_DIR.mkdir(exist_ok=True)
    model = _models[lang]
    # truncate=True caps long reference clips at 30 s (Pocket TTS resamples to 24 kHz itself).
    try:
        state = model.get_state_for_audio_prompt(wav, truncate=True)
    except Exception:
        # Pocket TTS's loader only reads plain PCM WAVs. Convert anything else soundfile can read
        # (32-bit float, 24-bit, ...) to a temporary 16-bit copy and retry.
        import tempfile
        audio, sr = sf.read(wav, dtype="float32", always_2d=True)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            sf.write(tmp.name, audio.mean(axis=1), sr, subtype="PCM_16")
        try:
            state = model.get_state_for_audio_prompt(Path(tmp.name), truncate=True)
        finally:
            os.unlink(tmp.name)
    export_model_state(state, cache_file(wav, lang))
    return state


def is_starter(voice_id: str) -> bool:
    return voice_id.startswith("starter-") and voice_id[8:] in STARTERS


def fetch_starter(voice_id: str, lang: str = "en", preparing: bool = False) -> Path:
    """Download a starter voice's embedding (~6 MB) if needed. Never call this while holding gen_lock."""
    if not preparing:
        require_installed(lang)
    return download_if_necessary(get_predefined_voice(LANGUAGES[lang].lower(), voice_id[8:]))


STARTERS_MB = 115  # 19 starter embeddings x ~6 MB, per language


def starters_installed(lang: str) -> bool:
    name = LANGUAGES[lang].lower()
    found = {p.stem for p in _hub_cache().glob(
        f"models--kyutai--pocket-tts-without-voice-cloning/snapshots/*/languages/{name}/embeddings/*.safetensors")}
    return set(STARTERS) <= found


def prefetch_starters(lang: str = "en"):
    """Download every starter voice for a language so none of them is slow the first time."""
    t0, failed = time.perf_counter(), 0
    for name in STARTERS:
        try:
            fetch_starter(f"starter-{name}", lang, preparing=True)
        except Exception as exc:  # offline is fine; each voice downloads on first use instead
            failed += 1
            log.warning("Could not download starter voice %s: %s", name, exc)
    log.info("Starter voices (%s) ready (%d of %d) in %.0fs.", lang, len(STARTERS) - failed, len(STARTERS), time.perf_counter() - t0)


def voice_state(voice_id: str, lang: str = "en", starter_path: Path | None = None):
    """Voice conditioning state: memory cache -> .safetensors disk cache -> encode the wav."""
    model = _models[lang]
    if is_starter(voice_id):
        key = f"{lang}:{voice_id}"
        if key not in _states:
            _states[key] = model.get_state_for_audio_prompt(starter_path)
        return _states[key]
    if not model.has_voice_cloning or (lang == "en" and not CLONING):
        voice_error(NO_CLONING["error"], NO_CLONING["message"], 503)
    wav = voice_path(voice_id)
    cached = cache_file(wav, lang)
    key = cached.stem
    if key in _states:
        return _states[key]
    t = time.perf_counter()
    if cached.exists():
        state = model.get_state_for_audio_prompt(cached)
        how = "loaded cached"
    else:
        state = encode_to_cache(wav, lang)
        how = "encoded"
    log.info("voice %s: %s in %.2fs", wav.stem, how, time.perf_counter() - t)
    _states[key] = state
    return state


def synth_chunks(text: str, voice_id: str, stale=lambda: False, language: str = "en"):
    """Yield float32 numpy chunks for text in the given voice. Raises Superseded if stale() turns true."""
    global _waiting, _last_request
    lang = language_code(language)
    spoken = normalize(text, lang)
    if not spoken:
        return
    model = get_model(lang)
    starter_path = None
    if is_starter(voice_id):
        try:
            starter_path = fetch_starter(voice_id, lang)
        except Exception as exc:
            log.warning("Starter voice %s (%s) unavailable: %s", voice_id, lang, exc)
            voice_error("voice_download_failed", "This voice needs a quick download first. "
                        "Check your internet connection, then try again.", 503)
    with _activity:
        _waiting += 1
    try:
        with gen_lock:
            if stale():
                raise Superseded()
            state = voice_state(voice_id, lang, starter_path)
            for a in model.generate_audio_stream(state, spoken, copy_state=True):
                if stale():
                    raise Superseded()
                yield a.detach().float().cpu().numpy().reshape(-1)
    finally:
        with _activity:
            _waiting -= 1
            _last_request = time.monotonic()
            _activity.notify_all()


def prepare_all_voices():
    """Background thread: encode every voice that isn't in the disk cache yet, one at a time,
    only while nobody is reading. A request arriving mid-encode waits at most ~2 s once."""
    if not CLONING:
        return
    todo = [VOICES_DIR / f"{v}.wav" for v in list_voices()]
    todo = [w for w in todo if not cache_file(w).exists()]
    if not todo:
        log.info("All %d voices already prepared.", len(list_voices()))
        return
    log.info("Preparing %d voice%s in the background (pauses whenever you're reading)...", len(todo), "" if len(todo) == 1 else "s")
    t0, done, failed = time.perf_counter(), 0, 0
    for wav in todo:
        with _activity:  # wait for a quiet moment
            while _waiting or time.monotonic() - _last_request < IDLE_BEFORE_PREP_S:
                _activity.wait(timeout=IDLE_BEFORE_PREP_S)
        with gen_lock:
            if cache_file(wav).exists():  # a request got to it first
                continue
            try:
                encode_to_cache(wav)  # disk only; not kept in memory until used
                done += 1
            except Exception as e:  # a bad clip shouldn't stop the rest
                failed += 1
                log.warning("Could not prepare voice %s: %s", wav.stem, e)
    log.info("Voice preparation finished: %d prepared, %d failed, in %.0fs.",
             done, failed, time.perf_counter() - t0)


def synth_wav(text: str, voice_id: str, stale=lambda: False, language: str = "en") -> bytes:
    t = time.perf_counter()
    chunks = list(synth_chunks(text, voice_id, stale, language))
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
app = FastAPI(title="Sunlit")
ALLOW_ORIGIN = re.compile(r"^(chrome-extension://[a-p]{32}|http://(localhost|127\.0\.0\.1)(:\d+)?)$")
app.add_middleware(CORSMiddleware,
                   allow_origin_regex=ALLOW_ORIGIN.pattern,
                   allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"], allow_headers=["X-Sunlit", "X-Lantern", "Content-Type"])


@app.middleware("http")
async def protect_requests(request, call_next):
    origin = request.headers.get("origin")
    exempt = request.method == "GET" and request.url.path in {
        "/health", "/voices", "/languages", "/speakers", "/speakers_list", "/api/tts/speakers"}
    # Websites can't fake a chrome-extension:// Origin, so the extension is trusted by
    # its origin alone; a Sunlit or legacy Lantern header is required without Origin
    # (e.g. <audio src> or no-cors requests that browsers send without one).
    from_extension = bool(origin) and origin.startswith("chrome-extension://") and bool(ALLOW_ORIGIN.fullmatch(origin))
    if (origin and not ALLOW_ORIGIN.fullmatch(origin)) or (
            request.method != "OPTIONS" and not exempt and not from_extension
            and request.headers.get("x-sunlit") != "1" and request.headers.get("x-lantern") != "1"):
        log.warning("refused %s %s (origin=%s, x-sunlit=%s, x-lantern=%s)", request.method, request.url.path,
                    origin, request.headers.get("x-sunlit"), request.headers.get("x-lantern"))
        return JSONResponse({"error": "forbidden", "message": "This request is not allowed."}, status_code=403)
    return await call_next(request)


@app.exception_handler(HTTPException)
def json_voice_errors(request, exc):
    if isinstance(exc.detail, dict) and "error" in exc.detail:
        return JSONResponse(exc.detail, status_code=exc.status_code)
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


class TTSRequest(BaseModel):
    text: str
    speaker_wav: str
    language: str = "en"
    source_language: str | None = None
    read_id: str | None = None
    client_id: str = ""


class RelayRequest(BaseModel):
    text: str
    voiceId: str
    language: str = "en"
    sourceLanguage: str | None = None
    readId: str | None = None
    clientId: str = ""


class TranslateRequest(BaseModel):
    text: str
    source: str
    target: str


def translated_text(text: str, source: str | None, target: str, stale=lambda: False) -> str:
    if stale():
        raise Superseded()
    if source:
        source = language_code(source)
        if source != target:
            text = translate(text, source, target, stale)
    if stale():
        raise Superseded()
    return text


def synth_response(text: str, voice_id: str, read_id: str | None,
                   language: str = "en", source_language: str | None = None,
                   client_id: str = "") -> Response:
    lang = language_code(language)
    source = language_code(source_language) if source_language else None
    require_installed(lang)
    if source:
        require_installed(source)
    require_translation(source, lang)
    valid_id(voice_id)
    stale = claim_read(read_id, client_id)
    try:
        spoken = translated_text(text, source_language, lang, stale)
        return Response(synth_wav(spoken, voice_id, stale, lang), media_type="audio/wav")
    except Superseded:
        log.info("dropped a chunk from a replaced read (%d chars)", len(text))
        return Response(status_code=409, content="Superseded by a newer read")


def speakers_payload():
    return [{"name": v, "voice_id": v, "preview_url": f"/sample/{v}.wav" if not v.startswith("starter-") else f"/voices/{v}/preview"}
            for v in all_voice_ids()]


@app.get("/voices")
def voices():
    data = read_metadata()
    return {"cloning": CLONING, "voices": [voice_object(v, data) for v in all_voice_ids()]}


@app.get("/voices/{voice_id}/preview")
def preview(voice_id: str, language: str = "en"):
    valid_id(voice_id)
    lang = language_code(language)
    require_installed(lang)
    if lang != "en" and not is_starter(voice_id):
        voice_path(voice_id)
    else:
        check_voice(voice_id)
    stamp = "starter" if voice_id.startswith("starter-") else str(voice_path(voice_id).stat().st_mtime_ns)
    directory = CACHE_DIR / "previews"
    suffix = "" if lang == "en" else f"-{lang}"
    path = directory / f"{voice_id}-{stamp}{suffix}.wav"
    if not path.exists():
        audio = synth_wav(PREVIEW_TEXTS[lang], voice_id, language=lang)
        directory.mkdir(parents=True, exist_ok=True)
        tmp = directory / f".{voice_id}-{threading.get_ident()}.tmp"
        try:
            tmp.write_bytes(audio)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
    return FileResponse(path, media_type="audio/wav")


@app.post("/voices", status_code=201)
def add_voice(file: UploadFile = File(), name: str = Form(""), sex: str = Form(""),
              accent: str = Form(""), age: str = Form(""), style: str = Form(""),
              language: str = Form("en"), notes: str = Form(""), source: str = Form("file")):
    require_cloning()
    if sex not in ("", "female", "male", "other") or age not in ("", "child", "young", "adult", "older") or source not in ("file", "mic", "computer", "existing"):
        voice_error("invalid_metadata", "Please check the voice details and try again.")
    if not name.strip():
        voice_error("invalid_name", "Please give this voice a name.")
    audio, sr = read_upload(file)
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    meta = {"name": name.strip(), "sex": sex, "accent": accent, "age": age, "style": style,
            "language": language or "en", "notes": notes, "favorite": False, "source": source,
            "created": datetime.now(timezone.utc).isoformat()}
    with metadata_lock:
        voice_id = available_id(slug(name))
        wav = VOICES_DIR / f"{voice_id}.wav"
        sf.write(wav, audio, sr, subtype="PCM_16")
        edit_metadata(lambda data: data.__setitem__(voice_id, meta))
    threading.Thread(target=prepare_one_voice, args=(wav,), daemon=True, name=f"prepare-{voice_id}").start()
    return voice_object(voice_id)


@app.patch("/voices/{voice_id}")
def patch_voice(voice_id: str, changes: dict):
    check_voice(voice_id)
    starter = voice_id.startswith("starter-")
    allowed = {"favorite"} if starter else VOICE_FIELDS
    updates = {k: v for k, v in changes.items() if k in allowed}
    if starter and any(k in VOICE_FIELDS - {"favorite"} for k in changes):
        voice_error("starter_read_only", "Only a starter voice's favorite setting can be changed.")
    if "sex" in updates and updates["sex"] not in ("", "female", "male", "other"):
        voice_error("invalid_metadata", "Please choose a valid sex.")
    if "age" in updates and updates["age"] not in ("", "child", "young", "adult", "older"):
        voice_error("invalid_metadata", "Please choose a valid age.")
    def change(data):
        data.setdefault(voice_id, {}).update(updates)
    edit_metadata(change)
    return voice_object(voice_id)


@app.delete("/voices/{voice_id}")
def delete_voice(voice_id: str):
    valid_id(voice_id)
    if voice_id.startswith("starter-") and voice_id[8:] in STARTERS:
        voice_error("starter_read_only", "Starter voices cannot be deleted.")
    wav = voice_path(voice_id)
    trash = VOICES_DIR / ".trash"
    trash.mkdir(exist_ok=True)
    trash_id = f"{wav.stem}-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')}"
    os.replace(wav, trash / f"{trash_id}.wav")
    saved = edit_metadata(lambda data: data.pop(wav.stem, {}))
    with gen_lock:
        for key in list(_states):
            if key == wav.stem or key.startswith(f"{wav.stem}-") or key.endswith(f":{wav.stem}"):
                del _states[key]
    for cached in CACHE_DIR.glob(f"{wav.stem}-*.safetensors"):
        cached.unlink(missing_ok=True)
    for cached in (CACHE_DIR / "previews").glob(f"{wav.stem}-*.wav"):
        cached.unlink(missing_ok=True)
    trash_file = trash / "trash.json"
    with metadata_lock:
        try:
            records = json.loads(trash_file.read_text())
        except (OSError, ValueError):
            records = {}
        records[trash_id] = {"id": wav.stem, "metadata": saved}
        tmp = trash / "trash.json.tmp"
        tmp.write_text(json.dumps(records, indent=2))
        os.replace(tmp, trash_file)
    return {"trash_id": trash_id}


@app.post("/voices/trash/{trash_id}/restore")
def restore_voice(trash_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", trash_id) or trash_id.startswith(".") or ".." in trash_id:
        voice_error("unknown_trash", "This deleted voice could not be found.", 404)
    trash = VOICES_DIR / ".trash"
    path = trash / f"{trash_id}.wav"
    if not path.exists():
        voice_error("unknown_trash", "This deleted voice could not be found.", 404)
    trash_file = trash / "trash.json"
    with metadata_lock:
        try:
            records = json.loads(trash_file.read_text())
        except (OSError, ValueError):
            records = {}
        record = records.pop(trash_id, {"id": trash_id.rsplit("-", 1)[0], "metadata": {}})
        voice_id = available_id(record["id"])
        os.replace(path, VOICES_DIR / f"{voice_id}.wav")
        tmp = trash / "trash.json.tmp"
        tmp.write_text(json.dumps(records, indent=2))
        os.replace(tmp, trash_file)
    edit_metadata(lambda data: data.__setitem__(voice_id, record["metadata"]))
    return voice_object(voice_id)


@app.get("/speakers")
def speakers():
    return speakers_payload()


@app.get("/speakers_list")
def speakers_list():
    return all_voice_ids()


@app.get("/sample/{name}")
def sample(name: str):
    if name.endswith(".wav") and name[:-4] in all_voice_ids() and name.startswith("starter-"):
        return preview(name[:-4])
    require_cloning()
    return FileResponse(voice_path(name), media_type="audio/wav")


@app.post("/tts_to_audio/")
def tts_to_audio(req: TTSRequest):
    return synth_response(req.text, req.speaker_wav, req.read_id, req.language, req.source_language, req.client_id)


@app.get("/tts_stream")
def tts_stream(text: str = Query(), speaker_wav: str = Query(), language: str = Query("en"),
               source_language: str | None = Query(None), read_id: str | None = Query(None),
               client_id: str = Query("")):
    lang = language_code(language)
    source = language_code(source_language) if source_language else None
    require_installed(lang)
    if source:
        require_installed(source)
    require_translation(source, lang)
    stale = claim_read(read_id, client_id)
    if lang != "en" and not is_starter(speaker_wav):
        voice_path(speaker_wav)
        if not get_model(lang).has_voice_cloning:
            voice_error(NO_CLONING["error"], NO_CLONING["message"], 503)
    else:
        check_voice(speaker_wav)  # reject before streaming starts

    def gen():
        spoken = translated_text(text, source_language, lang, stale)
        yield wav_header(SR)
        for a in synth_chunks(spoken, speaker_wav, stale, language=lang):
            yield (np.clip(a, -1, 1) * 32767).astype("<i2").tobytes()

    return StreamingResponse(gen(), media_type="audio/wav")


@app.get("/api/tts/speakers")
def relay_speakers():
    return speakers_payload()


@app.post("/api/tts/synthesize")
def relay_synthesize(req: RelayRequest):
    return synth_response(req.text, req.voiceId, req.readId, req.language, req.sourceLanguage, req.clientId)


@app.post("/translate")
def translate_endpoint(req: TranslateRequest):
    source, target = language_code(req.source), language_code(req.target)
    require_installed(target)
    require_installed(source)
    require_translation(source, target)
    return {"text": translate(req.text, source, target), "source": source, "target": target}


@app.get("/languages")
def languages(source: str | None = None):
    """Each language's state. With ?source=xx, also whether translating from xx needs a download.
    download_mb is what picking this language would download now (0 = ready to use)."""
    src = language_code(source) if source else None
    result = []
    for code, name in LANGUAGES.items():
        installed = language_installed(code)
        entry = {"code": code, "name": name, "loaded": code in _models, "installed": installed,
                 "downloading": code in _preparing,
                 "cloning": _models[code].has_voice_cloning if code in _models else None}
        mb = 0
        if not installed:
            name = name.lower()
            on_disk = code in _models or any(_hub_cache().glob(f"models--kyutai--pocket-tts*/snapshots/*/languages/{name}/model.safetensors"))
            mb += (0 if on_disk else TTS_MODEL_MB) + (0 if starters_installed(code) else STARTERS_MB)
        if src and src != code:
            t_installed, t_mb = translator_status(src, code)
            entry["translation_installed"] = t_installed
            mb += t_mb
        entry["download_mb"] = mb
        result.append(entry)
    return result


class PrepareRequest(BaseModel):
    source: str | None = None


@app.post("/languages/{code}/prepare")
def prepare_language(code: str, req: PrepareRequest | None = None):
    """Load a language's voice model (and the translator from `source`) in the background,
    so the first read in that language doesn't wait. Called when the user picks a language."""
    lang = language_code(code)
    source = language_code(req.source) if req and req.source else None

    def work():
        _preparing.add(lang)
        try:
            get_model(lang)
            prefetch_starters(lang)
            if source and source != lang:
                from translation import get_translator, route
                for pair in route(source, lang):
                    get_translator(pair)
        except Exception as exc:  # offline or a bad download: the read itself will report it
            log.warning("Could not prepare language %s: %s", lang, exc)
        finally:
            _preparing.discard(lang)

    threading.Thread(target=work, name=f"prepare-{lang}", daemon=True).start()
    return {"code": lang, "loaded": lang in _models}


@app.get("/health")
def health():
    return {"ok": True, "model": "kyutai/pocket-tts", "voices": len(all_voice_ids()),
            "cloning": CLONING, "starter_voices": len(STARTERS),
            "voices_dir": str(VOICES_DIR), "cached_voices": len(_states),
            "languages_loaded": list(_models),
            "prepared_voices": sum(cache_file(VOICES_DIR / f"{v}.wav").exists() for v in list_voices()) if CLONING else 0}


@app.on_event("startup")
def warm_up():
    # Run one tiny generation so the first real request is fast.
    voices = all_voice_ids()
    warm = os.environ.get("WARM_VOICE") or voices[0]
    try:
        synth_wav("Ready.", warm)
        log.info("Warm-up done with voice %s. %d voices available from %s", warm, len(voices), VOICES_DIR)
    except Exception as e:  # don't block startup on a bad clip
        log.warning("Warm-up failed for %s: %s", warm, e)
        if not warm.startswith("starter-"):
            try:
                synth_wav("Ready.", "starter-anna")
            except Exception as starter_error:
                log.warning("Starter warm-up failed: %s", starter_error)
    if os.environ.get("PREPARE_VOICES", "1") != "0":
        threading.Thread(target=prepare_all_voices, name="prepare-voices", daemon=True).start()
    threading.Thread(target=prefetch_starters, name="prefetch-starters", daemon=True).start()
