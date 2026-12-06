#!/usr/bin/env bash
# Pocket Read Aloud: one-command launcher for the local TTS server (macOS + Linux).
# First run creates .venv and installs dependencies; later runs just start the server.
#
# Env overrides:
#   PYTHON      Python interpreter to build .venv with (default: python3.12, else python3; needs 3.10+)
#   VOICES_DIR  folder of reference .wav clips (default: server/voices)
#   HOST        127.0.0.1 (this computer only) or 0.0.0.0 (reachable on your network). Default 127.0.0.1
#   PORT        default 8020
#   WARM_VOICE  voice to pre-load at startup (default: first voice alphabetically)
#   PREPARE_VOICES  1 (default) prepares every voice in the background; 0 turns it off
# Put personal values in local.env next to this script (KEY=value lines, not committed).
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

# ── Python ───────────────────────────────────────────────────────────────────
if [ -z "${PYTHON:-}" ]; then
  if command -v python3.12 >/dev/null 2>&1; then PYTHON=python3.12
  elif command -v python3 >/dev/null 2>&1; then PYTHON=python3
  else
    echo "Python 3.10+ not found. Install it (python.org, Homebrew, or your package manager) and try again." >&2
    exit 1
  fi
fi

if [ ! -x .venv/bin/python ]; then
  if ! "$PYTHON" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'; then
    echo "$PYTHON is $("$PYTHON" -V 2>&1); Pocket Read Aloud needs Python 3.10 or newer." >&2
    echo "Install a newer Python, or point PYTHON at one: PYTHON=python3.12 ./run.sh" >&2
    exit 1
  fi
  echo "Creating .venv with $("$PYTHON" -V 2>&1) ..."
  if ! "$PYTHON" -m venv .venv; then
    echo "Could not create .venv. On Debian/Ubuntu install the venv module: sudo apt install python3-venv" >&2
    rm -rf .venv
    exit 1
  fi
fi

if [ ! -f .venv/.deps-installed ] || [ server/requirements.txt -nt .venv/.deps-installed ]; then
  echo "Installing dependencies (first run downloads PyTorch, a few minutes) ..."
  .venv/bin/python -m pip install --upgrade --quiet pip
  .venv/bin/python -m pip install --quiet -r server/requirements.txt
  touch .venv/.deps-installed
fi

# ── Hugging Face login (the voice-cloning weights are gated) ─────────────────
if [ -x .venv/bin/hf ]; then
  if ! .venv/bin/hf auth whoami >/dev/null 2>&1; then
    echo
    echo "Note: you don't seem to be logged in to Hugging Face."
    echo "  Voice cloning needs the gated Pocket TTS weights:"
    echo "  1. Accept the terms at https://huggingface.co/kyutai/pocket-tts"
    echo "  2. Run: .venv/bin/hf auth login"
    echo
  fi
fi

# ── Config ───────────────────────────────────────────────────────────────────
# Personal settings live in local.env (not committed), e.g.  VOICES_DIR=/path/to/my/voices
if [ -f "$ROOT/local.env" ]; then set -a; . "$ROOT/local.env"; set +a; fi
VOICES_DIR="${VOICES_DIR:-$ROOT/server/voices}"
export VOICES_DIR
mkdir -p "$ROOT/server/voices"

HOST=${HOST:-127.0.0.1}
PORT=${PORT:-8020}
echo "Voices: $VOICES_DIR"
echo "Starting Pocket Read Aloud server on http://$HOST:$PORT  (Ctrl+C to stop)"

cd server
status=0
../.venv/bin/uvicorn app:app --host "$HOST" --port "$PORT" --log-level warning || status=$?

# 130 = Ctrl+C. Anything else is a real failure: point at the usual causes.
if [ "$status" -ne 0 ] && [ "$status" -ne 130 ]; then
  echo >&2
  echo "The server stopped with an error (exit $status). Common fixes:" >&2
  echo "  - Model download / 'loaded WITHOUT voice cloning': accept the terms at" >&2
  echo "    https://huggingface.co/kyutai/pocket-tts, then run: .venv/bin/hf auth login" >&2
  echo "  - 'address already in use': something else is on port $PORT. Stop it (or an older" >&2
  echo "    copy of this server). The extension's Direct mode always talks to port 8020." >&2
  exit "$status"
fi
