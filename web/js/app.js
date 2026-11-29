// CYBERDECK//SIM main: scene, input, library sidebar, inspector, files, terminal.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { TransformControls } from 'three/addons/TransformControls.js';
import { Library, planeCenter } from './library.js';
import { Assembly } from './assembly.js';
import { Look } from './look.js';
import { THEMES, applyTheme } from './themes.js';
import { findOverlaps } from './overlap.js';
import { deckStats, fmtHours } from './stats.js';
import { Terminal, drawScreen } from './terminal.js';
import { buildDemo } from './demo.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const AUTOSAVE = 'cyberdeck.autosave.v1';
const PREFS = 'cyberdeck.prefs.v1';

// ---------------------------------------------------------------- state
const prefs = Object.assign({ theme: 'amber', lineArt: false }, JSON.parse(localStorage.getItem(PREFS) || '{}'));
const app = {
  deckName: 'untitled', mode: 'select', selected: null, attach: null, overlaps: [], stats: null,
  status: 'ready', animating: new Map(), dirty: false,
};
window.cyberdeck = app; // handy from the devtools console

// ---------------------------------------------------------------- scene
const view = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const camera = new THREE.PerspectiveCamera(38, 1, 1, 20000);
camera.up.set(0, 0, 1);
camera.position.set(420, -620, 480);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.12;
orbit.screenSpacePanning = true;
const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1.6);
hemi.position.set(0, 0, 1);
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(300, -400, 700);
const fillLight = new THREE.DirectionalLight(0xffffff, 0.5);
fillLight.position.set(-400, 300, 200);
scene.add(hemi, sun, fillLight);
let grid = null;
const tcontrols = new TransformControls(camera, renderer.domElement);
tcontrols.setRotationSnap(THREE.MathUtils.degToRad(15));
tcontrols.setSize(0.8);
scene.add(tcontrols.getHelper());

const marker = new THREE.Mesh(new THREE.RingGeometry(4, 7, 24), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthTest: false, transparent: true }));
marker.renderOrder = 20; marker.visible = false;
const marker2 = marker.clone(); marker2.material = marker.material.clone();
scene.add(marker, marker2);

const lib = new Library();
const look = new Look();
const asm = new Assembly(lib, look, scene);
const term = new Terminal($('#term'));
let theme = THEMES[prefs.theme] || THEMES.amber;

function setTheme(name) {
  prefs.theme = name; savePrefs();
  theme = applyTheme(name);
  $('#theme').value = name;
  scene.background = new THREE.Color(theme.bg);
  if (grid) { grid.removeFromParent(); grid.geometry.dispose(); }
  grid = new THREE.GridHelper(2000, 100, new THREE.Color(theme.dim), new THREE.Color(theme.grid));
  grid.rotation.x = Math.PI / 2;
  grid.material.transparent = true; grid.material.opacity = 0.55;
  scene.add(grid);
  hemi.color.set('#ffffff').lerp(new THREE.Color(theme.fg), 0.25);
  hemi.groundColor.set(theme.bg);
  marker.material.color.set(theme.accent); marker2.material.color.set(theme.fg);
  look.setTheme(theme);
}

function setLineArt(on) {
  prefs.lineArt = on; savePrefs();
  look.setLineArt(on);
  $('[data-act=lineart]').classList.toggle('on', on);
}

function savePrefs() { localStorage.setItem(PREFS, JSON.stringify(prefs)); }

function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
  term.measure();
}
new ResizeObserver(resize).observe(view);

// ---------------------------------------------------------------- helpers
function toast(msg, err = false, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = ''), ms);
}
function setStatus(s) { app.status = s; $('#status').textContent = s; }
function hint(s) { const h = $('#hint'); h.textContent = s || ''; h.classList.toggle('show', !!s); }
async function api(url, opts = {}) {
  const r = await fetch(url, opts);
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).error || m; } catch { /* not json */ } throw new Error(m); }
  return r;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fixed = (x, n = 1) => (x == null || !isFinite(x) ? '—' : (+x).toFixed(n));
const escapeHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- library sidebar
const CAT_ORDER = ['structure', 'compute', 'display', 'input', 'power', 'radio', 'misc'];
function renderLibrary() {
  const q = $('#search').value.trim().toLowerCase();
  const list = [...lib.parts.values()].filter(p => !q || (p.name + ' ' + p.id + ' ' + p.category).toLowerCase().includes(q));
  const bySource = {};
  for (const p of list) (bySource[p.source] ||= []).push(p);
  const srcOrder = Object.keys(bySource).sort((a, b) => (a === 'builtin' ? -1 : b === 'builtin' ? 1 : a.localeCompare(b)));
  let html = '';
  for (const src of srcOrder) {
    const parts = bySource[src].sort((a, b) => CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
    html += `<div class="cat">${escapeHtml(src)} <span class="dim">(${parts.length})</span>${src !== 'builtin' ? ` <a href="#" data-addall="${escapeHtml(src)}" title="Add every part at its file coordinates">⊕ all</a>` : ''}</div>`;
    for (const p of parts) {
      const pw = p.battery ? `${p.battery.wh}Wh` : p.power?.typ_w ? `${p.power.typ_w}W` : '';
      html += `<div class="part" draggable="true" data-id="${escapeHtml(p.id)}" title="${escapeHtml(p.description || p.name)}\n${escapeHtml(p.id)} · ${p.stats.size.map(v => Math.round(v)).join('×')} mm\nDrag into the view, or double-click to add at its file coordinates">
        <span class="sw" style="background:${escapeHtml(p.color || '#888')}"></span><span class="nm">${escapeHtml(p.name)}</span><span class="pw">${pw}</span></div>`;
    }
  }
  $('#partlist').innerHTML = html || '<div class="dim" style="padding:10px">no parts match</div>';
}
$('#search').addEventListener('input', renderLibrary);
$('#partlist').addEventListener('dragstart', e => {
  const el = e.target.closest('.part');
  if (el) { e.dataTransfer.setData('text/x-part', el.dataset.id); e.dataTransfer.effectAllowed = 'copy'; }
});
$('#partlist').addEventListener('dblclick', async e => {
  const el = e.target.closest('.part');
  if (el) { const uid = await asm.add(el.dataset.id); select(uid); }
});
$('#partlist').addEventListener('click', async e => {
  const a = e.target.closest('[data-addall]');
  if (!a) return;
  e.preventDefault();
  const src = a.dataset.addall;
  const ids = [...lib.parts.values()].filter(p => p.source === src).map(p => p.id);
  asm.pushUndo();
  const uids = [];
  for (const id of ids) uids.push(await asm.add(id, new THREE.Matrix4(), { undo: false }));
  // Weld them to the biggest part so the set moves as one; Detach frees any of them.
  const vol = u => { const s = asm.entry(u).info.bbox.getSize(new THREE.Vector3()); return s.x * s.y * s.z; };
  const base = uids.reduce((a, b) => (vol(b) > vol(a) ? b : a), uids[0]);
  for (const u of uids) if (u !== base) asm.weld(u, base, { undo: false });
  toast(`added ${ids.length} ${src} parts at file coordinates, welded to ${asm.rec(base).name}`);
  select(base);
  fitAll();
});

// ---------------------------------------------------------------- picking
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function castAt(clientX, clientY, withConnectors = false) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const targets = [];
  for (const rec of asm.list()) {
    const e = asm.entry(rec.uid);
    targets.push(e.mesh);
    if (withConnectors) targets.push(...e.connectors.children);
  }
  const hits = ray.intersectObjects(targets, false);
  if (withConnectors) {
    const c = hits.find(h => h.object.userData.connector);
    if (c) return c;
  }
  return hits[0] || null;
}

