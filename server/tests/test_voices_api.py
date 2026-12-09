import io
import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    os.environ["VOICES_DIR"] = str(tmp_path_factory.mktemp("voices"))
    os.environ["PREPARE_VOICES"] = "0"
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import app
    return app


@pytest.fixture
def client(server):
    with TestClient(server.app, headers={"X-Lantern": "1"}) as client:
        yield client


def audio_file(seconds):
    sr = 24000
    t = np.arange(int(seconds * sr)) / sr
    audio = 0.08 * np.sin(2 * np.pi * 190 * t) + 0.005 * np.random.default_rng(1).normal(size=len(t))
    out = io.BytesIO()
    sf.write(out, audio, sr, format="WAV", subtype="PCM_16")
    return out.getvalue()


def test_01_empty_list(client):
    result = client.get("/voices").json()
    assert len(result["voices"]) == 19
    assert all(v["kind"] == "starter" for v in result["voices"])
    assert result["voices"][0]["id"] == "starter-anna"


def test_02_upload_and_edit(client, server):
    if not server.CLONING:
        assert client.post("/voices", files={"file": ("voice.wav", audio_file(5))}, data={"name": "Ada"}).status_code == 503
        return
    response = client.post("/voices", files={"file": ("voice.wav", audio_file(5), "audio/wav")},
                           data={"name": "Test Ada", "sex": "female", "accent": "Australian"})
    assert response.status_code == 201, response.text
    voice = response.json()
    assert voice["id"] == "Test_Ada" and voice["accent"] == "Australian"
    assert client.get("/voices").json()["voices"][0]["id"] == voice["id"]
    assert client.post("/voices", files={"file": ("short.wav", audio_file(2))}, data={"name": "Short"}).json()["error"] == "invalid_duration"
    changed = client.patch("/voices/Test_Ada", json={"notes": "Clear", "favorite": True}).json()
    assert changed["notes"] == "Clear" and changed["favorite"] is True
    assert json.loads((server.VOICES_DIR / "voices.json").read_text())["Test_Ada"]["name"] == "Test Ada"


def test_03_starter_and_preview(client, server, monkeypatch):
    response = client.patch("/voices/starter-anna", json={"favorite": True})
    assert response.status_code == 200 and response.json()["favorite"] is True
    assert client.patch("/voices/starter-anna", json={"name": "New Anna"}).status_code == 400
    import torch
    monkeypatch.setattr(server.tts, "get_state_for_audio_prompt", lambda prompt: object())
    monkeypatch.setattr(server.tts, "generate_audio_stream", lambda state, spoken, copy_state: iter([torch.zeros(2400)]))
    response = client.get("/voices/starter-anna/preview")
    assert response.status_code == 200 and response.headers["content-type"].startswith("audio/wav")
    assert response.content.startswith(b"RIFF")
    assert client.delete("/voices/starter-anna").status_code == 400
    assert any(v["voice_id"] == "starter-anna" for v in client.get("/speakers").json())


def test_04_delete_restore_and_corrupt(client, server):
    if not server.CLONING:
        return
    deleted = client.delete("/voices/Test_Ada")
    assert deleted.status_code == 200
    assert not (server.VOICES_DIR / "Test_Ada.wav").exists()
    restored = client.post(f"/voices/trash/{deleted.json()['trash_id']}/restore")
    assert restored.status_code == 200 and restored.json()["id"] == "Test_Ada"
    (server.VOICES_DIR / "voices.json").write_text("{broken")
    assert client.get("/voices").status_code == 200
    assert client.patch("/voices/Test_Ada", json={"notes": "Recovered"}).status_code == 200
    assert (server.VOICES_DIR / "voices.json.bad").read_text() == "{broken"


def test_05_no_cloning_and_cors(client, server, monkeypatch):
    monkeypatch.setattr(server, "CLONING", False)
    result = client.get("/voices").json()
    assert result["cloning"] is False and len(result["voices"]) == 19
    assert all(v["kind"] == "starter" for v in result["voices"])
    assert len(client.get("/speakers").json()) == 19
    response = client.post("/tts_to_audio/", json={"text": "Hello", "speaker_wav": "Test_Ada"})
    assert response.status_code == 503 and response.json() == server.NO_CLONING
    response = client.options("/voices", headers={"origin": "chrome-extension://" + "a" * 32,
                                                  "access-control-request-method": "PATCH"})
    assert response.headers.get("access-control-allow-origin") == "chrome-extension://" + "a" * 32
