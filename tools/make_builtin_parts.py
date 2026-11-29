#!/usr/bin/env python3
"""Generate the built-in low-poly starter parts (parts/builtin/*).

Each part is a few boxes and low-segment cylinders, sized from the real hardware.
Power numbers are planning estimates, not measurements: they are labelled that way in
each part.json. Re-run after editing: python3 tools/make_builtin_parts.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from simlib import stl  # noqa: E402

OUT = ROOT / "parts" / "builtin"
EST = "Power figures are rough planning estimates; measure your own hardware."


class Mesh:
    def __init__(self):
        self.t: list[float] = []

    def tri(self, a, b, c):
        self.t.extend((*a, *b, *c))

    def quad(self, a, b, c, d):
        self.tri(a, b, c)
        self.tri(a, c, d)

    def box(self, x0, y0, z0, x1, y1, z1):
        p = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
             (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        for a, b, c, d in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            self.quad(p[a], p[b], p[c], p[d])
        return self

    def cbox(self, cx, cy, z0, w, d, h):
        """Box centred on (cx, cy) in XY, from z0 up by h."""
        return self.box(cx - w / 2, cy - d / 2, z0, cx + w / 2, cy + d / 2, z0 + h)

    def cyl(self, c0, c1, r, seg=8):
        """Closed cylinder between centre points c0 and c1."""
        ax = [c1[i] - c0[i] for i in range(3)]
        ln = math.sqrt(sum(a * a for a in ax))
        ax = [a / ln for a in ax]
        ref = (0, 0, 1) if abs(ax[2]) < 0.9 else (1, 0, 0)
        u = _norm(_cross(ax, ref))
        v = _cross(ax, u)
        ring = []
        for k in range(seg):
            a = 2 * math.pi * (k + 0.5) / seg
            ring.append([math.cos(a) * u[i] * r + math.sin(a) * v[i] * r for i in range(3)])
        b = [tuple(c0[i] + p[i] for i in range(3)) for p in ring]
        t = [tuple(c1[i] + p[i] for i in range(3)) for p in ring]
        for k in range(seg):
            n = (k + 1) % seg
            self.quad(b[k], b[n], t[n], t[k])
            self.tri(tuple(c0), b[n], b[k])
            self.tri(tuple(c1), t[k], t[n])
        return self

    def sphere(self, c, r, seg=10, rings=6):
        pts = []
        for j in range(rings + 1):
            th = math.pi * j / rings
            pts.append([(c[0] + r * math.sin(th) * math.cos(2 * math.pi * k / seg),
                         c[1] + r * math.sin(th) * math.sin(2 * math.pi * k / seg),
                         c[2] + r * math.cos(th)) for k in range(seg)])
        for j in range(rings):
            for k in range(seg):
                n = (k + 1) % seg
                a, b, cc, d = pts[j][k], pts[j][n], pts[j + 1][n], pts[j + 1][k]
                if j == 0:
                    self.tri(a, cc, d)
                elif j == rings - 1:
                    self.tri(a, b, d)
                else:
                    self.quad(a, d, cc, b)
        return self

    def tray(self, w, d, h, wall):
        """Open-top box, outer w x d x h, centred on XY, floor at z=0."""
        x, y = w / 2, d / 2
        self.box(-x, -y, 0, x, y, wall)                       # floor
        self.box(-x, -y, wall, x, -y + wall, h)                # front
        self.box(-x, y - wall, wall, x, y, h)                  # back
        self.box(-x, -y + wall, wall, -x + wall, y - wall, h)  # left
        self.box(x - wall, -y + wall, wall, x, y - wall, h)    # right
        return self


def _cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def _norm(a):
    ln = math.sqrt(sum(x * x for x in a))
    return [x / ln for x in a]


def bottom(z=0.0):
    return {"name": "bottom", "point": [0, 0, z], "normal": [0, 0, -1]}


def top(z):
    return {"name": "top", "point": [0, 0, z], "normal": [0, 0, 1]}


def parts():
    P = []

    m = Mesh().cbox(0, 0, 0, 85, 56, 1.6)
    m.cbox(42.5 - 8.75, -14, 1.6, 17.5, 13.1, 15.6).cbox(42.5 - 8.75, 4, 1.6, 17.5, 13.1, 15.6)  # USB stacks
    m.cbox(42.5 - 10.5, 20, 1.6, 21, 16, 13.5)       # Ethernet
    m.cbox(-6, 25.5, 1.6, 51, 5, 8.5)                # GPIO header
    m.cbox(-10, -2, 1.6, 15, 15, 2.4)                # SoC
    m.cbox(-30, -24, 1.6, 9, 7.5, 3.2)               # USB-C
    P.append(("pi5", m, {
        "name": "Raspberry Pi 5", "category": "compute", "color": "#2f7d4a", "mass_g": 46,
        "description": "85 x 56 mm SBC, ports on the +X edge.",
        "power": {"idle_w": 2.7, "typ_w": 5.0, "peak_w": 12.0, "volts": 5.0},
        "connectors": [bottom(), top(1.6)], "notes": EST}))

    m = Mesh().cbox(0, 0, 0, 65, 30, 1.4).cbox(0, 0, 1.4, 14, 14, 1.5).cbox(0, 12, 1.4, 51, 5, 8.5)
    P.append(("pi-zero-2w", m, {
        "name": "Raspberry Pi Zero 2 W", "category": "compute", "color": "#2f7d4a", "mass_g": 11,
        "description": "65 x 30 mm, header fitted.",
        "power": {"idle_w": 0.6, "typ_w": 1.4, "peak_w": 3.0, "volts": 5.0},
        "connectors": [bottom()], "notes": EST}))

    def display(slug, name, w, d, t, aw, ad, mass, pw, desc):
        m = Mesh().cbox(0, 0, 0, w, d, t * 0.55).cbox(0, 0, t * 0.55, w - 6, d - 6, t * 0.45 - 0.8)
        m.cbox(0, 0, t - 0.8, aw + 2, ad + 2, 0.8)
        # Built screen-face-up: back at z=0, glass on +Z.
        return (slug, m, {
            "name": name, "category": "display", "color": "#1b1f27", "mass_g": mass,
            "description": desc,
            "power": pw,
            "screen": {"center": [0, 0, t], "normal": [0, 0, 1], "up": [0, 1, 0], "size": [aw, ad]},
            "connectors": [{"name": "back", "point": [0, 0, 0], "normal": [0, 0, -1]},
                           {"name": "glass", "point": [0, 0, t], "normal": [0, 0, 1]}],
            "notes": EST})

    P.append(display("display-5in", "5\" HDMI display", 121, 76, 8, 108, 65, 120,
                     {"idle_w": 1.0, "typ_w": 1.5, "peak_w": 2.0, "volts": 5.0},
                     "800x480-class 5 inch panel with driver board."))
    P.append(display("display-7in", "7\" touch display", 189.3, 120.2, 12, 155, 87, 280,
                     {"idle_w": 1.5, "typ_w": 2.5, "peak_w": 3.5, "volts": 5.0},
                     "Pi Touch Display 2 footprint (189.3 x 120.2 mm)."))
    P.append(display("display-10in", "10.1\" IPS display", 235, 143, 10, 223, 125, 380,
                     {"idle_w": 2.5, "typ_w": 4.0, "peak_w": 6.0, "volts": 12.0},
                     "1280x800-class 10.1 inch panel with HDMI driver."))

    m = Mesh()
    for i in range(4):
        x = -27.9 + i * 18.6
        m.cyl((x, -32.5, 9.3), (x, 32.5, 9.3), 9.25, seg=8)
    m.box(-37.2, -34, 0, 37.2, -32.5, 18.6).box(-37.2, 32.5, 0, 37.2, 34, 18.6)
    P.append(("battery-18650-2s2p", m, {
        "name": "18650 pack 2S2P", "category": "power", "color": "#3a59c8", "mass_g": 200,
        "description": "Four 3000 mAh cells, 7.4 V nominal, 43 Wh. Add a BMS.",
        "power": {"idle_w": 0.0, "typ_w": 0.0, "peak_w": 0.0, "volts": 7.4},
        "battery": {"wh": 43.2, "volts": 7.4, "max_w": 60},
        "connectors": [bottom(), top(18.6)], "notes": "Capacity assumes 3000 mAh cells."}))

    m = Mesh().cbox(0, 0, 0, 40, 25, 1.6).cbox(-16, 0, 1.6, 7.5, 9, 3.2).cbox(6, 0, 1.6, 10, 10, 5)
    m.cbox(16, 6, 1.6, 5, 8, 6).cbox(16, -6, 1.6, 5, 8, 6)
    P.append(("power-usbc-pd-buck", m, {
        "name": "USB-C PD + 5V/5A buck", "category": "power", "color": "#7a3fbf", "mass_g": 12,
        "description": "USB-C PD trigger feeding a 5 V / 5 A buck converter.",
        "power": {"idle_w": 0.05, "typ_w": 0.1, "peak_w": 0.2, "volts": 5.0},
        "regulator": {"efficiency": 0.9, "out_volts": 5.0, "max_w": 25},
        "connectors": [bottom()], "notes": EST}))

    m = Mesh().cbox(0, 0, 0, 232, 82, 12)
    pitch = 19.05
    for r in range(4):
        for c in range(12):
            x = (c - 5.5) * pitch
            y = (1.5 - r) * pitch
            m.cbox(x, y, 12, 17.5, 17.5, 7.5)
    P.append(("keyboard-40", m, {
        "name": "40% keyboard", "category": "input", "color": "#4a4f5a", "mass_g": 450,
        "description": "12 x 4 ortholinear, 19.05 mm pitch.",
        "power": {"idle_w": 0.05, "typ_w": 0.15, "peak_w": 1.0, "volts": 5.0},
        "connectors": [bottom()], "notes": EST}))

    m = Mesh().cbox(0, 0, 0, 50, 50, 18).sphere((0, 0, 20), 17, seg=10, rings=6)
    P.append(("trackball-34mm", m, {
        "name": "Trackball 34 mm", "category": "input", "color": "#b03a48", "mass_g": 70,
        "power": {"idle_w": 0.05, "typ_w": 0.1, "peak_w": 0.15, "volts": 5.0},
        "connectors": [bottom()], "notes": EST}))

    m = Mesh().cbox(0, 0, 0, 60, 26, 12).cbox(36, 0, 3.75, 12, 12, 4.5)
    m.cyl((-30, 0, 6), (-40, 0, 6), 3.2, seg=8)
    P.append(("sdr-rtl-v4", m, {
        "name": "RTL-SDR dongle", "category": "radio", "color": "#c0c4cc", "mass_g": 30,
        "description": "USB SDR receiver with SMA jack.",
        "power": {"idle_w": 1.2, "typ_w": 1.5, "peak_w": 1.7, "volts": 5.0},
        "connectors": [bottom()], "notes": EST}))

    m = Mesh().cbox(0, 0, 0, 51, 23, 1.6).cbox(-5, 0, 1.6, 15, 15, 2.5).cbox(20, 0, 1.6, 6, 6, 6)
    m.cyl((23, 0, 4.6), (73, 0, 4.6), 4, seg=8)
    P.append(("lora-sx1262", m, {
        "name": "LoRa SX1262 + antenna", "category": "radio", "color": "#1f6f8b", "mass_g": 20,
        "description": "Meshtastic-style 915 MHz node with a folded rubber-duck antenna.",
        "power": {"idle_w": 0.05, "typ_w": 0.15, "peak_w": 0.6, "volts": 3.3},
        "connectors": [bottom()], "notes": EST}))

    m = Mesh().tray(260, 180, 40, 3)
    P.append(("case-tray-260", m, {
        "name": "Deck tray 260x180", "category": "structure", "color": "#5b5e66", "mass_g": 350,
        "description": "Open-top printed tray, 3 mm walls, 40 mm deep.",
        "connectors": [{"name": "floor", "point": [0, 0, 3], "normal": [0, 0, 1]},
                       {"name": "rim", "point": [0, 0, 40], "normal": [0, 0, 1]}, bottom()]}))

    m = Mesh().cbox(0, 0, 0, 260, 180, 4)
    P.append(("lid-panel-260", m, {
        "name": "Lid panel 260x180", "category": "structure", "color": "#5b5e66", "mass_g": 160,
        "description": "Flat lid that hinges on the tray rim.",
        "connectors": [bottom(), top(4)]}))

    m = Mesh().cbox(0, 0, 0, 120, 12, 6).cyl((-55, 0, 6), (-55, 0, 30), 5, seg=8).cyl((55, 0, 6), (55, 0, 30), 5, seg=8)
    m.cyl((-55, 0, 30), (55, 0, 30), 6, seg=8)
    P.append(("carry-handle", m, {
        "name": "Carry handle", "category": "structure", "color": "#2b2e35", "mass_g": 60,
        "connectors": [bottom()]}))
    return P


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for slug, mesh, meta in parts():
        d = OUT / slug
        d.mkdir(exist_ok=True)
        (d / "part.stl").write_bytes(stl.write_binary_stl(mesh.t, meta["name"]))
        full = {"format": 1, "units": "mm", "author": "cyberdeck-sim", "license": "MIT"}
        full.update(meta)
        (d / "part.json").write_text(json.dumps(full, indent=2) + "\n")
        s = stl.stats(mesh.t)
        print(f"{slug:24} {s['triangles']:5d} tris  {s['size']}")


if __name__ == "__main__":
    main()