/** World-space {uid, point, normal} from a ray hit; snaps to the face centre unless exact. */
function pickFromHit(hit, exact) {
  const uid = asm.uidOfObject(hit.object);
  const e = asm.entry(uid);
  const mw = e.mesh.matrixWorld;
  if (hit.object.userData.connector) {
    const c = hit.object.userData.connector;
    return { uid, point: new THREE.Vector3().fromArray(c.point).applyMatrix4(mw), normal: new THREE.Vector3().fromArray(c.normal).transformDirection(mw), label: `connector "${c.name}"` };
  }
  const nLocal = hit.face.normal.clone();
  const pLocal = e.mesh.worldToLocal(hit.point.clone());
  const p = exact ? pLocal : planeCenter(e.info, nLocal, pLocal);
  const normal = nLocal.clone().transformDirection(mw);
  if (normal.dot(ray.ray.direction) > 0) normal.negate(); // inside-out meshes: face toward the viewer
  return { uid, point: p.applyMatrix4(mw), normal, label: exact ? 'exact point' : 'face centre' };
}

function placeMarker(m, pick) {
  m.visible = !!pick;
  if (!pick) return;
  m.position.copy(pick.point);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pick.normal);
  const d = camera.position.distanceTo(pick.point);
  m.scale.setScalar(Math.max(0.5, d / 600));
}

// click vs drag
let downAt = null;
renderer.domElement.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY, e.button]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downAt || downAt[2] !== 0) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > 4 || tcontrols.dragging) return;
  onClick(e);
});
renderer.domElement.addEventListener('pointermove', e => {
  if (app.mode !== 'attach') return;
  const hit = castAt(e.clientX, e.clientY, true);
  placeMarker(marker2, hit ? pickFromHit(hit, attachExact(e.shiftKey)) : null);
});

function onClick(e) {
  const hit = castAt(e.clientX, e.clientY, app.mode === 'attach');
  if (app.mode === 'attach') return attachClick(hit, attachExact(e.shiftKey), e.altKey);
  select(hit ? asm.uidOfObject(hit.object) : null);
}

// The moving part's face snaps to its centre; the target keeps the clicked point. Shift swaps.
function attachExact(shift) { return app.attach ? !shift : shift; }

function attachClick(hit, exact, weld = false) {
  if (!hit) return;
  const pick = pickFromHit(hit, exact);
  if (!app.attach) {
    app.attach = pick;
    look.setState(asm.entry(pick.uid), { source: true });
    placeMarker(marker, pick);
    hint(`${asm.rec(pick.uid).name}: ${pick.label} picked → click where it goes on the target   (Shift = target face centre · Alt = weld in place · Esc cancels)`);
    return;
  }
  const a = app.attach;
  try {
    if (weld) asm.weld(a.uid, pick.uid); else asm.mate(a.uid, a, pick.uid, pick);
    toast(`${weld ? 'welded' : 'attached'} ${asm.rec(a.uid).name} → ${asm.rec(pick.uid).name}`);
    endAttach();
    setMode('select');
    select(a.uid);
  } catch (err) {
    toast(err.message, true);
  }
}

function endAttach() {
  if (app.attach) { const e = asm.entry(app.attach.uid); if (e) look.setState(e, { source: false }); }
  app.attach = null;
  marker.visible = false; marker2.visible = false;
  hint(app.mode === 'attach' ? 'ATTACH: click a face on the part you want to move' : '');
}

