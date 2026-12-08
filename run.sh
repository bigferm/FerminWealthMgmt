#!/usr/bin/env bash
# Start the hub in your browser. For the desktop app, run ./install-windows.sh once instead.
set -e
cd "$(dirname "$0")"
source windows/find-python.sh
if [ ! -d .venv ]; then
  find_python || { echo "Python 3.10+ not found. Install it from python.org (tick 'Add python.exe to PATH')."; exit 1; }
  echo "First run: creating .venv and installing dependencies..."
  $PY -m venv .venv
fi
if [ -f .venv/Scripts/activate ]; then source .venv/Scripts/activate; else source .venv/bin/activate; fi
python -m pip install -q --upgrade pip >/dev/null
python -m pip install -q -r requirements.txt
[ -f .env ] || cp .env.example .env
python -m hub
