#!/usr/bin/env bash
# Start the hub. Works in Git Bash on Windows, macOS and Linux.
set -e
cd "$(dirname "$0")"
PY=python3; command -v python3 >/dev/null 2>&1 || PY=python
if [ ! -d .venv ]; then
  echo "First run: creating .venv and installing dependencies..."
  $PY -m venv .venv
fi
if [ -f .venv/Scripts/activate ]; then source .venv/Scripts/activate; else source .venv/bin/activate; fi
python -m pip install -q --upgrade pip >/dev/null
python -m pip install -q -r requirements.txt
[ -f .env ] || cp .env.example .env
python -m hub