// ---------------------------------------------------------------- modes & selection
function setMode(m) {
  const was = app.mode;
  app.mode = m;
  if (was === 'attach' && m !== 'attach') endAttach();
  $$('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  look.setConnectors(m === 'attach');
  if (m === 'attach') { if (asm.explode) { asm.setExplode(0); $('#explode').value = 0; } endAttach(); }
  attachGizmo();
}

function select(uid) {
  if (app.selected != null && asm.entry(app.selected)) look.setState(asm.entry(app.selected), { selected: false });
  app.selected = uid != null && asm.rec(uid) ? uid : null;
  if (app.selected != null) look.setState(asm.entry(app.selected), { selected: true });
  attachGizmo();
  renderInspector();
}

function attachGizmo() {
  const uid = app.selected;
  if (uid == null || (app.mode !== 'move' && app.mode !== 'rotate')) { tcontrols.detach(); return; }
  const root = asm.rootOf(uid);
  tcontrols.attach(asm.entry(root).obj);
  tcontrols.setMode(app.mode === 'move' ? 'translate' : 'rotate');
  setStatus(root !== uid ? `moving the assembly rooted at ${asm.rec(root).name}` : app.status);
}

let dragBefore = null;
tcontrols.addEventListener('dragging-changed', e => {
  orbit.enabled = !e.value;
  const obj = tcontrols.object;
  if (!obj) return;
  if (e.value) { dragBefore = asm.snapshot(); return; }
  obj.updateMatrix();
  asm.setRootMatrix(obj.userData.uid, obj.matrix);
  asm.commit(dragBefore);
  dragBefore = null;
});
tcontrols.addEventListener('objectChange', () => {
  const obj = tcontrols.object;
  if (obj) { obj.updateMatrix(); asm.setRootMatrix(obj.userData.uid, obj.matrix); }
  scheduleRefresh();
});
function applySnap() {
  const v = +$('#snap').value;
  tcontrols.setTranslationSnap(v > 0 ? v : null);
}
$('#snap').addEventListener('change', applySnap);

// ---------------------------------------------------------------- inspector
function renderInspector() {
  const el = $('#inspector');
  const uid = app.selected;
  if (uid == null) {
    el.innerHTML = `<div class="empty">Select a part, or drag one in from the library.<br><br>${asm.list().length} parts placed</div>`;
    return;
  }
  const r = asm.rec(uid), e = asm.entry(uid), m = e.meta;
  const st = app.stats?.items.find(i => i.uid === uid);
  const p = m.power || {};
  const size = m.stats.size.map(v => Math.round(v)).join(' × ');
  let h = `<h4>${st ? `[${st.letter}] ` : ''}${escapeHtml(r.name)}</h4><div class="dim">${escapeHtml(m.id)} · ${escapeHtml(m.category)}</div>
  <div class="kv" style="margin-top:6px">
    <span>size</span><span>${size} mm</span>
    <span>triangles</span><span>${m.stats.triangles.toLocaleString()}</span>
    <span>mass</span><span>${st ? Math.round(st.mass) + ' g' + (st.est ? ' (est. from volume)' : '') : '—'}</span>
    <span>power</span><span>${fixed(p.idle_w)} / ${fixed(p.typ_w)} / ${fixed(p.peak_w)} W @ ${fixed(p.volts)} V</span>
    ${m.battery ? `<span>battery</span><span>${m.battery.wh} Wh @ ${m.battery.volts} V${m.battery.max_w ? `, max ${m.battery.max_w} W` : ''}</span>` : ''}
    ${m.regulator ? `<span>regulator</span><span>${Math.round(m.regulator.efficiency * 100)}% efficient</span>` : ''}
    ${m.notes ? `<span>notes</span><span class="dim">${escapeHtml(m.notes)}</span>` : ''}
  </div>
  <div class="btns"><button data-ia="dup">Duplicate</button><button data-ia="del">Delete</button>${r.parent != null ? '<button data-ia="detach">Detach</button>' : ''}<button data-ia="focus">Focus</button><button data-ia="pack" title="Download this part as a shareable zip">Part pack</button></div>`;

  if (r.parent != null) {
    const j = r.mate.joint, s = r.mate.slide;
    const anim = app.animating.has(uid);
    h += `<h5>JOINT → ${escapeHtml(asm.rec(r.parent).name)}</h5>
    <div class="row"><select data-j="type"><option value="fixed">fixed</option><option value="hinge">hinge</option><option value="spin">spin</option></select>
      ${j.type === 'hinge' ? `<select data-j="edge"><option value="v+">back edge</option><option value="v-">front edge</option><option value="u-">left edge</option><option value="u+">right edge</option></select>` : ''}
      ${j.type !== 'fixed' ? `<button data-ia="anim" class="${anim ? 'on' : ''}" title="Animate">${anim ? '■' : '▶'}</button>` : ''}</div>
    ${j.type !== 'fixed' ? `<div class="row">angle <input type="range" data-j="angle" min="${j.min}" max="${j.max}" step="1" value="${j.angle}"><input type="number" data-j="angle" value="${Math.round(j.angle)}"></div>
    <div class="row">limits <input type="number" data-j="min" value="${j.min}"> to <input type="number" data-j="max" value="${j.max}"> °</div>` : ''}
    <h5>POSITION ON FACE</h5>
    <div class="row">slide u <input type="number" step="1" data-s="u" value="${s.u}"> v <input type="number" step="1" data-s="v" value="${s.v}"> mm</div>
    <div class="row">twist <input type="number" step="15" data-s="twist" value="${s.twist}">° <button data-ia="tw-">−90</button><button data-ia="tw+">+90</button></div>`;
  }

  if (m.editable) {
    h += `<h5>PART DATA (saved to the library)</h5>
    <div class="row">name <input data-m="name" value="${escapeHtml(m.name)}" style="flex:1"></div>
    <div class="row">color <input type="color" data-m="color" value="${escapeHtml(m.color || '#888888')}"> mass <input type="number" step="any" data-m="mass_g" value="${m.mass_g ?? ''}" placeholder="auto"> g</div>
    <div class="row">W idle <input type="number" step="any" data-p="idle_w" value="${p.idle_w ?? 0}"> typ <input type="number" step="any" data-p="typ_w" value="${p.typ_w ?? 0}"></div>
    <div class="row">W peak <input type="number" step="any" data-p="peak_w" value="${p.peak_w ?? 0}"> V <input type="number" step="any" data-p="volts" value="${p.volts ?? 5}"></div>
    <div class="row">batt Wh <input type="number" step="any" data-b="wh" value="${m.battery?.wh ?? ''}"> V <input type="number" step="any" data-b="volts" value="${m.battery?.volts ?? ''}"></div>
    <div class="row">regulator eff % <input type="number" step="any" data-r="efficiency" value="${m.regulator ? Math.round(m.regulator.efficiency * 100) : ''}"></div>
    <div class="btns"><button data-ia="savemeta" class="primary">Save part data</button></div>`;
  } else {
    h += `<div class="btns"><button data-ia="copy" title="Copy into your library so you can edit its data">Make editable copy</button></div>`;
  }
  el.innerHTML = h;
  if (r.parent != null) {
    const tsel = el.querySelector('select[data-j=type]'); tsel.value = r.mate.joint.type;
    const esel = el.querySelector('select[data-j=edge]'); if (esel) esel.value = r.mate.joint.edge;
  }
}

let editBefore = null;
$('#inspector').addEventListener('focusin', () => { editBefore = asm.snapshot(); });
$('#inspector').addEventListener('pointerdown', () => { editBefore = asm.snapshot(); });
$('#inspector').addEventListener('input', e => {
  const uid = app.selected, t = e.target;
  if (uid == null) return;
  if (t.dataset.j && t.dataset.j !== 'type' && t.dataset.j !== 'edge') {
    const v = +t.value;
    if (!isFinite(v)) return;
    const patch = { [t.dataset.j]: v };
    const j = asm.rec(uid).mate.joint;
    if (t.dataset.j === 'min' || t.dataset.j === 'max') { const lo = t.dataset.j === 'min' ? v : j.min, hi = t.dataset.j === 'max' ? v : j.max; if (lo >= hi) return; }
    asm.setJoint(uid, { joint: patch });
    if (t.dataset.j === 'angle') $$('#inspector [data-j=angle]').forEach(x => { if (x !== t) x.value = Math.round(v); });
  } else if (t.dataset.s) {
    const v = +t.value;
    if (isFinite(v)) asm.setJoint(uid, { slide: { [t.dataset.s]: v } });
  }
});
$('#inspector').addEventListener('change', e => {
  const uid = app.selected, t = e.target;
  if (uid == null) return;
  if (t.dataset.j === 'type' || t.dataset.j === 'edge') {
    const patch = { [t.dataset.j]: t.value };
    if (t.dataset.j === 'type') {
      app.animating.delete(uid);
      Object.assign(patch, t.value === 'spin' ? { min: -180, max: 180, angle: 0 } : t.value === 'hinge' ? { min: 0, max: 110, angle: 45 } : { angle: 0 });
    }
    asm.setJoint(uid, { joint: patch });
    asm.commit(editBefore);
    renderInspector();
  } else if (t.dataset.j || t.dataset.s) {
    asm.commit(editBefore);
    if (t.dataset.j === 'min' || t.dataset.j === 'max') renderInspector();
  }
});
$('#inspector').addEventListener('click', async e => {
  const b = e.target.closest('[data-ia]');
  const uid = app.selected;
  if (!b || uid == null) return;
  const r = asm.rec(uid);
  switch (b.dataset.ia) {
    case 'dup': select(await asm.duplicate(uid)); break;
    case 'del': deleteSelected(); break;
    case 'detach': asm.detach(uid); renderInspector(); break;
    case 'focus': fitTo(new THREE.Box3().setFromObject(asm.entry(uid).obj)); break;
    case 'pack': download(await (await api(`/api/parts/${r.part}/pack`)).blob(), r.part.split('/')[1] + '.zip'); break;
    case 'anim': if (app.animating.has(uid)) app.animating.delete(uid); else app.animating.set(uid, 1); renderInspector(); break;
    case 'tw-': case 'tw+': {
      const before = asm.snapshot();
      const tw = (r.mate.slide.twist || 0) + (b.dataset.ia === 'tw+' ? 90 : -90);
      asm.setJoint(uid, { slide: { twist: ((tw + 540) % 360) - 180 } });
      asm.commit(before); renderInspector(); break;
    }
    case 'copy': {
      const part = await (await api(`/api/parts/${r.part}/duplicate`, { method: 'POST', body: '{}' })).json();
      await lib.refresh(); renderLibrary();
      const before = asm.snapshot();
      const data = asm.serialize();
      data.instances.find(i => i.uid === uid).part = part.id;
      await asm.load(data, { keepUndo: true });
      asm.pushUndo(before);
      select(uid);
      toast(`copied to ${part.id}; edit its data below`);
      break;
    }
    case 'savemeta': await saveMeta(uid); break;
  }
});

async function saveMeta(uid) {
  const r = asm.rec(uid);
  const el = $('#inspector');
  const val = sel => el.querySelector(sel)?.value ?? '';
  const num = s => (s === '' ? null : +s);
  const patch = {
    name: val('[data-m=name]') || r.name, color: val('[data-m=color]'), mass_g: num(val('[data-m=mass_g]')),
    power: { idle_w: num(val('[data-p=idle_w]')) || 0, typ_w: num(val('[data-p=typ_w]')) || 0, peak_w: num(val('[data-p=peak_w]')) || 0, volts: num(val('[data-p=volts]')) || 5 },
  };
  const wh = num(val('[data-b=wh]')), bv = num(val('[data-b=volts]')), eff = num(val('[data-r=efficiency]'));
  patch.battery = wh ? { ...(asm.entry(uid).meta.battery || {}), wh, volts: bv || 7.4 } : null;
  patch.regulator = eff ? { ...(asm.entry(uid).meta.regulator || {}), efficiency: Math.min(1, eff / 100) } : null;
  try {
    await api(`/api/parts/${r.part}/meta`, { method: 'POST', body: JSON.stringify(patch) });
    await reloadPart(r.part);
    toast('part data saved');
  } catch (err) { toast(err.message, true); }
}

function reloadPart(partId) { return reloadParts([partId]); }

/** Re-read library metadata (and geometry) for these parts and rebuild placed copies. */
async function reloadParts(ids) {
  const set = new Set(ids);
  for (const id of set) lib.forget(id);
  await lib.refresh();
  renderLibrary();
  if (![...asm.ents.values()].some(e => set.has(e.part))) return;
  const data = asm.serialize();
  const keepUndo = { undo: [...asm.undoStack], redo: [...asm.redoStack] };
  for (const [uid, e] of asm.ents) if (set.has(e.part)) e.part = '__stale__';
  await asm.load(data, { keepUndo: true });
  asm.undoStack = keepUndo.undo; asm.redoStack = keepUndo.redo;
  select(app.selected);
}

function deleteSelected() {
  if (app.selected == null) return;
  app.animating.delete(app.selected);
  asm.remove(app.selected);
  select(null);
}

// ---------------------------------------------------------------- camera framing
function fitTo(box) {
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const r = box.getBoundingSphere(new THREE.Sphere()).radius || 100;
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05;
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c);
  camera.position.copy(c).addScaledVector(dir, dist);
  camera.near = Math.max(0.5, dist / 200); camera.far = dist * 40; camera.updateProjectionMatrix();
}
function fitAll() {
  const b = new THREE.Box3();
  for (const r of asm.list()) b.union(new THREE.Box3().setFromObject(asm.entry(r.uid).mesh));
  if (b.isEmpty()) b.set(new THREE.Vector3(-150, -150, 0), new THREE.Vector3(150, 150, 100));
  fitTo(b);
}

