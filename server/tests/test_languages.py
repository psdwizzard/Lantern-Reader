import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import translation


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    os.environ["VOICES_DIR"] = str(tmp_path_factory.mktemp("language-voices"))
    os.environ["PREPARE_VOICES"] = "0"
    import app
    return app


@pytest.fixture(scope="module")
def client(server):
    return TestClient(server.app, headers={"X-Lantern": "1"})


def test_language_codes_and_errors(client, server):
    assert server.language_code("Spanish") == "es"
    assert server.language_code(" PT ") == "pt"
    assert server.language_code("english") == "en"
    response = client.post("/tts_to_audio/", json={"text": "Hello", "speaker_wav": "starter-anna",
                                                  "language": "klingon"})
    assert response.status_code == 400
    assert response.json()["error"] == "unsupported_language"
    assert client.get("/languages").json()[0]["code"] == "en"
    assert "en" in client.get("/health").json()["languages_loaded"]


def test_pivot_routing(monkeypatch):
    assert translation.route("fr", "es") == [("fr", "en"), ("en", "es")]
    assert translation.route("en", "es") == [("en", "es")]
    assert translation.route("es", "es") == []
    calls = []
    def fake_pair(text, pair, stale):
        calls.append(pair)
        return f"{text} translated"
    monkeypatch.setattr(translation, "translate_pair", fake_pair)
    assert translation.translate("bonjour", "fr", "es") == "bonjour translated translated"
    assert calls == [("fr", "en"), ("en", "es")]


def test_translate_english_spanish(client, server):
    response = client.post("/translate", json={"text": "The small dog is sleeping on the sofa.",
                                               "source": "en", "target": "es"})
    if not server.language_installed("es") or not server.translator_status("en", "es")[0]:
        assert response.status_code == 409
        return
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["text"] and result["text"] != "The small dog is sleeping on the sofa."
    assert result["source"] == "en" and result["target"] == "es"


def test_spanish_audio_and_translation(client, server, monkeypatch):
    response = client.post("/tts_to_audio/", json={"text": "Hola.", "speaker_wav": "starter-anna",
                                                  "language": "es"})
    if not server.language_installed("es"):
        assert response.status_code == 409
        return
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("audio/wav") and response.content.startswith(b"RIFF")

    seen = []
    original = server.translate
    def translate_spy(text, source, target, stale):
        seen.append((source, target))
        return original(text, source, target, stale)
    monkeypatch.setattr(server, "translate", translate_spy)
    response = client.post("/tts_to_audio/", json={"text": "Hello.", "speaker_wav": "starter-anna",
                                                  "source_language": "en", "language": "es"})
    if not server.translator_status("en", "es")[0]:
        assert response.status_code == 409
        return
    assert response.status_code == 200, response.text
    assert response.content.startswith(b"RIFF") and seen == [("en", "es")]
