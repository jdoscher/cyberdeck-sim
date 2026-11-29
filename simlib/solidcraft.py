"""SolidCraft `.sc` import through the SolidCraft command-line tool.

A `.sc` design keeps its geometry as B-rep (STEP plus a binary B-rep cache), not meshes, so
this module asks `solidcraft-cli` to measure the design and export each chosen body as STL.
SolidCraft has to be installed; nothing else is needed.
"""
from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
import zipfile
from pathlib import Path

EVAL_TIMEOUT = 300
EXPORT_TIMEOUT = 1200
TOKEN_RE = re.compile(r"^[0-9a-f]{32}$")


def find_cli() -> str | None:
    """Locate solidcraft-cli: $CYBERDECK_SOLIDCRAFT, PATH, then the usual install places."""
    env = os.environ.get("CYBERDECK_SOLIDCRAFT")
    if env:
        p = Path(env).expanduser()
        if p.is_dir():  # allow pointing at SolidCraft.app
            p = p / "Contents" / "MacOS" / "solidcraft-cli"
        return str(p) if p.is_file() else None
    for name in ("solidcraft-cli", "solidcraft-cli.exe"):
        hit = shutil.which(name)
        if hit:
            return hit
    home = Path.home()
    cands = []
    if sys.platform == "darwin":
        for base in (Path("/Applications"), home / "Applications"):
            cands.append(base / "SolidCraft.app" / "Contents" / "MacOS" / "solidcraft-cli")
    elif os.name == "nt":
        for env_name in ("ProgramFiles", "LOCALAPPDATA"):
            base = os.environ.get(env_name)
            if base:
                cands += [Path(base) / "SolidCraft" / "solidcraft-cli.exe",
                          Path(base) / "Programs" / "SolidCraft" / "solidcraft-cli.exe"]
    else:
        cands += [Path("/opt/solidcraft/solidcraft-cli"), Path("/usr/local/bin/solidcraft-cli"),
                  home / ".local" / "bin" / "solidcraft-cli"]
    for c in cands:
        if c.is_file():
            return str(c)
    return None


class SolidCraftMissing(RuntimeError):
    pass


class SCImporter:
    def __init__(self, cache_dir: Path):
        self.cache = Path(cache_dir)

    def _cli(self) -> str:
        cli = find_cli()
        if not cli:
            raise SolidCraftMissing(
                "Importing .sc files needs SolidCraft installed. Install it, or set "
                "CYBERDECK_SOLIDCRAFT to the solidcraft-cli program (or SolidCraft.app), then restart.")
        return cli

    def _run(self, args: list[str], timeout: int, cwd: Path) -> str:
        try:
            r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired as e:
            raise ValueError(f"SolidCraft took longer than {timeout} s") from e
        if r.returncode != 0:
            msg = (r.stderr or r.stdout).strip().splitlines()
            raise ValueError("SolidCraft: " + (msg[-1] if msg else f"exit {r.returncode}"))
        return r.stderr or ""

    def _prune(self) -> None:
        if not self.cache.is_dir():
            return
        for d in self.cache.iterdir():
            if d.is_dir() and time.time() - d.stat().st_mtime > 3600:
                shutil.rmtree(d, ignore_errors=True)

    def inspect(self, data: bytes, filename: str = "design.sc") -> dict:
        """Store the upload and list its bodies. Returns {token, design, bodies[]}."""
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
            doc = json.loads(z.read("document.json"))
        except (zipfile.BadZipFile, KeyError, json.JSONDecodeError) as e:
            raise ValueError("not a SolidCraft .sc design") from e
        cli = self._cli()
        self._prune()
        token = uuid.uuid4().hex
        work = self.cache / token
        work.mkdir(parents=True)
        (work / "design.sc").write_bytes(data)
        self._run([cli, "eval", "--in", "design.sc", "--json-out", "eval.json"], EVAL_TIMEOUT, work)
        ev = json.loads((work / "eval.json").read_text())
        hidden = set((doc.get("visibility") or {}).get("hidden_bodies") or [])
        bodies = []
        for b in ev.get("bodies", []):
            mn, mx = b["bbox"]["min"], b["bbox"]["max"]
            bodies.append({
                "name": b["name"], "hidden": b["name"] in hidden, "closed": bool(b.get("closed")),
                "size": [round(mx[i] - mn[i], 2) for i in range(3)],
                "solid_mass_g": round(b.get("mass_g") or 0, 1),
                "faces": b.get("faces"),
            })
        design = doc.get("name") or Path(filename).stem
        meta = {"design": design, "file": filename, "bodies": bodies}
        (work / "meta.json").write_text(json.dumps(meta))
        return {"token": token, **meta}

    def export(self, token: str, names: list[str], quality: str = "standard") -> tuple[list[tuple[str, bytes, dict]], list[str]]:
        """Export the chosen bodies. Returns ([(body name, stl bytes, body info)], warnings).

        A design whose timeline has a failing feature still exports (--allow-errors), the way
        it opens in the app; the failures come back as warnings.
        """
        if not TOKEN_RE.match(token or ""):
            raise ValueError("bad import token")
        work = self.cache / token
        if not (work / "meta.json").is_file():
            raise ValueError("that .sc upload has expired; import it again")
        meta = json.loads((work / "meta.json").read_text())
        known = {b["name"]: b for b in meta["bodies"]}
        names = [n for n in names if n in known]
        if not names:
            raise ValueError("pick at least one body")
        if quality not in ("standard", "fine", "finest"):
            quality = "standard"
        out = work / "out"
        out.mkdir(exist_ok=True)
        cmds = [{"command": "file.export",
                 "params": {"path": str(out / f"b{i}.stl"), "format": "stl", "bodies": [n], "quality": quality}}
                for i, n in enumerate(names)]
        (work / "export.json").write_text(json.dumps({"commands": cmds}))
        err = self._run([self._cli(), "run", "export.json", "--in", "design.sc", "--quiet", "--allow-errors"],
                        EXPORT_TIMEOUT, work)
        warnings = [ln.strip() for ln in err.splitlines() if ln.strip()][:20]
        result = []
        for i, n in enumerate(names):
            p = out / f"b{i}.stl"
            if p.is_file() and p.stat().st_size > 84:
                result.append((n, p.read_bytes(), known[n]))
        shutil.rmtree(work, ignore_errors=True)
        return result, warnings


def sc_status() -> dict:
    cli = find_cli()
    return {"solidcraft": bool(cli), "cli": cli}


def default_source(design: str) -> str:
    s = re.sub(r"[^a-z0-9_-]+", "-", design.lower()).strip("-")
    return (s or "solidcraft")[:40]

