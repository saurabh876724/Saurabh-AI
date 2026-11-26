"""Double-click launcher: start the local server, open an app window, stop the server on close."""

from __future__ import annotations

import ctypes
import os
import subprocess
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
URL = "http://127.0.0.1:8000/"
HEALTH = URL + "api/health"
PYTHON = ROOT / "backend" / ".venv" / "Scripts" / "python.exe"
PROFILE = ROOT / "storage" / "app-window"
LOG = ROOT / "storage" / "server.log"
NO_WINDOW = 0x00000008 | 0x08000000  # DETACHED_PROCESS | CREATE_NO_WINDOW


def alert(message: str) -> None:
    ctypes.windll.user32.MessageBoxW(0, message, "Saurabh AI", 0x10)


def server_is_up() -> bool:
    try:
        with urllib.request.urlopen(HEALTH, timeout=1) as response:
            return response.status == 200
    except Exception:
        return False


def start_server() -> subprocess.Popen:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("ab") as log:
        return subprocess.Popen(
            [
                str(PYTHON),
                "-m",
                "uvicorn",
                "app.main:app",
                "--app-dir",
                "backend",
                "--host",
                "127.0.0.1",
                "--port",
                "8000",
            ],
            cwd=str(ROOT),
            stdout=log,
            stderr=log,
            stdin=subprocess.DEVNULL,
            creationflags=NO_WINDOW,
        )


def stop_server(server: subprocess.Popen) -> None:
    """Kill the tree: the venv python.exe is a redirector, the server is its child."""
    subprocess.run(
        ["taskkill", "/T", "/F", "/PID", str(server.pid)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=NO_WINDOW,
    )


def find_browser() -> str | None:
    roots = [
        os.environ.get("ProgramFiles", ""),
        os.environ.get("ProgramFiles(x86)", ""),
        os.environ.get("LOCALAPPDATA", ""),
    ]
    relatives = [
        ("Google", "Chrome", "Application", "chrome.exe"),
        ("Microsoft", "Edge", "Application", "msedge.exe"),
        ("Chromium", "Application", "chrome.exe"),
    ]
    for relative in relatives:
        for root in roots:
            if not root:
                continue
            candidate = Path(root).joinpath(*relative)
            if candidate.is_file():
                return str(candidate)
    return None


def main() -> None:
    if not PYTHON.is_file():
        alert(
            "The Python environment is missing.\n\n"
            "Open README.md and run the setup steps in section 3, then try again."
        )
        return

    server = None
    if not server_is_up():
        server = start_server()
        for _ in range(60):
            if server_is_up():
                break
            if server.poll() is not None:
                alert(f"The server stopped while starting.\n\nDetails are in:\n{LOG}")
                return
            time.sleep(1)
        else:
            stop_server(server)
            alert(f"The server did not start within 60 seconds.\n\nDetails are in:\n{LOG}")
            return

    browser = find_browser()
    if browser is None:
        webbrowser.open(URL)
        return

    started = time.monotonic()
    window = subprocess.Popen(
        [
            browser,
            f"--app={URL}",
            f"--user-data-dir={PROFILE}",
            "--no-first-run",
            "--no-default-browser-check",
        ]
    )
    window.wait()

    # A second launch hands off to the window that already owns this profile and
    # exits at once, so a fast exit means this process does not own the session.
    if server is not None and time.monotonic() - started > 5:
        stop_server(server)


if __name__ == "__main__":
    main()