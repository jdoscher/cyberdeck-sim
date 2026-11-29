// Assembly model: placed parts, the attach tree, mate frames, joints, explode, undo.
//
// Every record is plain JSON so it can be saved and undone as-is:
//   { uid, part, name, parent: uid|null,
//     matrix: [16]            (roots only: world placement)
//     mate: { o, n, u, v,     (mate frame in the parent's local space)
//             base0: [16],    (child pose in parent space right after attaching)
//             slide: {u, v, twist},
//             joint: {type: 'fixed'|'hinge'|'spin', edge: 'u-'|'u+'|'v-'|'v+', angle, min, max} } }
import * as THREE from 'three';

const V = a => new THREE.Vector3().fromArray(a);
const M = a => new THREE.Matrix4().fromArray(a);
const T = v => new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);
const DEG = Math.PI / 180;
const UNDO_LIMIT = 150;

export class Assembly {
  /** look.make(info, meta) -> {obj, mesh, edges, ...}; look.dispose(entry) */
  constructor(lib, look, scene) {
    this.lib = lib;
    this.look = look;
    this.root = new THREE.Group();
    this.root.name = 'assembly';
    scene.add(this.root);
    this.recs = new Map();
    this.ents = new Map();
    this.explode = 0;
    this.nextUid = 1;
    this.undoStack = [];
    this.redoStack = [];
    this.onChange = () => {};
  }

  // ---------- queries ----------
  rec(uid) { return this.recs.get(uid); }
  entry(uid) { return this.ents.get(uid); }
  list() { return [...this.recs.values()]; }
  childrenOf(uid) { return this.list().filter(r => r.parent === uid).map(r => r.uid); }
  rootOf(uid) { let r = this.recs.get(uid); while (r && r.parent != null) r = this.recs.get(r.parent); return r ? r.uid : null; }
  isDescendant(uid, ofUid) { let r = this.recs.get(uid); while (r && r.parent != null) { if (r.parent === ofUid) return true; r = this.recs.get(r.parent); } return false; }
  uidOfObject(o) { while (o) { if (o.userData && o.userData.uid != null) return o.userData.uid; o = o.parent; } return null; }

