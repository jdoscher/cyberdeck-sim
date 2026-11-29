"""Part library: folders of part.stl + part.json under parts/<source>/<slug>/."""
from __future__ import annotations

import io
import json
import re
import zipfile
from pathlib import Path

from . import stl

ID_RE = re.compile(r"^[a-z0-9_-]{1,40}/[a-z0-9._-]{1,80}$")
SOURCES_READONLY = {"builtin"}
UNIT_SCALE = {"mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4}
CATEGORIES = ["compute", "display", "input", "power", "radio", "structure", "misc"]

DEFAULT_META = {
    "format": 1,
    "name": "Unnamed part",
    "category": "misc",
    "description": "",
    "units": "mm",
    "color": "#8a8f98",
    "mass_g": None,
    "power": {"idle_w": 0.0, "typ_w": 0.0, "peak_w": 0.0, "volts": 5.0},
    "connectors": [],
}

EDITABLE_KEYS = {"name", "category", "description", "color", "mass_g", "power", "battery",
                 "regulator", "screen", "connectors", "notes", "author", "license"}


def guess_category(name: str) -> str:
    n = name.lower()
    for words, cat in ((("display", "screen", "lcd", "monitor"), "display"),
                       (("battery", "power", "inverter", "psu", "usb", "switch"), "power"),
                       (("raspberry", "compute", "board", "pi base", "sbc"), "compute"),
                       (("keyboard", "knob", "joystick", "trackball", "button"), "input"),
                       (("antenna", "radio", "lora", "sdr"), "radio")):
        if any(w in n for w in words):
            return cat
    return "structure"


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9._-]+", "-", name.lower()).strip("-.")
    return (s or "part")[:80]


