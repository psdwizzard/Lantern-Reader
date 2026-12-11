import pytest
from fastapi.testclient import TestClient

from test_languages import server  # shared temporary VOICES_DIR fixture


@pytest.fixture
def client(server):
    return TestClient(server.app, headers={"X-Sunlit": "1"})


def test_request_guard(client):
    assert client.get("/health", headers={"X-Sunlit": ""}).status_code == 200
    for method, path in (("get", "/tts_stream"), ("post", "/voices"),
                         ("post", "/tts_to_audio/"), ("get", "/voices/starter-anna/preview")):
        response = getattr(client, method)(path, headers={"X-Sunlit": ""})
        assert response.status_code == 403
        assert response.json()["error"] == "forbidden"
    assert client.get("/health", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.options("/voices", headers={"Origin": "https://evil.example"}).status_code == 403
    for header in ("X-Sunlit", "X-Lantern"):
        assert client.post("/voices", headers={"X-Sunlit": "", header: "1"}).status_code != 403
        ok = client.options("/voices", headers={"Origin": "http://localhost:3000",
                                              "Access-Control-Request-Method": "POST",
                                              "Access-Control-Request-Headers": header})
        assert ok.status_code == 200
        assert header.lower() in ok.headers["access-control-allow-headers"].lower()


def test_uninstalled_language_refuses_without_download(client, server, monkeypatch):
    monkeypatch.setattr(server, "language_installed", lambda lang: lang == "en")
    for method, path, kwargs in (
        ("post", "/translate", {"json": {"text": "hi", "source": "en", "target": "es"}}),
        ("post", "/tts_to_audio/", {"json": {"text": "hi", "speaker_wav": "starter-anna", "language": "es"}}),
        ("post", "/api/tts/synthesize", {"json": {"text": "hi", "voiceId": "starter-anna", "language": "es"}}),
        ("get", "/tts_stream?text=hi&speaker_wav=starter-anna&language=es", {}),
        ("get", "/voices/starter-anna/preview?language=es", {}),
    ):
        response = getattr(client, method)(path, **kwargs)
        assert response.status_code == 409
        assert response.json()["language"] == "es"


def test_invalid_voice_id_and_client_reads(client, server):
    for value in ("..bad", "bad..name", "bad%5Cescape"):
        response = client.get(f"/voices/{value}/preview")
        assert response.status_code == 400
        assert response.json()["error"] == "invalid_id"
    assert not server.claim_read("a", "one")()
    assert not server.claim_read("b", "two")()
    assert not server.claim_read("c", "one")()
    assert server.claim_read("a", "one")()
    for n in range(100):
        server.claim_read(str(n), f"client-{n}")
    assert len(server._latest_read) <= 64


def test_large_number_normalization():
    from normalize import normalize
    digits = "1234567890123456789012345678901234"
    assert "uno dos tres" in normalize(digits, "es")
    assert "one two three" in normalize(digits, "en")
