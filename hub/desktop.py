"""Fermin Terminal as a desktop app: starts the hub in the background and shows it in its own
native window (Microsoft Edge WebView2 through pywebview), with no browser around it.

    .venv/Scripts/pythonw.exe -m hub.desktop     (what the Desktop / Start menu shortcut runs)

If pywebview can't load, it falls back to an Edge "app" window, which also has no tabs or address bar.
"""
import faulthandler
import logging
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TITLE = "Fermin Terminal"


log = logging.getLogger("desktop")
_logfile = None


def _quiet_console():
    # pythonw has no console: send output to a log file so problems can be diagnosed
    global _logfile
    (ROOT / "data").mkdir(exist_ok=True)
    _logfile = open(ROOT / "data" / "desktop.log", "a", buffering=1, encoding="utf-8")
    if sys.stdout is None or sys.stderr is None:
        sys.stdout = sys.stdout or _logfile
        sys.stderr = sys.stderr or _logfile
    logging.basicConfig(level=logging.INFO, stream=_logfile, format="%(asctime)s %(levelname)s %(name)s: %(message)s", force=True)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    # if anything hangs, write every thread's stack to the log after 40 s
    faulthandler.dump_traceback_later(40, repeat=False, file=_logfile)


def _is_hub(port: int) -> bool:
    try:
        import httpx
        r = httpx.get(f"http://127.0.0.1:{port}/api/connect", timeout=1.5)
        return r.status_code == 200 and "live" in r.json()
    except Exception:
        return False


def _replace_stale_hub(port: int) -> bool:
    """An older hub (say one left running from Git Bash, or from before an update) would keep serving
    old code. If the one on this port isn't running the code on disk, ask it to stop.
    Returns True if the port is ours to use now."""
    try:
        import httpx
        from .updater import code_version
        running = httpx.get(f"http://127.0.0.1:{port}/api/version", timeout=2).json().get("running")
        local = code_version()
        if running == local:
            return False
        log.info("hub on port %s runs %s but the code on disk is %s: replacing it", port, running, local)
    except Exception:
        log.info("hub on port %s predates version checks: replacing it", port)
    try:
        import httpx
        httpx.post(f"http://127.0.0.1:{port}/api/shutdown", headers={"X-Hub": "1"}, timeout=2)
    except Exception:
        pass
    for _ in range(40):
        if _port_free(port):
            return True
        time.sleep(0.25)
    log.warning("the old hub on port %s didn't stop; using another port", port)
    return True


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
    """Functions the page can call through window.pywebview.api.
    Attributes start with _ so pywebview doesn't try to expose (and walk) them."""

    def __init__(self):
        self._window = None
        self._restart = False

    def restart_app(self):
        self._restart = True
        if self._window:
            self._window.destroy()


def _edge() -> str | None:
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if base:
            p = Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            if p.exists():
                return str(p)
    return None


def _edge_window(url: str) -> None:
    edge = _edge()
    if not edge:
        import webbrowser
        log.info("no Edge found, opening the default browser")
        webbrowser.open(url)
        while True:
            time.sleep(3600)
    log.info("opening Edge app window")
    subprocess.run([edge, f"--app={url}", f"--user-data-dir={ROOT / 'data' / 'edge-app'}",
                    "--window-size=1480,920", "--no-first-run"])


def main():
    _quiet_console()
    log.info("---- launching Fermin Terminal (python %s, %s)", sys.version.split()[0], sys.executable)
    os.chdir(ROOT)
    from . import config
    from .app import app

    port, server = config.PORT, None
    if _is_hub(port) and not _replace_stale_hub(port):
        log.info("hub already running on port %s with current code, reusing it", port)
    else:
        if not _port_free(port):
            port = _free_port()
        import uvicorn
        log.info("starting hub on port %s", port)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", log_config=None))
        threading.Thread(target=server.run, daemon=True).start()
        for _ in range(150):
            if _is_hub(port):
                break
            time.sleep(0.2)
        log.info("hub is up")
    url = f"http://127.0.0.1:{port}/"

    bridge = Bridge()
    use_edge = "--edge" in sys.argv or os.environ.get("HUB_WINDOW") == "edge"
    if not use_edge:
        try:
            import webview
            log.info("opening native window (pywebview %s)", getattr(webview, "__version__", "?"))
            win = webview.create_window(TITLE, url, js_api=bridge, width=1480, height=920, min_size=(1100, 700),
                                        background_color="#03040B", text_select=True)
            bridge._window = win
            shown = threading.Event()
            win.events.shown += lambda: (shown.set(), log.info("window shown"))

            def watchdog():
                # if the native window hasn't appeared in 20 s, open the Edge app window instead
                if not shown.wait(20):
                    log.warning("native window didn't appear within 20 s, falling back to Edge")
                    faulthandler.dump_traceback(file=_logfile)
                    _edge_window(url)
                    os._exit(0)
            threading.Thread(target=watchdog, daemon=True).start()
            # Windows needs a real .ico here: a PNG crashes pywebview's WinForms backend on its UI thread
            icon = ROOT / "web" / ("icon.ico" if os.name == "nt" else "icon.png")
            webview.start(icon=str(icon), storage_path=str(ROOT / "data" / "webview"), private_mode=False)
            log.info("window closed")
        except Exception:
            log.exception("native window failed, falling back to Edge")
            use_edge = True
    if use_edge:
        _edge_window(url)

    if server:
        server.should_exit = True
        time.sleep(1)
    if bridge._restart:
        flags = 0x00000008 if os.name == "nt" else 0  # DETACHED_PROCESS
        subprocess.Popen([sys.executable, "-m", "hub.desktop"], cwd=ROOT, creationflags=flags, close_fds=True)
    os._exit(0)


if __name__ == "__main__":
    main()