class Library:
    def __init__(self, root: Path, builtin_dir: Path | None = None):
        """root holds parts/<source>/<slug>/. builtin_dir, when given, serves the read-only
        `builtin` source from somewhere else (the app folder), so `--data DIR` keeps the built-ins."""
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / "user").mkdir(exist_ok=True)
        self.builtin_dir = Path(builtin_dir) if builtin_dir else None
        self._stats_cache: dict[str, tuple[float, dict]] = {}

    def _source_dirs(self) -> list[Path]:
        dirs = {p.name: p for p in self.root.iterdir() if p.is_dir()}
        if self.builtin_dir and self.builtin_dir.is_dir():
            dirs["builtin"] = self.builtin_dir
        return [dirs[k] for k in sorted(dirs)]

    # ---- lookup -------------------------------------------------------
    def part_dir(self, part_id: str) -> Path:
        if not ID_RE.match(part_id):
            raise KeyError(f"bad part id {part_id!r}")
        source, slug = part_id.split("/")
        if source == "builtin" and self.builtin_dir:
            base, d = self.builtin_dir.resolve(), (self.builtin_dir / slug).resolve()
        else:
            base, d = self.root.resolve(), (self.root / part_id).resolve()
        if base not in d.parents:
            raise KeyError("path escape")
        return d

    def exists(self, part_id: str) -> bool:
        try:
            return (self.part_dir(part_id) / "part.stl").is_file()
        except KeyError:
            return False

    def stl_bytes(self, part_id: str) -> bytes:
        return (self.part_dir(part_id) / "part.stl").read_bytes()

    def meta(self, part_id: str) -> dict:
        d = self.part_dir(part_id)
        meta = dict(DEFAULT_META)
        pj = d / "part.json"
        if pj.is_file():
            meta.update(json.loads(pj.read_text()))
        meta["id"] = part_id
        meta["source"] = part_id.split("/")[0]
        meta["editable"] = meta["source"] not in SOURCES_READONLY
        meta["stl"] = f"/parts/{part_id}/part.stl"
        meta["stats"] = self._stats(part_id)
        return meta

    def _stats(self, part_id: str) -> dict:
        p = self.part_dir(part_id) / "part.stl"
        mtime = p.stat().st_mtime
        hit = self._stats_cache.get(part_id)
        if hit and hit[0] == mtime:
            return hit[1]
        s = stl.stats(stl.parse_stl(p.read_bytes()))
        self._stats_cache[part_id] = (mtime, s)
        return s

    def list(self) -> list[dict]:
        out = []
        for src in self._source_dirs():
            name = "builtin" if src == self.builtin_dir else src.name
            for d in sorted(p for p in src.iterdir() if p.is_dir()):
                pid = f"{name}/{d.name}"
                if ID_RE.match(pid) and (d / "part.stl").is_file():
                    try:
                        out.append(self.meta(pid))
                    except (stl.STLError, json.JSONDecodeError, OSError) as e:
                        out.append({"id": pid, "error": str(e)})
        return out

    # ---- writes -------------------------------------------------------
    def _free_id(self, source: str, name: str) -> str:
        base = slugify(name)
        pid = f"{source}/{base}"
        n = 2
        while self.exists(pid):
            pid = f"{source}/{base}-{n}"
            n += 1
        return pid

    def import_stl(self, data: bytes, name: str, *, source: str = "user", units: str = "mm",
                   recenter: bool = True, meta: dict | None = None, replace: bool = False) -> dict:
        """Store an STL as a new part: converted to binary mm, optionally centred on XY, sitting on z=0."""
        if source in SOURCES_READONLY:
            raise PermissionError("builtin parts are read-only")
        if units not in UNIT_SCALE:
            raise ValueError(f"units must be one of {sorted(UNIT_SCALE)}")
        tris = stl.parse_stl(data)
        scale = UNIT_SCALE[units]
        tris = stl.scale_translate(tris, scale)
        s = stl.stats(tris)
        offset = [0.0, 0.0, 0.0]
        if recenter:
            mn, mx = s["bbox_min"], s["bbox_max"]
            offset = [-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]]
            tris = stl.scale_translate(tris, 1.0, offset)
        pid = f"{source}/{slugify(name)}"
        if not (replace and self.exists(pid)):
            pid = self._free_id(source, name)
        d = self.part_dir(pid)
        d.mkdir(parents=True, exist_ok=True)
        (d / "part.stl").write_bytes(stl.write_binary_stl(tris, name))
        m = {k: v for k, v in DEFAULT_META.items()}
        m.update({"name": name, "source_units": units,
                  "file_offset": [round(-v, 4) for v in offset]})
        if meta:
            m.update({k: v for k, v in meta.items() if k in EDITABLE_KEYS})
        if (d / "part.json").is_file():
            # Re-import over an existing part: keep everything the user set by hand
            # (power, battery, colour...); only the geometry-derived fields change.
            old = json.loads((d / "part.json").read_text())
            old.update({k: m[k] for k in ("source_units", "file_offset")})
            for k in ("notes",):
                if k in m:
                    old[k] = m[k]
            m = old
        (d / "part.json").write_text(json.dumps(m, indent=2) + "\n")
        return self.meta(pid)

    def update_meta(self, part_id: str, patch: dict) -> dict:
        if part_id.split("/")[0] in SOURCES_READONLY:
            raise PermissionError("builtin parts are read-only; duplicate it first")
        d = self.part_dir(part_id)
        pj = d / "part.json"
        cur = json.loads(pj.read_text()) if pj.is_file() else dict(DEFAULT_META)
        for k, v in patch.items():
            if k in EDITABLE_KEYS:
                if v is None and k not in ("mass_g",):
                    cur.pop(k, None)
                else:
                    cur[k] = v
        pj.write_text(json.dumps(cur, indent=2) + "\n")
        return self.meta(part_id)

    def duplicate(self, part_id: str, name: str | None = None) -> dict:
        src = self.part_dir(part_id)
        meta = json.loads((src / "part.json").read_text()) if (src / "part.json").is_file() else {}
        name = name or (str(meta.get("name") or "part") + " copy")
        pid = self._free_id("user", name)
        d = self.part_dir(pid)
        d.mkdir(parents=True)
        (d / "part.stl").write_bytes((src / "part.stl").read_bytes())
        meta["name"] = name
        meta["derived_from"] = part_id
        (d / "part.json").write_text(json.dumps(meta, indent=2) + "\n")
        return self.meta(pid)

    # ---- packs (zip of one or more part folders) ------------------------
    def pack(self, part_ids: list[str]) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for pid in part_ids:
                d = self.part_dir(pid)
                for f in ("part.stl", "part.json", "license.txt", "README.md"):
                    if (d / f).is_file():
                        z.write(d / f, f"parts/{pid.split('/')[1]}/{f}")
        return buf.getvalue()

    def install_from_zip(self, z: zipfile.ZipFile, prefix: str = "parts/",
                         source: str = "user") -> dict[str, str]:
        """Install part folders found in a zip. Returns {slug_in_zip: installed_part_id}.

        A part identical to one already installed (same STL bytes and json) is reused.
        """
        found: dict[str, dict[str, bytes]] = {}
        for info in z.infolist():
            name = info.filename
            if not name.startswith(prefix) or info.is_dir():
                continue
            rest = name[len(prefix):].split("/")
            if len(rest) == 3:          # parts/<source>/<slug>/<file> (deck files)
                key, fname = f"{rest[0]}/{rest[1]}", rest[2]
            elif len(rest) == 2:        # parts/<slug>/<file> (part packs)
                key, fname = rest[0], rest[1]
            else:
                continue
            if fname in ("part.stl", "part.json", "license.txt", "README.md"):
                if info.file_size > 200 * 1024 * 1024:
                    raise ValueError(f"{name} is too large")
                found.setdefault(key, {})[fname] = z.read(info)
        mapping = {}
        for key, files in found.items():
            if "part.stl" not in files:
                continue
            stl.parse_stl(files["part.stl"])  # validate
            meta = json.loads(files.get("part.json", b"{}") or b"{}")
            slug = slugify(key.split("/")[-1])
            # Reuse an identical installed part (same source/slug or same user slug).
            for cand in ([key] if "/" in key else []) + [f"{source}/{slug}"]:
                if ID_RE.match(cand) and self.exists(cand):
                    d = self.part_dir(cand)
                    same_stl = (d / "part.stl").read_bytes() == files["part.stl"]
                    cur_meta = json.loads((d / "part.json").read_text()) if (d / "part.json").is_file() else {}
                    if same_stl and cur_meta == meta:
                        mapping[key] = cand
                        break
            if key in mapping:
                continue
            pid = self._free_id(source, slug)
            d = self.part_dir(pid)
            d.mkdir(parents=True)
            for fname, data in files.items():
                (d / fname).write_bytes(data)
            mapping[key] = pid
        return mapping
