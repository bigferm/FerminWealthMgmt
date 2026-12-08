"""Fermin Terminal as a desktop app: starts the hub in the background and shows it in its own
native window (Microsoft Edge WebView2 through pywebview), with no browser around it.

    .venv/Scripts/pythonw.exe -m hub.desktop     (what the Desktop / Start menu shortcut runs)

If pywebview can't load, it falls back to an Edge "app" window, which also has no tabs or address bar.
"""
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TITLE = "Fermin Terminal"


def _quiet_console():
    # pythonw has no console: send output to a log file so problems can be diagnosed
    if sys.stdout is None or sys.stderr is None:
        (ROOT / "data").mkdir(exist_ok=True)
        log = open(ROOT / "data" / "desktop.log", "a", buffering=1, encoding="utf-8")
        sys.stdout = sys.stdout or log
        sys.stderr = sys.stderr or log


def _is_hub(port: int) -> bool:
    try:
        import httpx
        r = httpx.get(f"http://127.0.0.1:{port}/api/connect", timeout=1.5)
        return r.status_code == 200 and "live" in r.json()
    except Exception:
        return False


def _port_free(port: int) -> bool:
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Bridge:
    """Functions the page can call through window.pywebview.api."""

    def __init__(self):
        self.window = None
        self.restart = False

    def restart_app(self):
        self.restart = True
        if self.window:
            self.window.destroy()


def _edge() -> str | None:
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if base:
            p = Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            if p.exists():
                return str(p)
    return None


def main():
    _quiet_console()
    os.chdir(ROOT)
    from . import config
    from .app import app

    port, server = config.PORT, None
    if not _is_hub(port):
        if not _port_free(port):
            port = _free_port()
        import uvicorn
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", log_config=None))
        threading.Thread(target=server.run, daemon=True).start()
        for _ in range(150):
            if _is_hub(port):
                break
            time.sleep(0.2)
    url = f"http://127.0.0.1:{port}/"

    bridge = Bridge()
    try:
        import webview
        bridge.window = webview.create_window(TITLE, url, js_api=bridge, width=1480, height=920, min_size=(1100, 700),
                                              background_color="#03040B", text_select=True)
        webview.start(icon=str(ROOT / "web" / "icon.png"), storage_path=str(ROOT / "data" / "webview"), private_mode=False)
    except Exception as exc:  # no WebView2/pywebview: use an Edge app window instead
        print(f"pywebview unavailable ({exc}); using Edge app window", file=sys.stderr)
        edge = _edge()
        if not edge:
            import webbrowser
            webbrowser.open(url)
            while True:
                time.sleep(3600)
        subprocess.run([edge, f"--app={url}", f"--user-data-dir={ROOT / 'data' / 'edge-app'}",
                        "--window-size=1480,920", "--no-first-run"])

    if server:
        server.should_exit = True
        time.sleep(1)
    if bridge.restart:
        flags = 0x00000008 if os.name == "nt" else 0  # DETACHED_PROCESS
        subprocess.Popen([sys.executable, "-m", "hub.desktop"], cwd=ROOT, creationflags=flags, close_fds=True)
    os._exit(0)


if __name__ == "__main__":
    main()