// ---------------------------------------------------------------- drop parts / files into the view
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop-over'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop-over'); });
document.addEventListener('drop', async e => {
  e.preventDefault();
  document.body.classList.remove('drop-over');
  const pid = e.dataTransfer.getData('text/x-part');
  if (pid) return dropPart(pid, e.clientX, e.clientY);
  const files = [...e.dataTransfer.files];
  const stls = files.filter(f => /\.stl$/i.test(f.name));
  const sc = files.find(f => /\.sc$/i.test(f.name));
  const deck = files.find(f => /\.deck$/i.test(f.name));
  const zip = files.find(f => /\.zip$/i.test(f.name));
  if (sc) openSC(sc);
  else if (stls.length) openImport(stls);
  else if (deck) openDeckFile(deck);
  else if (zip) importPack(zip);
  else if (files.length) toast('drop .stl files, a SolidCraft .sc, a .deck, or a part-pack .zip', true);
});

async function dropPart(pid, x, y) {
  const meta = lib.meta(pid);
  const info = await lib.geometry(pid);
  let point;
  const hit = castAt(x, y);
  if (hit) point = hit.point;
  else {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3()) || new THREE.Vector3();
  }
  const c = info.bbox.getCenter(new THREE.Vector3());
  const m = new THREE.Matrix4().makeTranslation(point.x - c.x, point.y - c.y, point.z - info.bbox.min.z);
  const uid = await asm.add(pid, m);
  select(uid);
  setStatus(`added ${meta.name} — press A to attach it`);
}

