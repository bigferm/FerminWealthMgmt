# Sourced by run.sh and install-windows.sh. Sets PY to a real Python 3.10+.
# On Windows, `python3`/`python` can be Microsoft Store stubs in ...\WindowsApps that only open the
# Store, so prefer the py launcher and skip anything under WindowsApps.
find_python() {
  if command -v py >/dev/null 2>&1 && py -3 -c "import sys; assert sys.version_info >= (3, 10)" >/dev/null 2>&1; then
    PY="py -3"; return 0
  fi
  local c p
  for c in python3 python; do
    p=$(command -v "$c" 2>/dev/null) || continue
    case "$p" in *WindowsApps*) continue ;; esac
    if "$p" -c "import sys; assert sys.version_info >= (3, 10)" >/dev/null 2>&1; then PY="$p"; return 0; fi
  done
  return 1
}
