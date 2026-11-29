// How parts look: shaded low-poly or line art, theme colours, highlights, screens, connectors.
import * as THREE from 'three';

const SCREEN_W = 512;

export class Look {
  constructor() {
    this.theme = null;
    this.lineArt = false;
    this.showConnectors = false;
    this.entries = new Set();
    this.connectorGeo = new THREE.OctahedronGeometry(3.2);
  }

  make(info, meta) {
    const obj = new THREE.Group();
    const shaded = new THREE.MeshStandardMaterial({ flatShading: true, side: THREE.DoubleSide, roughness: 0.82, metalness: 0.08, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const flat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const mesh = new THREE.Mesh(info.geometry, shaded);
    const edges = new THREE.LineSegments(info.edges, new THREE.LineBasicMaterial({ transparent: true }));
    edges.raycast = () => {};
    obj.add(mesh, edges);
    const ent = { obj, mesh, edges, shaded, flat, meta, state: {} };

    ent.connectors = new THREE.Group();
    for (const c of meta.connectors || []) {
      const m = new THREE.Mesh(this.connectorGeo, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
      m.position.fromArray(c.point);
      m.renderOrder = 10;
      m.userData.connector = c;
      ent.connectors.add(m);
    }
    obj.add(ent.connectors);

    if (meta.screen) {
      const sc = meta.screen;
      const [w, h] = sc.size;
      const canvas = document.createElement('canvas');
      canvas.width = SCREEN_W;
      canvas.height = Math.max(64, Math.round(SCREEN_W * h / w));
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      const n = new THREE.Vector3().fromArray(sc.normal).normalize();
      const up = new THREE.Vector3().fromArray(sc.up || [0, 1, 0]).normalize();
      const x = new THREE.Vector3().crossVectors(up, n).normalize();
      plane.matrixAutoUpdate = false;
      plane.matrix.makeBasis(x, up, n).setPosition(new THREE.Vector3().fromArray(sc.center).addScaledVector(n, 0.25));
      plane.raycast = () => {};
      obj.add(plane);
      ent.screen = { canvas, tex, plane, cols: Math.max(26, Math.min(48, Math.round(w / 3.4))), rows: 0 };
      ent.screen.rows = Math.floor(canvas.height / (canvas.width / (ent.screen.cols + 1) / 0.6 * 1.12)) - 1;
    }
    this.entries.add(ent);
    this.style(ent);
    return ent;
  }

  dispose(ent) {
    this.entries.delete(ent);
    ent.shaded.dispose(); ent.flat.dispose(); ent.edges.material.dispose();
    ent.connectors.children.forEach(c => c.material.dispose());
    if (ent.screen) { ent.screen.tex.dispose(); ent.screen.plane.material.dispose(); ent.screen.plane.geometry.dispose(); }
  }

  setTheme(t) { this.theme = t; this.restyleAll(); }
  setLineArt(on) { this.lineArt = on; this.restyleAll(); }
  setConnectors(on) { this.showConnectors = on; this.restyleAll(); }
  restyleAll() { for (const e of this.entries) this.style(e); }

  /** state: {selected, overlap, source} */
  setState(ent, patch) { Object.assign(ent.state, patch); this.style(ent); }

  style(ent) {
    const t = this.theme;
    if (!t) return;
    const st = ent.state;
    const fill = new THREE.Color(t.fill).lerp(new THREE.Color(ent.meta.color || '#888888'), 0.55);
    ent.shaded.color.copy(fill);
    ent.shaded.emissive.set(st.selected || st.source ? t.accent : '#000000');
    ent.shaded.emissiveIntensity = st.source ? 0.35 : st.selected ? 0.18 : 0;
    ent.flat.color.set(st.selected || st.source ? new THREE.Color(t.bg).lerp(new THREE.Color(t.accent), 0.12) : t.bg);
    ent.mesh.material = this.lineArt ? ent.flat : ent.shaded;
    const lm = ent.edges.material;
    lm.color.set(st.overlap ? t.warn : st.selected || st.source ? t.accent : t.fg);
    lm.opacity = st.overlap || st.selected || st.source ? 1 : this.lineArt ? 0.95 : 0.5;
    ent.connectors.visible = this.showConnectors;
    for (const c of ent.connectors.children) { c.material.color.set(t.accent); c.material.opacity = 0.9; }
  }
}
