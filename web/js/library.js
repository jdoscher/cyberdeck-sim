// Part library on the client: metadata from /api/parts and cached geometry per part.
import * as THREE from 'three';
import { STLLoader } from 'three/addons/STLLoader.js';

const loader = new STLLoader();

export class Library {
  constructor() {
    this.parts = new Map();   // id -> meta
    this.geo = new Map();     // id -> Promise<GeoInfo>
  }

  async refresh() {
    const res = await fetch('/api/parts');
    const list = await res.json();
    this.parts.clear();
    for (const p of list) if (!p.error) this.parts.set(p.id, p);
    return list;
  }

  meta(id) { return this.parts.get(id); }

  /** Geometry, edges, bbox and sample points for a part, loaded once. */
  geometry(id) {
    if (!this.geo.has(id)) {
      const meta = this.parts.get(id);
      if (!meta) return Promise.reject(new Error(`unknown part ${id}`));
      this.geo.set(id, fetch(meta.stl).then(r => {
        if (!r.ok) throw new Error(`could not load ${id}`);
        return r.arrayBuffer();
      }).then(buf => buildInfo(loader.parse(buf))));
    }
    return this.geo.get(id);
  }

  forget(id) { this.geo.delete(id); }
}

function buildInfo(geometry) {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const tris = geometry.attributes.position.count / 3;
  // Feature edges only: this is what gives imported meshes the line-art look.
  const edges = new THREE.EdgesGeometry(geometry, tris > 60000 ? 40 : 30);
  const bbox = geometry.boundingBox.clone();
  return { geometry, edges, bbox, tris, samples: samplePoints(geometry, 260), planes: new Map(), volume: meshVolume(geometry) };
}

/** Up to n vertices spread over the mesh, pulled 0.4 mm toward the bbox centre (so touching faces don't count as overlap). */
function samplePoints(geometry, n) {
  const pos = geometry.attributes.position;
  const c = new THREE.Vector3();
  geometry.boundingBox.getCenter(c);
  const step = Math.max(1, Math.floor(pos.count / n));
  const pts = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += step) {
    v.fromBufferAttribute(pos, i);
    const d = c.clone().sub(v);
    const len = d.length();
    if (len > 0.8) v.addScaledVector(d, 0.4 / len);
    pts.push(v.clone());
  }
  return pts;
}

function meshVolume(geometry) {
  const p = geometry.attributes.position.array;
  let vol = 0;
  for (let i = 0; i < p.length; i += 9) {
    vol += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7])
      - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6])
      + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  }
  return Math.abs(vol);
}

/**
 * Area-weighted centre of every triangle lying in the plane (normal n, through point p),
 * all in part-local coordinates. Used to snap attach picks to the middle of a face.
 */
export function planeCenter(info, n, p) {
  const key = `${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)},${n.dot(p).toFixed(2)}`;
  if (info.planes.has(key)) return info.planes.get(key).clone();
  const a = info.geometry.attributes.position.array;
  const d = n.dot(p);
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  const acc = new THREE.Vector3();
  let area = 0;
  for (let i = 0; i < a.length; i += 9) {
    v0.set(a[i], a[i + 1], a[i + 2]); v1.set(a[i + 3], a[i + 4], a[i + 5]); v2.set(a[i + 6], a[i + 7], a[i + 8]);
    e1.subVectors(v1, v0); e2.subVectors(v2, v0); cr.crossVectors(e1, e2);
    const ar = cr.length() / 2;
    if (ar < 1e-9) continue;
    cr.normalize();
    if (cr.dot(n) < 0.999 || Math.abs(v0.dot(n) - d) > 0.05) continue;
    acc.addScaledVector(v0.add(v1).add(v2).multiplyScalar(1 / 3), ar);
    area += ar;
  }
  const out = area > 0 ? acc.multiplyScalar(1 / area) : p.clone();
  // Keep exactly on the plane.
  out.addScaledVector(n, d - out.dot(n));
  info.planes.set(key, out.clone());
  return out;
}