// ---------------------------------------------------------------- import
let importFiles = [];
function openImport(files) {
  importFiles = files;
  const f = $('#dlg-import form');
  f.reset();
  f.name.value = files.length === 1 ? files[0].name.replace(/\.stl$/i, '') : '(file names)';
  f.name.disabled = files.length > 1;
  $('#imp-files').textContent = files.map(x => `${x.name} (${(x.size / 1024).toFixed(0)} KB)`).join(', ');
  $('#dlg-import').showModal();
}
$('#dlg-import').addEventListener('close', async () => {
  if ($('#dlg-import').returnValue !== 'ok') return;
  const f = $('#dlg-import form');
  const n = s => (s === '' ? null : +s);
  const meta = {
    category: f.category.value, color: f.color.value, mass_g: n(f.mass_g.value),
    power: { idle_w: n(f.idle_w.value) || 0, typ_w: n(f.typ_w.value) || 0, peak_w: n(f.peak_w.value) || 0, volts: 5 },
  };
  if (n(f.wh.value)) meta.battery = { wh: n(f.wh.value), volts: n(f.bv.value) || 7.4 };
  if (n(f.eff.value)) meta.regulator = { efficiency: Math.min(1, n(f.eff.value) / 100) };
  let added = [];
  for (const file of importFiles) {
    const name = importFiles.length === 1 ? f.name.value : file.name.replace(/\.stl$/i, '');
    setStatus(`importing ${file.name}…`);
    try {
      const qs = new URLSearchParams({ name, units: f.units.value, recenter: f.keep.checked ? '0' : '1', meta: JSON.stringify(meta) });
      const part = await (await api(`/api/parts/import?${qs}`, { method: 'POST', body: await file.arrayBuffer() })).json();
      added.push(part.id);
    } catch (err) { toast(`${file.name}: ${err.message}`, true, 6000); }
  }
  await lib.refresh(); renderLibrary();
  if (added.length) {
    asm.pushUndo();
    let x = 0;
    for (const id of added) {
      const info = await lib.geometry(id);
      const m = f.keep.checked ? new THREE.Matrix4() : new THREE.Matrix4().makeTranslation(x, 0, 0);
      x += info.bbox.max.x - info.bbox.min.x + 15;
      await asm.add(id, m, { undo: false });
    }
    toast(`imported ${added.length} part${added.length > 1 ? 's' : ''} into your library`);
    fitAll();
  }
  setStatus('ready');
});
async function importPack(file) {
  try {
    const res = await (await api('/api/parts/import-pack', { method: 'POST', body: await file.arrayBuffer() })).json();
    await lib.refresh(); renderLibrary();
    toast(`installed ${res.installed.length} part(s): ${res.installed.join(', ')}`);
  } catch (err) { toast(err.message, true); }
}
$('#file-stl').addEventListener('change', e => {
  const files = [...e.target.files];
  e.target.value = '';
  const sc = files.find(f => /\.sc$/i.test(f.name));
  const stls = files.filter(f => /\.stl$/i.test(f.name));
  if (sc) openSC(sc);
  if (stls.length && !sc) openImport(stls);
  else if (stls.length) toast('import the .sc first, then the STL files', true);
});

