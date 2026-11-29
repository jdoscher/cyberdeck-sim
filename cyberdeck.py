#!/usr/bin/env python3
"""Cyberdeck Simulator: run `python3 cyberdeck.py` and a browser tab opens.

Needs Python 3.11+ and nothing else (no pip installs).
"""
from __future__ import annotations

import argparse
import sys
import threading
import webbrowser
from pathlib import Path

if sys.version_info < (3, 11):
    sys.exit(f"cyberdeck-sim needs Python 3.11 or newer (this is {sys.version.split()[0]}).\n"
             "macOS: brew install python  |  Windows: python.org or the Microsoft Store  |  Linux: your package manager")

from simlib.server import App, serve  # noqa: E402
from simlib import __version__  # noqa: E402
from simlib.solidcraft import find_cli  # noqa: E402

ROOT = Path(__file__).resolve().parent


def main() -> None:
    ap = argparse.ArgumentParser(description="Cyberdeck Simulator (local web app)")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--host", default="127.0.0.1",
                    help="interface to bind (default localhost only; 0.0.0.0 shares it on your LAN)")
    ap.add_argument("--data", type=Path, default=None,
                    help="folder holding parts/ and decks/ (default: next to this script)")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    app = App(ROOT, args.data)
    httpd = serve(app, args.host, args.port)
    host, port = httpd.server_address[:2]
    url = f"http://{'localhost' if host in ('127.0.0.1', '0.0.0.0') else host}:{port}/"
    print(f"CYBERDECK//SIM {__version__} running at {url}  (Ctrl+C to stop)")
    print(f"  parts: {app.lib.root}\n  decks: {app.decks}")
    sc = find_cli()
    print(f"  SolidCraft: {sc}" if sc else "  SolidCraft: not found (.sc import off; set CYBERDECK_SOLIDCRAFT)")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nshutting down")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
