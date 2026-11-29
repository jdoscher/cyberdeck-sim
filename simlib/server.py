"""Local HTTP server: static web app + JSON API. Standard library only."""
from __future__ import annotations

import json
import mimetypes
import re
import sys
import traceback
import urllib.parse
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import __version__, deckfile, export3mf, solidcraft, stl
from .parts import ID_RE, Library, guess_category

MAX_UPLOAD = 300 * 1024 * 1024
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("model/stl", ".stl")


class App:
    def __init__(self, root: Path, data_root: Path | None = None):
        self.root = Path(root)
        self.web = self.root / "web"
        data_root = Path(data_root or self.root)
        # Built-ins always come from the app folder, so --data DIR still has them.
        self.lib = Library(data_root / "parts", builtin_dir=self.root / "parts" / "builtin")
        self.decks = data_root / "decks"
        self.decks.mkdir(parents=True, exist_ok=True)
        self.sc = solidcraft.SCImporter(data_root / ".cache" / "sc")


def make_handler(app: App):
    class Handler(SimpleHTTPRequestHandler):
        server_version = f"cyberdeck-sim/{__version__}"

        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(app.web), **kw)

        def log_message(self, format, *args):  # noqa: A002 - quieter console
            if "/api/" in (self.path or "") or (len(args) > 1 and str(args[1]).startswith(("4", "5"))):
                sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), format % args))

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        # ---- helpers --------------------------------------------------
        def _json(self, obj, status=200):
            body = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _bytes(self, data: bytes, ctype: str, filename: str | None = None):
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            if filename:
                q = urllib.parse.quote(filename)
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{q}")
            self.end_headers()
            self.wfile.write(data)

        def _err(self, status, msg):
            self._json({"error": msg}, status)

        def _body(self) -> bytes:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_UPLOAD:
                raise ValueError("upload too large")
            return self.rfile.read(n) if n else b""

        def _route(self):
            u = urllib.parse.urlsplit(self.path)
            return urllib.parse.unquote(u.path), dict(urllib.parse.parse_qsl(u.query))

        # ---- GET ------------------------------------------------------
        def do_GET(self):
            path, q = self._route()
            try:
                if path == "/api/parts":
                    return self._json(app.lib.list())
                if path == "/api/decks":
                    return self._json(deckfile.list_decks(app.decks))
                if path == "/api/status":
                    return self._json(solidcraft.sc_status())
                m = re.match(r"^/parts/(.+)/part\.stl$", path)
                if m and ID_RE.match(m.group(1)):
                    return self._bytes(app.lib.stl_bytes(m.group(1)), "model/stl")
                m = re.match(r"^/api/parts/(.+)/pack$", path)
                if m:
                    pid = m.group(1)
                    return self._bytes(app.lib.pack([pid]), "application/zip",
                                       pid.split("/")[1] + ".zip")
                m = re.match(r"^/api/decks/(.+)\.deck$", path)
                if m:
                    name = deckfile.safe_name(m.group(1))
                    p = app.decks / f"{name}.deck"
                    if not p.is_file():
                        return self._err(404, "no such deck")
                    if q.get("open"):
                        return self._json(deckfile.open_deck(app.lib, p.read_bytes()))
                    return self._bytes(p.read_bytes(), "application/zip", f"{name}.deck")
                if path.startswith("/api/"):
                    return self._err(404, "unknown endpoint")
            except (KeyError, FileNotFoundError):
                return self._err(404, "not found")
            except ValueError as e:
                return self._err(400, str(e))
            if path.startswith("/parts/"):
                return self._err(404, "not found")
            return super().do_GET()

        # ---- POST -----------------------------------------------------
        def do_POST(self):
            path, q = self._route()
            # Refuse cross-site writes: another web page open in the same browser could
            # otherwise POST parts or decks to this local server.
            origin = self.headers.get("Origin")
            if origin and urllib.parse.urlsplit(origin).netloc != self.headers.get("Host", ""):
                return self._err(403, "cross-origin request refused")
            try:
                body = self._body()
                if path == "/api/parts/import":
                    name = (q.get("name") or "Imported part").strip()[:80]
                    meta = json.loads(q["meta"]) if q.get("meta") else None
                    part = app.lib.import_stl(body, name, units=q.get("units", "mm"),
                                              recenter=q.get("recenter", "1") != "0", meta=meta)
                    return self._json(part)
                if path == "/api/parts/import-pack":
                    import io, zipfile
                    with zipfile.ZipFile(io.BytesIO(body)) as z:
                        mapping = app.lib.install_from_zip(z, prefix="parts/")
                    return self._json({"installed": list(mapping.values())})
                m = re.match(r"^/api/parts/(.+)/(meta|duplicate)$", path)
                if m:
                    pid, action = m.groups()
                    if action == "meta":
                        return self._json(app.lib.update_meta(pid, json.loads(body or b"{}")))
                    return self._json(app.lib.duplicate(pid, (json.loads(body or b"{}")).get("name")))
                if path == "/api/decks/save":
                    req = json.loads(body)
                    name = deckfile.safe_name(req.get("name", ""))
                    data = deckfile.build_deck(app.lib, req["deck"])
                    (app.decks / f"{name}.deck").write_bytes(data)
                    return self._json({"name": name, "bytes": len(data), "url": f"/api/decks/{urllib.parse.quote(name)}.deck"})
                if path == "/api/decks/open":
                    return self._json(deckfile.open_deck(app.lib, body))
                if path == "/api/sc/inspect":
                    return self._json(app.sc.inspect(body, q.get("filename") or "design.sc"))
                if path == "/api/sc/import":
                    return self._json(self._sc_import(json.loads(body)))
                if path == "/api/export":
                    req = json.loads(body)
                    fmt = q.get("format", "stl")
                    return self._export(req, fmt)
                return self._err(404, "unknown endpoint")
            except solidcraft.SolidCraftMissing as e:
                return self._err(501, str(e))
            except PermissionError as e:
                return self._err(403, str(e))
            except (KeyError, FileNotFoundError) as e:
                return self._err(404, f"not found: {e}")
            except (ValueError, stl.STLError, json.JSONDecodeError) as e:
                return self._err(400, str(e))
            except Exception as e:  # noqa: BLE001 - report, don't kill the server
                traceback.print_exc()
                return self._err(500, f"{type(e).__name__}: {e}")

        def _sc_import(self, req: dict) -> dict:
            source = str(req.get("source") or "solidcraft").lower()
            if not re.match(r"^[a-z0-9_-]{1,40}$", source):
                raise ValueError("library folder may use a-z, 0-9, _ and - (max 40)")
            strip = str(req.get("strip") or "")
            design = str(req.get("design") or "design")
            exported, warnings = app.sc.export(str(req.get("token")), list(req.get("bodies") or []),
                                               req.get("quality", "standard"))
            parts = []
            for body, data, info in exported:
                name = body[len(strip):].strip() if strip and body.startswith(strip) else body
                meta = {"category": guess_category(name),
                        "notes": f"From SolidCraft design {design}, body \"{body}\". "
                                 f"Solid mass in SolidCraft: {info.get('solid_mass_g', 0)} g."}
                part = app.lib.import_stl(data, name or body, source=source, recenter=False,
                                          meta=meta, replace=bool(req.get("replace", True)))
                parts.append(part["id"])
            got = {b for b, _, _ in exported}
            missing = [b for b in (req.get("bodies") or []) if b not in got]
            return {"parts": parts, "skipped": missing, "warnings": warnings}

        def _export(self, req: dict, fmt: str):
            insts = req.get("instances") or []
            if not insts:
                raise ValueError("nothing to export")
            name = deckfile.safe_name(req.get("name") or "cyberdeck")
            meshes = []
            cache = {}
            for inst in insts:
                pid = inst["part"]
                if pid not in cache:
                    cache[pid] = stl.parse_stl(app.lib.stl_bytes(pid))
                meshes.append((inst.get("name") or pid, stl.transform(cache[pid], inst["matrix"])))
            if fmt == "3mf":
                return self._bytes(export3mf.build_3mf(meshes), "model/3mf", f"{name}.3mf")
            if fmt == "stl":
                from array import array
                allt = array("f")
                for _, t in meshes:
                    allt.extend(t)
                return self._bytes(stl.write_binary_stl(allt, name), "model/stl", f"{name}.stl")
            raise ValueError("format must be stl or 3mf")

    return Handler


def serve(app: App, host: str, port: int) -> ThreadingHTTPServer:
    last = None
    for p in range(port, port + 20):
        try:
            httpd = ThreadingHTTPServer((host, p), make_handler(app))
            return httpd
        except OSError as e:
            last = e
    raise SystemExit(f"no free port near {port}: {last}")
