#!/usr/bin/env bash
# Install Fermin Terminal as a Windows desktop app. Run once from Git Bash:
#   ./install-windows.sh
# Creates the Python environment, installs everything, and adds "Fermin Terminal" to your
# Desktop and Start menu. The app runs from this folder, so its Update button keeps it current.
set -e
cd "$(dirname "$0")"
source windows/find-python.sh
find_python || { echo "Python 3.10+ not found. Install it from python.org (tick 'Add python.exe to PATH'), then rerun."; exit 1; }
echo "Using Python: $PY"
[ -d .venv ] || $PY -m venv .venv
VPY=.venv/Scripts/python.exe
[ -f "$VPY" ] || VPY=.venv/bin/python
echo "Installing packages (first time takes a few minutes)..."
"$VPY" -m pip install -q --upgrade pip
"$VPY" -m pip install -q -r requirements.txt -r requirements-desktop.txt
[ -f .env ] || cp .env.example .env
if command -v powershell.exe >/dev/null 2>&1; then
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$PWD/windows/make-shortcuts.ps1")" -Root "$(cygpath -w "$PWD")" "$@"
  echo
  echo "Done. Open Fermin Terminal from your Desktop or Start menu."
else
  echo "Not on Windows: start the app with  $VPY -m hub.desktop"
fi
