"""Minimal 3MF writer (one object per placed part), standard library only."""
from __future__ import annotations

import io
import zipfile
from xml.sax.saxutils import quoteattr

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
"""

RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""


def _mesh_xml(tris) -> str:
    index: dict = {}
    verts: list[str] = []
    faces: list[str] = []
    for i in range(0, len(tris), 9):
        ids = []
        for k in range(3):
            x, y, z = tris[i + 3 * k], tris[i + 3 * k + 1], tris[i + 3 * k + 2]
            key = (round(x, 4), round(y, 4), round(z, 4))
            vid = index.get(key)
            if vid is None:
                vid = len(verts)
                index[key] = vid
                verts.append(f'<vertex x="{key[0]:g}" y="{key[1]:g}" z="{key[2]:g}"/>')
            ids.append(vid)
        if ids[0] != ids[1] and ids[1] != ids[2] and ids[0] != ids[2]:
            faces.append(f'<triangle v1="{ids[0]}" v2="{ids[1]}" v3="{ids[2]}"/>')
    return ("<mesh><vertices>" + "".join(verts) + "</vertices><triangles>"
            + "".join(faces) + "</triangles></mesh>")


def build_3mf(objects: list[tuple[str, object]]) -> bytes:
    """objects: [(name, flat_tris_in_world_mm), ...] -> 3MF zip bytes."""
    if not objects:
        raise ValueError("nothing to export")
    res = []
    items = []
    for n, (name, tris) in enumerate(objects, start=1):
        res.append(f'<object id="{n}" type="model" name={quoteattr(name)}>{_mesh_xml(tris)}</object>')
        items.append(f'<item objectid="{n}"/>')
    model = ('<?xml version="1.0" encoding="UTF-8"?>\n'
             '<model unit="millimeter" xml:lang="en-US" '
             'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
             '<metadata name="Application">cyberdeck-sim</metadata>'
             "<resources>" + "".join(res) + "</resources><build>" + "".join(items) + "</build></model>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", model)
    return buf.getvalue()