// ---------------------------------------------------------------- SolidCraft .sc import
let scJob = null;
async function openSC(file) {
  setStatus(`asking SolidCraft about ${file.name}…`);
  hint(`reading ${file.name} with SolidCraft…`);
  try {
    const qs = new URLSearchParams({ filename: file.name });
    scJob = await (await api(`/api/sc/inspect?${qs}`, { method: 'POST', body: await file.arrayBuffer() })).json();
  } catch (err) { toast(err.message, true, 9000); setStatus('ready'); hint(''); return; }
  hint('');
  setStatus('ready');
  const f = $('#dlg-sc form');
  f.reset();
  f.source.value = scJob.design.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'solidcraft';
  $('#sc-info').textContent = `${scJob.file}: ${scJob.bodies.length} bodies. Bodies hidden in SolidCraft start unticked; "open" means not a closed solid (it still imports).`;
  $('#sc-bodies').innerHTML = scJob.bodies.map((b, i) => `<label><input type="checkbox" data-i="${i}" ${!b.hidden ? 'checked' : ''}>
    <span>${escapeHtml(b.name)}</span><span class="dim">${b.size.map(v => Math.round(v)).join('×')} mm${b.hidden ? ' · hidden' : ''}${b.closed ? '' : ' · open'}</span></label>`).join('');
  suggestStrip();
  $('#dlg-sc').showModal();
}
$('#sc-bodies').addEventListener('change', () => suggestStrip());
function scChecked() { return [...$$('#sc-bodies input:checked')].map(i => scJob.bodies[+i.dataset.i].name); }
function suggestStrip() {
  const names = scChecked();
  if (names.length < 2) return;
  let p = names.reduce((a, n) => { let k = 0; while (k < a.length && a[k] === n[k]) k++; return a.slice(0, k); });
  p = p.slice(0, p.lastIndexOf(' ') + 1);
  if (p.length >= 4) $('#dlg-sc form').strip.value = p;
}
$('#dlg-sc').addEventListener('click', e => {
  const a = e.target.closest('[data-sc]');
  if (!a) return;
  e.preventDefault();
  $$('#sc-bodies input').forEach(i => {
    const b = scJob.bodies[+i.dataset.i];
    i.checked = { all: true, none: false, visible: !b.hidden, closed: b.closed }[a.dataset.sc];
  });
  suggestStrip();
});
$('#dlg-sc').addEventListener('close', async () => {
  if ($('#dlg-sc').returnValue !== 'ok' || !scJob) return;
  const f = $('#dlg-sc form');
  const bodies = scChecked();
  if (!bodies.length) return toast('no bodies ticked', true);
  setStatus(`SolidCraft is exporting ${bodies.length} bodies…`);
  hint(`exporting ${bodies.length} bodies from ${scJob.file}…`);
  try {
    const req = { token: scJob.token, bodies, source: f.source.value, strip: f.strip.value, quality: f.quality.value, replace: f.replace.checked, design: scJob.design };
    const res = await (await api('/api/sc/import', { method: 'POST', body: JSON.stringify(req) })).json();
    await reloadParts(res.parts);
    if (f.place.checked && res.parts.length) {
      asm.pushUndo();
      const uids = [];
      for (const id of res.parts) uids.push(await asm.add(id, new THREE.Matrix4(), { undo: false }));
      const vol = u => { const s = asm.entry(u).info.bbox.getSize(new THREE.Vector3()); return s.x * s.y * s.z; };
      const base = uids.reduce((a, b) => (vol(b) > vol(a) ? b : a), uids[0]);
      for (const u of uids) if (u !== base) asm.weld(u, base, { undo: false });
      select(base);
      fitAll();
    }
    const notes = [];
    if (res.skipped.length) notes.push(`${res.skipped.length} body(ies) came back empty: ${res.skipped.join(', ')}`);
    if (res.warnings.length) notes.push(`SolidCraft warned: ${res.warnings.join(' · ')}`);
    toast(`imported ${res.parts.length} part${res.parts.length === 1 ? '' : 's'} into ${f.source.value}/` + (notes.length ? ` — ${notes.join(' — ')}` : ''), notes.length > 0, notes.length ? 15000 : 5000);
    if (res.warnings.length) console.warn('SolidCraft:', res.warnings);
  } catch (err) { toast(err.message, true, 9000); }
  scJob = null;
  hint('');
  setStatus('ready');
});
$('#file-pack').addEventListener('change', e => { if (e.target.files[0]) importPack(e.target.files[0]); e.target.value = ''; });
$('#file-deck').addEventListener('change', e => { if (e.target.files[0]) openDeckFile(e.target.files[0]); e.target.value = ''; });

// ---------------------------------------------------------------- decks
function deckJSON() {
  return {
    name: app.deckName, ...asm.serialize(), explode: asm.explode,
    view: { theme: prefs.theme, lineArt: prefs.lineArt, camera: camera.position.toArray(), target: orbit.target.toArray() },
  };
}
async function loadDeck(deck, name) {
  app.animating.clear();
  select(null);
  const { missing } = await asm.load(deck);
  const allMissing = [...new Set([...(missing || []), ...(deck.missing_parts || [])])];
  app.deckName = name || deck.name || 'untitled';
  asm.setExplode(0); $('#explode').value = 0;
  if (deck.view?.camera) { camera.position.fromArray(deck.view.camera); orbit.target.fromArray(deck.view.target); } else fitAll();
  if (allMissing.length) toast(`missing parts: ${allMissing.join(', ')}`, true, 8000);
  refreshNow();
}
async function openDeckFile(file) {
  try {
    const deck = await (await api('/api/decks/open', { method: 'POST', body: await file.arrayBuffer() })).json();
    await lib.refresh(); renderLibrary();
    await loadDeck(deck, file.name.replace(/\.deck$/i, ''));
    toast(`opened ${file.name}`);
  } catch (err) { toast(err.message, true); }
}
async function showOpen() {
  const decks = await (await api('/api/decks')).json();
  $('#decklist').innerHTML = decks.length
    ? decks.map(d => `<div class="deck" data-name="${escapeHtml(d.name)}"><span>${escapeHtml(d.name)}</span><span class="dim">${d.modified} · ${(d.bytes / 1024).toFixed(0)} KB</span></div>`).join('')
    : '<div class="dim">No saved decks yet.</div>';
  $('#dlg-open').showModal();
}
$('#decklist').addEventListener('click', async e => {
  const d = e.target.closest('.deck');
  if (!d) return;
  $('#dlg-open').close();
  try {
    const deck = await (await api(`/api/decks/${encodeURIComponent(d.dataset.name)}.deck?open=1`)).json();
    await lib.refresh(); renderLibrary();
    await loadDeck(deck, d.dataset.name);
  } catch (err) { toast(err.message, true); }
});
$('#open-file').addEventListener('click', () => { $('#dlg-open').close(); $('#file-deck').click(); });

