"""STL read/write and simple mesh math, standard library only.

Meshes are flat lists of floats: 9 per triangle (x0,y0,z0, x1,y1,z1, x2,y2,z2), in mm.
"""
from __future__ import annotations

import math
import re
import struct
from array import array

_FLOAT = rb"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"
_VERTEX_RE = re.compile(rb"vertex\s+(" + _FLOAT + rb")\s+(" + _FLOAT + rb")\s+(" + _FLOAT + rb")")


class STLError(ValueError):
    pass


def parse_stl(data: bytes) -> array:
    """Parse binary or ASCII STL bytes into a flat float array (9 floats per triangle)."""
    if len(data) >= 84:
        (count,) = struct.unpack_from("<I", data, 80)
        if 84 + 50 * count == len(data):
            return _parse_binary(data, count)
    head = data[:512].lstrip().lower()
    if head.startswith(b"solid") and b"facet" in data[:4096].lower():
        return _parse_ascii(data)
    if len(data) >= 84:
        (count,) = struct.unpack_from("<I", data, 80)
        if count and 84 + 50 * count <= len(data):
            return _parse_binary(data, count)
    raise STLError("not a readable STL file")


def _parse_binary(data: bytes, count: int) -> array:
    out = array("f")
    rec = struct.Struct("<12x9f2x")
    for i in range(count):
        out.extend(rec.unpack_from(data, 84 + 50 * i))
    if not count:
        raise STLError("STL has no triangles")
    return out


def _parse_ascii(data: bytes) -> array:
    verts = _VERTEX_RE.findall(data)
    if not verts or len(verts) % 3:
        raise STLError("ASCII STL has no complete triangles")
    out = array("f")
    for x, y, z in verts:
        out.append(float(x))
        out.append(float(y))
        out.append(float(z))
    return out


def write_binary_stl(tris, name: str = "cyberdeck-sim") -> bytes:
    """Serialise a flat triangle list to binary STL (normals computed)."""
    n = len(tris) // 9
    header = name.encode("ascii", "replace")[:80].ljust(80, b" ")
    parts = [header, struct.pack("<I", n)]
    rec = struct.Struct("<12fH")
    for i in range(n):
        t = tris[9 * i: 9 * i + 9]
        nx, ny, nz = _normal(t)
        parts.append(rec.pack(nx, ny, nz, *t, 0))
    return b"".join(parts)


def _normal(t):
    ax, ay, az = t[3] - t[0], t[4] - t[1], t[5] - t[2]
    bx, by, bz = t[6] - t[0], t[7] - t[1], t[8] - t[2]
    nx, ny, nz = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx
    ln = math.sqrt(nx * nx + ny * ny + nz * nz)
    if ln == 0:
        return 0.0, 0.0, 0.0
    return nx / ln, ny / ln, nz / ln


def stats(tris) -> dict:
    """Bounding box, triangle count, surface area (mm^2) and enclosed volume (mm^3)."""
    n = len(tris) // 9
    if not n:
        raise STLError("empty mesh")
    xs, ys, zs = tris[0::3], tris[1::3], tris[2::3]
    vol = 0.0
    area = 0.0
    for i in range(n):
        x0, y0, z0, x1, y1, z1, x2, y2, z2 = tris[9 * i: 9 * i + 9]
        vol += (x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2)) / 6.0
        ax, ay, az = x1 - x0, y1 - y0, z1 - z0
        bx, by, bz = x2 - x0, y2 - y0, z2 - z0
        cx, cy, cz = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx
        area += 0.5 * math.sqrt(cx * cx + cy * cy + cz * cz)
    mn = [min(xs), min(ys), min(zs)]
    mx = [max(xs), max(ys), max(zs)]
    return {
        "triangles": n,
        "bbox_min": [round(v, 4) for v in mn],
        "bbox_max": [round(v, 4) for v in mx],
        "size": [round(mx[i] - mn[i], 4) for i in range(3)],
        "area_mm2": round(area, 3),
        "volume_mm3": round(abs(vol), 3),
    }


def scale_translate(tris, scale: float = 1.0, offset=(0.0, 0.0, 0.0)) -> array:
    out = array("f", tris)
    ox, oy, oz = offset
    for i in range(0, len(out), 3):
        out[i] = out[i] * scale + ox
        out[i + 1] = out[i + 1] * scale + oy
        out[i + 2] = out[i + 2] * scale + oz
    return out


def transform(tris, m) -> array:
    """Apply a 4x4 matrix given column-major (three.js Matrix4.elements order)."""
    if len(m) != 16:
        raise ValueError("matrix must have 16 elements")
    out = array("f", tris)
    for i in range(0, len(out), 3):
        x, y, z = out[i], out[i + 1], out[i + 2]
        out[i] = m[0] * x + m[4] * y + m[8] * z + m[12]
        out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
        out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
    # A mirroring matrix flips winding; restore outward normals.
    det = (m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2])
           + m[8] * (m[1] * m[6] - m[5] * m[2]))
    if det < 0:
        for i in range(0, len(out), 9):
            for k in range(3):
                out[i + 3 + k], out[i + 6 + k] = out[i + 6 + k], out[i + 3 + k]
    return out