  // ---------- undo ----------
  snapshot() { return JSON.stringify(this.serialize()); }
  pushUndo(snap = this.snapshot()) {
    this.undoStack.push(snap);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  /** Record an edit that already happened, given the snapshot from before it. */
  commit(before) { if (before && before !== this.snapshot()) this.pushUndo(before); this.onChange('commit'); }
  async undo() { if (!this.undoStack.length) return false; this.redoStack.push(this.snapshot()); await this.load(JSON.parse(this.undoStack.pop()), { keepUndo: true }); return true; }
  async redo() { if (!this.redoStack.length) return false; this.undoStack.push(this.snapshot()); await this.load(JSON.parse(this.redoStack.pop()), { keepUndo: true }); return true; }

  // ---------- (de)serialise ----------
  serialize() {
    return { instances: this.list().map(r => JSON.parse(JSON.stringify(r))) };
  }

  async load(data, { keepUndo = false } = {}) {
    const incoming = (data.instances || []).filter(i => this.lib.meta(i.part));
    const missing = (data.instances || []).filter(i => !this.lib.meta(i.part)).map(i => i.part);
    await Promise.all(incoming.map(i => this.lib.geometry(i.part)));
    const keep = new Set();
    for (const i of incoming) {
      const e = this.ents.get(i.uid);
      if (e && e.part === i.part) keep.add(i.uid);
    }
    // Build new entries before touching live state, so the render loop never sees half a deck.
    const fresh = new Map();
    for (const i of incoming) if (!keep.has(i.uid)) fresh.set(i.uid, await this._build(i));
    for (const [uid, e] of this.ents) if (!keep.has(uid)) { e.obj.removeFromParent(); this.look.dispose(e); this.ents.delete(uid); }
    for (const [uid, e] of fresh) this.ents.set(uid, e);
    this.recs.clear();
    for (const i of incoming) this.recs.set(i.uid, i);
    // A parent that didn't load orphans its children: keep them where they were.
    for (const r of this.recs.values()) if (r.parent != null && !this.recs.has(r.parent)) { r.parent = null; r.mate = null; r.matrix = r.matrix || new THREE.Matrix4().toArray(); }
    this.nextUid = Math.max(0, ...incoming.map(i => i.uid)) + 1;
    if (!keepUndo) { this.undoStack.length = 0; this.redoStack.length = 0; }
    this.relink();
    this.onChange('load');
    return { missing: [...new Set(missing)] };
  }

  async _build(rec) {
    const info = await this.lib.geometry(rec.part);
    const meta = this.lib.meta(rec.part);
    const ent = this.look.make(info, meta);
    ent.part = rec.part;
    ent.info = info;
    ent.meta = meta;
    ent.obj.userData.uid = rec.uid;
    return ent;
  }

  // ---------- edits ----------
  async add(partId, matrix = new THREE.Matrix4(), { name, undo = true } = {}) {
    if (undo) this.pushUndo();
    const meta = this.lib.meta(partId);
    const rec = { uid: this.nextUid++, part: partId, name: name || meta.name, parent: null, matrix: matrix.toArray(), mate: null };
    const ent = await this._build(rec);
    this.ents.set(rec.uid, ent);
    this.recs.set(rec.uid, rec);
    this.relink();
    this.onChange('add');
    return rec.uid;
  }

  remove(uid) {
    const rec = this.recs.get(uid);
    if (!rec) return;
    this.pushUndo();
    for (const c of this.childrenOf(uid)) this._detach(c);
    const e = this.ents.get(uid);
    e.obj.removeFromParent();
    this.look.dispose(e);
    this.ents.delete(uid);
    this.recs.delete(uid);
    this.relink();
    this.onChange('remove');
  }

  async duplicate(uid) {
    const r = this.recs.get(uid);
    const w = this.worldMatrix(uid);
    w.premultiply(new THREE.Matrix4().makeTranslation(25, 25, 0));
    return this.add(r.part, w, { name: r.name });
  }

  detach(uid) {
    if (this.recs.get(uid)?.parent == null) return;
    this.pushUndo();
    this._detach(uid);
    this.relink();
    this.onChange('detach');
  }

  _detach(uid) {
    const saved = this.explode;
    this.explode = 0; this.update();
    const r = this.recs.get(uid);
    r.matrix = this.worldMatrix(uid).toArray();
    r.parent = null;
    r.mate = null;
    this.explode = saved;
  }

  /** Pose of the part's object in world space (= assembly space). */
  worldMatrix(uid) {
    this.root.updateMatrixWorld(true);
    return this.ents.get(uid).obj.matrixWorld.clone();
  }

  /**
   * Attach `child` to `target` so pick A (on the child) sits flush on pick B (on the target).
   * Picks are {point, normal} in world space. The child's axes are snapped to the target's
   * in 90 degree steps around the shared normal.
   */
  mate(childUid, A, targetUid, B, { twistDeg = 0 } = {}) {
    if (childUid === targetUid) throw new Error('pick a face on a different part');
    if (this.isDescendant(targetUid, childUid)) throw new Error('that part is already attached to this one');
    this.pushUndo();
    const saved = this.explode;
    this.explode = 0; this.update();
    this.root.updateMatrixWorld(true);

    const W = this.ents.get(childUid).obj.matrixWorld.clone();
    const PW = this.ents.get(targetUid).obj.matrixWorld.clone();
    const nA = A.normal.clone().normalize();
    const nB = B.normal.clone().normalize();
    const q1 = new THREE.Quaternion().setFromUnitVectors(nA, nB.clone().negate());

    const proj = a => a.clone().addScaledVector(nB, -a.dot(nB));
    const mostInPlane = axes => axes.map(proj).sort((a, b) => b.lengthSq() - a.lengthSq())[0].normalize();
    const u = mostInPlane([0, 1, 2].map(i => new THREE.Vector3().setFromMatrixColumn(PW, i).normalize()));
    const cu = mostInPlane([0, 1, 2].map(i => new THREE.Vector3().setFromMatrixColumn(W, i).normalize().applyQuaternion(q1)));
    const ang = Math.atan2(new THREE.Vector3().crossVectors(cu, u).dot(nB), cu.dot(u));
    const residual = ang - Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    const q2 = new THREE.Quaternion().setFromAxisAngle(nB, residual + twistDeg * DEG);
    const q = q2.multiply(q1);
    const newW = T(B.point).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(T(A.point.clone().negate())).multiply(W);
    const v = new THREE.Vector3().crossVectors(nB, u).normalize();

    const inv = PW.clone().invert();
    const rec = this.recs.get(childUid);
    rec.parent = targetUid;
    rec.matrix = null;
    rec.mate = {
      o: B.point.clone().applyMatrix4(inv).toArray(),
      n: nB.clone().transformDirection(inv).toArray(),
      u: u.clone().transformDirection(inv).toArray(),
      v: v.clone().transformDirection(inv).toArray(),
      base0: inv.multiply(newW).toArray(),
      slide: { u: 0, v: 0, twist: 0 },
      joint: { type: 'fixed', edge: 'v+', angle: 0, min: 0, max: 110 },
    };
    this.explode = saved;
    this.relink();
    this.onChange('mate');
  }

  /**
   * Weld: attach `child` to `target` exactly where it is now (no face contact). Used for
   * parts imported at their file coordinates and for Alt+click in attach mode.
   */
  weld(childUid, targetUid, { undo = true } = {}) {
    if (childUid === targetUid) throw new Error('pick a different part');
    if (this.isDescendant(targetUid, childUid)) throw new Error('that part is already attached to this one');
    if (undo) this.pushUndo();
    const saved = this.explode;
    this.explode = 0; this.update();
    const W = this.ents.get(childUid).obj.matrixWorld.clone();
    const inv = this.ents.get(targetUid).obj.matrixWorld.clone().invert();
    const base0 = inv.clone().multiply(W);
    const c = new THREE.Vector3();
    this.ents.get(childUid).info.bbox.getCenter(c).applyMatrix4(base0);
    const rec = this.recs.get(childUid);
    rec.parent = targetUid;
    rec.matrix = null;
    rec.mate = {
      o: c.toArray(), n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], base0: base0.toArray(), welded: true,
      slide: { u: 0, v: 0, twist: 0 },
      joint: { type: 'fixed', edge: 'v+', angle: 0, min: 0, max: 110 },
    };
    this.explode = saved;
    this.relink();
    this.onChange('mate');
  }