function showSave() {
  const f = $('#dlg-save form');
  f.name.value = app.deckName === 'untitled' ? '' : app.deckName;
  $('#dlg-save').showModal();
}
$('#dlg-save').addEventListener('close', async () => {
  if ($('#dlg-save').returnValue !== 'ok') return;
  const name = $('#dlg-save form').name.value.trim();
  await saveDeck(name);
});
async function saveDeck(name) {
  try {
    app.deckName = name;
    const res = await (await api('/api/decks/save', { method: 'POST', body: JSON.stringify({ name, deck: deckJSON() }) })).json();
    toast(`saved decks/${res.name}.deck (${(res.bytes / 1024).toFixed(0)} KB)`);
    return res;
  } catch (err) { toast(err.message, true); return null; }
}

// ---------------------------------------------------------------- exports
async function exportMesh(fmt) {
  if (!asm.list().length) return toast('nothing to export', true);
  asm.root.updateMatrixWorld(true);
  const instances = asm.list().map(r => ({ part: r.part, name: r.name, matrix: asm.entry(r.uid).mesh.matrixWorld.toArray() }));
  setStatus(`exporting ${fmt.toUpperCase()}…`);
  try {
    const blob = await (await api(`/api/export?format=${fmt}`, { method: 'POST', body: JSON.stringify({ name: safeFile(app.deckName), instances }) })).blob();
    download(blob, `${safeFile(app.deckName)}.${fmt}`);
    setStatus(`exported ${fmt.toUpperCase()} (${(blob.size / 1024).toFixed(0)} KB)`);
  } catch (err) { toast(err.message, true); }
}
const safeFile = s => (s || 'cyberdeck').replace(/[^A-Za-z0-9 ._()-]+/g, '-').slice(0, 80) || 'cyberdeck';

function exportPNG() {
  tcontrols.getHelper().visible = false; marker.visible = marker2.visible = false;
  renderer.render(scene, camera);
  renderer.domElement.toBlob(b => download(b, `${safeFile(app.deckName)}.png`));
  tcontrols.getHelper().visible = true;
}

function exportBOM() {
  const s = app.stats;
  if (!s?.count) return toast('nothing placed', true);
  const rows = new Map();
  for (const it of s.items) {
    const k = it.part;
    const row = rows.get(k) || { name: it.meta.name, part: k, cat: it.meta.category, qty: 0, letters: [], mass: 0, est: false, p: it.meta.power || {}, batt: it.meta.battery };
    row.qty++; row.letters.push(it.letter); row.mass += it.mass; row.est ||= it.est;
    rows.set(k, row);
  }
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['letters', 'name', 'part_id', 'category', 'qty', 'mass_g_total', 'mass_estimated', 'idle_w_each', 'typ_w_each', 'peak_w_each', 'volts', 'battery_wh_each'].join(',')];
  for (const r of rows.values()) lines.push([q(r.letters.join(' ')), q(r.name), q(r.part), q(r.cat), r.qty, r.mass.toFixed(1), r.est ? 'yes' : 'no', r.p.idle_w ?? 0, r.p.typ_w ?? 0, r.p.peak_w ?? 0, r.p.volts ?? '', r.batt?.wh ?? ''].join(','));
  lines.push('');
  lines.push(['', q('TOTAL'), '', '', s.count, s.mass.toFixed(1), s.massEstimated ? 'partly' : 'no', s.idle.toFixed(2), s.typ.toFixed(2), s.peak.toFixed(2), '', s.wh.toFixed(1)].join(','));
  lines.push(['', q(`runtime idle ${fmtHours(s.runtime.idle)} / typical ${fmtHours(s.runtime.typ)} / peak ${fmtHours(s.runtime.peak)} at ${Math.round(s.effUsed * 100)}% conversion`)].join(','));
  download(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), `${safeFile(app.deckName)}-bom.csv`);
}

// ---------------------------------------------------------------- toolbar & keys
async function act(name) {
  switch (name) {
    case 'new':
      if (asm.list().length && !confirm('Start a new empty deck? (Unsaved changes can be undone with Cmd/Ctrl+Z.)')) return;
      { const before = asm.snapshot(); await loadDeck({ instances: [] }, 'untitled'); asm.pushUndo(before); }
      break;
    case 'open': showOpen(); break;
    case 'save': showSave(); break;
    case 'undo': if (await asm.undo()) afterUndo(); break;
    case 'redo': if (await asm.redo()) afterUndo(); break;
    case 'lineart': setLineArt(!prefs.lineArt); break;
    case 'fit': fitAll(); break;
    case 'help': $('#dlg-help').showModal(); break;
    case 'import-stl': $('#file-stl').click(); break;
    case 'import-pack': $('#file-pack').click(); break;
    case 'export-png': exportPNG(); break;
    case 'export-bom': exportBOM(); break;
    case 'export-stl': exportMesh('stl'); break;
    case 'export-3mf': exportMesh('3mf'); break;
    case 'export-deck': {
      const name = app.deckName === 'untitled' ? prompt('Deck name', 'my-deck') : app.deckName;
      if (!name) return;
      const res = await saveDeck(name);
      if (res) download(await (await api(res.url)).blob(), `${res.name}.deck`);
      break;
    }
  }
}
function afterUndo() {
  for (const uid of [...app.animating.keys()]) if (!asm.rec(uid)?.mate || asm.rec(uid).mate.joint.type === 'fixed') app.animating.delete(uid);
  select(asm.rec(app.selected) ? app.selected : null);
}
// Toolbar and library buttons both use data-act / data-mode.
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-act], button[data-mode]');
  if (!b) return;
  if (b.dataset.act) act(b.dataset.act);
  if (b.dataset.mode) setMode(b.dataset.mode);
});
$('#theme').addEventListener('change', e => setTheme(e.target.value));
$('#explode').addEventListener('input', e => asm.setExplode(+e.target.value));

