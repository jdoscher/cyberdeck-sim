// Mesh-level overlap check: sample points of one part tested for being inside the other.
import * as THREE from 'three';

const DIRS = [new THREE.Vector3(0.5774, 0.5773, 0.5775).normalize(), new THREE.Vector3(-0.31, 0.7071, -0.6353).normalize()];

/** Returns [[uidA, uidB], ...] for parts whose solids interpenetrate (touching faces don't count). */
export function findOverlaps(assembly, budgetMs = 120) {
  const t0 = performance.now();
  assembly.root.updateMatrixWorld(true);
  const items = assembly.list().map(r => {
    const e = assembly.entry(r.uid);
    const mw = e.mesh.matrixWorld;
    const box = e.info.bbox.clone().applyMatrix4(mw).expandByScalar(-0.3);
    return { uid: r.uid, e, mw, box };
  });
  const out = [];
  let partial = false;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (!a.box.intersectsBox(b.box)) continue;
      if (performance.now() - t0 > budgetMs) { partial = true; continue; }
      if (pointsInside(a, b) || pointsInside(b, a)) out.push([a.uid, b.uid]);
    }
  }
  out.partial = partial;
  return out;
}

function pointsInside(src, dst) {
  const toDst = dst.mw.clone().invert().multiply(src.mw);
  const bb = dst.e.info.bbox;
  const q = new THREE.Vector3();
  for (const p of src.e.info.samples) {
    q.copy(p).applyMatrix4(toDst);
    if (!bb.containsPoint(q)) continue;
    if (inside(dst.e.info.geometry.attributes.position.array, q, DIRS[0]) && inside(dst.e.info.geometry.attributes.position.array, q, DIRS[1])) return true;
  }
  return false;
}

/** Ray parity test (Moller-Trumbore over raw triangles). */
function inside(a, o, d) {
  let hits = 0;
  const ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
  for (let i = 0; i < a.length; i += 9) {
    const e1x = a[i + 3] - a[i], e1y = a[i + 4] - a[i + 1], e1z = a[i + 5] - a[i + 2];
    const e2x = a[i + 6] - a[i], e2y = a[i + 7] - a[i + 1], e2z = a[i + 8] - a[i + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-9 && det < 1e-9) continue;
    const inv = 1 / det;
    const tx = ox - a[i], ty = oy - a[i + 1], tz = oz - a[i + 2];
    const uu = (tx * px + ty * py + tz * pz) * inv;
    if (uu < 0 || uu > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const vv = (dx * qx + dy * qy + dz * qz) * inv;
    if (vv < 0 || uu + vv > 1) continue;
    if ((e2x * qx + e2y * qy + e2z * qz) * inv > 1e-6) hits++;
  }
  return (hits & 1) === 1;
}