  /** Attach by named connectors from part.json. */
  mateConnectors(childUid, cName, targetUid, tName, opts) {
    const pick = (uid, name) => {
      const e = this.ents.get(uid);
      const c = (e.meta.connectors || []).find(x => x.name === name);
      if (!c) throw new Error(`${e.meta.name} has no connector "${name}"`);
      this.root.updateMatrixWorld(true);
      const mw = e.mesh.matrixWorld;
      return { point: V(c.point).applyMatrix4(mw), normal: V(c.normal).transformDirection(mw) };
    };
    this.update();
    return this.mate(childUid, pick(childUid, cName), targetUid, pick(targetUid, tName), opts);
  }

  /** Change joint/slide values without an undo step (call commit() after a drag). */
  setJoint(uid, { joint, slide } = {}) {
    const m = this.recs.get(uid)?.mate;
    if (!m) return;
    if (joint) Object.assign(m.joint, joint);
    if (slide) Object.assign(m.slide, slide);
    const j = m.joint;
    if (j.type !== 'fixed') j.angle = Math.min(j.max, Math.max(j.min, j.angle));
    this.update();
    this.onChange('joint');
  }

  setRootMatrix(uid, matrix) {
    const r = this.recs.get(uid);
    if (r && r.parent == null) r.matrix = matrix.toArray();
  }