window.addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea, dialog')) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); act(e.shiftKey ? 'redo' : 'undo'); return; }
  if (mod && k === 'y') { e.preventDefault(); act('redo'); return; }
  if (mod && k === 's') { e.preventDefault(); app.deckName !== 'untitled' ? saveDeck(app.deckName) : showSave(); return; }
  if (mod) return;
  switch (k) {
    case 'q': setMode('select'); break;
    case 'w': setMode('move'); break;
    case 'e': setMode('rotate'); break;
    case 'a': setMode('attach'); break;
    case 'l': act('lineart'); break;
    case 'f': fitAll(); break;
    case 'x': { const v = asm.explode > 0 ? 0 : 0.6; asm.setExplode(v); $('#explode').value = v; break; }
    case 'd': if (app.selected != null) asm.duplicate(app.selected).then(select); break;
    case 'delete': case 'backspace': deleteSelected(); break;
    case 'escape': if (app.attach) endAttach(); else if (app.mode !== 'select') setMode('select'); else select(null); break;
    case '?': act('help'); break;
  }
});

// ---------------------------------------------------------------- refresh: overlaps, stats, autosave
let refreshTimer = null;
function scheduleRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refreshNow, 220); }
function refreshNow() {
  clearTimeout(refreshTimer);
  const ov = findOverlaps(asm);
  const bad = new Set(ov.flat());
  for (const r of asm.list()) look.setState(asm.entry(r.uid), { overlap: bad.has(r.uid) });
  app.overlaps = ov;
  app.stats = deckStats(asm, ov);
  if (app.selected != null && !asm.rec(app.selected)) select(null);
  if (app.status.startsWith('ready')) setStatus(`ready · ${app.stats.count} parts · press ? for controls`);
  autosave();
}
let autosaveTimer = null;
function autosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => { try { localStorage.setItem(AUTOSAVE, JSON.stringify(deckJSON())); } catch { /* quota */ } }, 600);
}
asm.onChange = kind => {
  scheduleRefresh();
  if (['load', 'mate', 'detach', 'remove', 'add', 'commit'].includes(kind)) renderInspectorSoon();
};
let inspTimer = null;
function renderInspectorSoon() { clearTimeout(inspTimer); inspTimer = setTimeout(() => { if (!document.activeElement?.closest('#inspector')) renderInspector(); }, 260); }

// ---------------------------------------------------------------- loop
let lastT = performance.now();
let lastScreen = 0, lastTerm = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  orbit.update();
  if (app.animating.size) {
    for (const [uid, dir] of app.animating) {
      const r = asm.rec(uid);
      if (!r?.mate || r.mate.joint.type === 'fixed') { app.animating.delete(uid); continue; }
      const j = r.mate.joint;
      if (j.type === 'spin') { let a = j.angle + 90 * dt; if (a > j.max) a = j.min + (a - j.max); j.angle = a; }
      else { let a = j.angle + dir * 45 * dt; if (a >= j.max) { a = j.max; app.animating.set(uid, -1); } if (a <= j.min) { a = j.min; app.animating.set(uid, 1); } j.angle = a; }
    }
    asm.update();
    if (t - lastTerm > 400) scheduleRefresh();
  }
  if (app.stats && t - lastTerm > 250) {
    lastTerm = t;
    term.pushLoad(app.stats);
    term.render(app.stats, app.deckName, app.status);
  }
  if (app.stats && t - lastScreen > 500) {
    lastScreen = t;
    for (const r of asm.list()) {
      const e = asm.entry(r.uid);
      if (!e?.screen) continue;
      const lines = term.dashboard(app.stats, app.deckName, '', e.screen.cols, e.screen.rows, true);
      drawScreen(e.screen.canvas, lines, theme, e.screen.cols);
      e.screen.tex.needsUpdate = true;
    }
  }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- boot
Object.assign(window.cyberdeck, { asm, lib, look, camera, orbit, act, setMode, select, refreshNow, pickFromHit, castAt, attachClick });
async function main() {
  setTheme(prefs.theme);
  setLineArt(prefs.lineArt);
  applySnap();
  setMode('select');
  resize();
  const parts = await lib.refresh();
  renderLibrary();
  requestAnimationFrame(loop);
  const saved = localStorage.getItem(AUTOSAVE);
  let deckName = 'demo deck';
  try {
    if (saved && JSON.parse(saved).instances?.length) { const d = JSON.parse(saved); await loadDeck(d, d.name); deckName = d.name; }
    else { await buildDemo(asm, lib); app.deckName = deckName; fitAll(); }
  } catch (err) { console.error(err); toast(`could not restore the last deck: ${err.message}`, true); }
  refreshNow();
  const gl = renderer.getContext();
  await term.boot({ gl: gl instanceof WebGL2RenderingContext ? '2.0' : '1.0', parts: parts.length, sources: new Set(parts.map(p => p.source)).size, deck: app.deckName });
  setStatus(`ready · ${asm.list().length} parts · press ? for controls`);
}
main();
