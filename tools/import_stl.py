#!/usr/bin/env python3
"""Import STL files into the part library from the command line.

    python3 tools/import_stl.py --source mykit --author "Your Name" --keep-coords path/to/export/*.stl

--keep-coords keeps the file's own coordinates (assembly exports then drop in already
assembled); otherwise each part is centred on XY and set on z=0. Names come from the
file name, minus a common prefix you give with --strip.
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from simlib.parts import CATEGORIES, Library, guess_category  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--source", default="user", help="library folder: user (default), or a name like mykit")
    ap.add_argument("--units", default="mm", choices=["mm", "cm", "m", "in"])
    ap.add_argument("--keep-coords", action="store_true")
    ap.add_argument("--strip", default="", help="prefix to drop from names, e.g. 'mykit '")
    ap.add_argument("--author", default="", help="author recorded in each part.json")
    ap.add_argument("--data", type=Path, default=ROOT)
    args = ap.parse_args()
    lib = Library(args.data / "parts")
    for f in args.files:
        if f.suffix.lower() != ".stl":
            continue
        name = f.stem
        if args.strip and name.startswith(args.strip):
            name = name[len(args.strip):]
        cat = guess_category(name)
        part = lib.import_stl(f.read_bytes(), name, source=args.source, units=args.units,
                              recenter=not args.keep_coords,
                              meta={"category": cat if cat in CATEGORIES else "misc",
                                    "author": args.author})
        lic = f.parent / "license.txt"
        if lic.is_file():
            shutil.copy(lic, lib.part_dir(part["id"]) / "license.txt")
        s = part["stats"]
        print(f"{part['id']:55} {s['triangles']:7d} tris  size {s['size']}  [{cat}]")


if __name__ == "__main__":
    main()
