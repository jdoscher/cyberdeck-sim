"""`.deck` files: a zip of deck.json plus every non-builtin part the layout uses."""
from __future__ import annotations

import io
import json
import re
import time
import zipfile
from pathlib import Path

from .parts import Library

NAME_RE = re.compile(r"^[A-Za-z0-9 ._()-]{1,80}$")
DECK_FORMAT = 1


def safe_name(name: str) -> str:
    name = (name or "").strip()
    if name.lower().endswith(".deck"):
        name = name[:-5]
    if not NAME_RE.match(name) or name.startswith("."):
        raise ValueError("deck name may use letters, digits, space . _ ( ) - (max 80)")
    return name


def build_deck(lib: Library, deck: dict) -> bytes:
    if not isinstance(deck, dict) or not isinstance(deck.get("instances"), list):
        raise ValueError("deck must have an instances list")
    deck = dict(deck)
    deck["format"] = DECK_FORMAT
    deck.setdefault("saved", time.strftime("%Y-%m-%dT%H:%M:%S"))
    used = sorted({i["part"] for i in deck["instances"]})
    for pid in used:
        if not lib.exists(pid):
            raise ValueError(f"deck uses unknown part {pid}")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("deck.json", json.dumps(deck, indent=1))
        for pid in used:
            if pid.startswith("builtin/"):
                continue
            d = lib.part_dir(pid)
            for f in ("part.stl", "part.json", "license.txt", "README.md"):
                if (d / f).is_file():
                    z.write(d / f, f"parts/{pid}/{f}")
    return buf.getvalue()


def open_deck(lib: Library, data: bytes) -> dict:
    """Read a .deck zip, install its parts, and return the deck with part ids remapped."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise ValueError("not a .deck file (bad zip)") from e
    with z:
        try:
            deck = json.loads(z.read("deck.json"))
        except KeyError as e:
            raise ValueError("not a .deck file (no deck.json)") from e
        if deck.get("format", 0) > DECK_FORMAT:
            raise ValueError(f"deck format {deck.get('format')} is newer than this app ({DECK_FORMAT})")
        mapping = lib.install_from_zip(z, prefix="parts/", source="user")
    missing = []
    for inst in deck.get("instances", []):
        pid = inst.get("part", "")
        if pid in mapping:
            inst["part"] = mapping[pid]
        elif not lib.exists(pid):
            missing.append(pid)
    deck["missing_parts"] = sorted(set(missing))
    deck["installed_parts"] = {k: v for k, v in mapping.items() if k != v}
    return deck


def list_decks(folder: Path) -> list[dict]:
    out = []
    for p in sorted(Path(folder).glob("*.deck"), key=lambda p: p.stat().st_mtime, reverse=True):
        out.append({"name": p.stem, "bytes": p.stat().st_size,
                    "modified": time.strftime("%Y-%m-%d %H:%M", time.localtime(p.stat().st_mtime))})
    return out