  setExplode(x) { this.explode = x; this.update(); this.onChange('explode'); }

  // ---------- transforms ----------
  relink() {
    for (const r of this.recs.values()) {
      const e = this.ents.get(r.uid);
      const parent = r.parent != null ? this.ents.get(r.parent).obj : this.root;
      if (e.obj.parent !== parent) parent.add(e.obj);
    }
    this.update();
  }

  update() {
    for (const r of this.recs.values()) {
      const o = this.ents.get(r.uid).obj;
      if (r.parent == null) {
        o.matrixAutoUpdate = true;
        M(r.matrix).decompose(o.position, o.quaternion, o.scale);
      } else {
        o.matrixAutoUpdate = false;
        o.matrix.copy(this.localMatrix(r));
        o.matrixWorldNeedsUpdate = true;
      }
    }
    this.root.updateMatrixWorld(true);
  }

  /** Child pose in its parent's space: explode * joint * slide * base0. */
  localMatrix(r) {
    const m = r.mate;
    const o = V(m.o), n = V(m.n), u = V(m.u), v = V(m.v);
    const s = m.slide;
    const slideAt = o.clone().addScaledVector(u, s.u || 0).addScaledVector(v, s.v || 0);
    const S = T(slideAt).multiply(new THREE.Matrix4().makeRotationAxis(n, (s.twist || 0) * DEG)).multiply(T(o.clone().negate()));
    let L = S.multiply(M(m.base0));
    const j = m.joint;
    if (j.type === 'hinge' || j.type === 'spin') {
      const { pivot, axis } = this.jointAxis(r, L);
      const H = T(pivot).multiply(new THREE.Matrix4().makeRotationAxis(axis, (j.angle || 0) * DEG)).multiply(T(pivot.clone().negate()));
      L = H.multiply(L);
    }
    if (this.explode > 0) {
      const info = this.ents.get(r.uid).info;
      const dist = this.explode * (info.geometry.boundingSphere.radius * 1.4 + 25);
      L = T(n.clone().multiplyScalar(dist)).multiply(L);
    }
    return L;
  }

  /** Hinge pivot/axis in parent space, from the child's footprint on the mate plane. */
  jointAxis(r, B) {
    const m = r.mate;
    const o = V(m.o), n = V(m.n), u = V(m.u), v = V(m.v);
    const bb = this.ents.get(r.uid).info.bbox;
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(B).sub(o);
      const pu = p.dot(u), pv = p.dot(v);
      umin = Math.min(umin, pu); umax = Math.max(umax, pu); vmin = Math.min(vmin, pv); vmax = Math.max(vmax, pv);
    }
    const um = (umin + umax) / 2, vm = (vmin + vmax) / 2;
    if (m.joint.type === 'spin') return { pivot: o.clone().addScaledVector(u, um).addScaledVector(v, vm), axis: n };
    const e = m.joint.edge || 'v+';
    const pivot = o.clone();
    let axis;
    if (e[0] === 'u') { pivot.addScaledVector(u, e[1] === '+' ? umax : umin).addScaledVector(v, vm); axis = v.clone(); }
    else { pivot.addScaledVector(v, e[1] === '+' ? vmax : vmin).addScaledVector(u, um); axis = u.clone(); }
    // Positive angles lift the part away from the parent.
    const c = new THREE.Vector3();
    bb.getCenter(c).applyMatrix4(B);
    const moved = c.clone().sub(pivot).applyAxisAngle(axis, 10 * DEG).add(pivot);
    if (moved.sub(c).dot(n) < 0) axis.negate();
    return { pivot, axis };
  }
}
