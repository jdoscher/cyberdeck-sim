// Deck statistics: mass, size, power budget, runtime, joints, footprint map.
import * as THREE from 'three';

export const DEFAULT_EFFICIENCY = 0.85;
const PLA_G_PER_CM3 = 1.24;
const PRINT_FILL = 0.35;   // walls + ~15% infill, as a share of solid volume

export function letterFor(i) { return i < 26 ? String.fromCharCode(65 + i) : i < 52 ? String.fromCharCode(97 + i - 26) : '#'; }

export function deckStats(assembly, overlaps = []) {
  const recs = assembly.list();
  assembly.root.updateMatrixWorld(true);
  const s = {
    count: recs.length, mass: 0, massEstimated: false, idle: 0, typ: 0, peak: 0,
    wh: 0, battV: null, battMaxW: 0, eff: null, regulators: 0,
    joints: { fixed: 0, hinge: 0, spin: 0 }, roots: 0, overlaps, items: [],
    box: new THREE.Box3(),
  };
  recs.forEach((r, i) => {
    const e = assembly.entry(r.uid);
    const m = e.meta;
    let mass = m.mass_g;
    let est = false;
    if (mass == null) { mass = e.info.volume / 1000 * PLA_G_PER_CM3 * PRINT_FILL; est = true; s.massEstimated = true; }
    s.mass += mass;
    const p = m.power || {};
    s.idle += +p.idle_w || 0; s.typ += +p.typ_w || 0; s.peak += +p.peak_w || 0;
    if (m.battery) { s.wh += +m.battery.wh || 0; s.battV = s.battV ?? m.battery.volts; s.battMaxW += +m.battery.max_w || 0; }
    if (m.regulator?.efficiency) { s.regulators++; s.eff = Math.min(s.eff ?? 1, m.regulator.efficiency); }
    if (r.parent == null) s.roots++; else s.joints[r.mate.joint.type]++;
    const wb = e.info.bbox.clone().applyMatrix4(e.mesh.matrixWorld);
    s.box.union(wb);
    s.items.push({ uid: r.uid, letter: letterFor(i), name: r.name, part: r.part, meta: m, mass, est, box: wb });
  });
  s.effUsed = s.eff ?? DEFAULT_EFFICIENCY;
  const run = w => (s.wh > 0 && w > 0 ? (s.wh * s.effUsed) / w : null);
  s.runtime = { idle: run(s.idle), typ: run(s.typ), peak: run(s.peak) };
  s.size = s.count ? s.box.getSize(new THREE.Vector3()) : new THREE.Vector3();
  s.warnings = [];
  if (s.count && s.wh === 0 && s.typ > 0) s.warnings.push('no battery: wall power only');
  if (s.wh > 0 && s.eff == null) s.warnings.push(`no regulator part: assuming ${Math.round(DEFAULT_EFFICIENCY * 100)}% conversion`);
  if (s.battMaxW && s.peak / s.effUsed > s.battMaxW) s.warnings.push(`peak draw ${(s.peak / s.effUsed).toFixed(1)} W exceeds battery rating ${s.battMaxW} W`);
  return s;
}

export function fmtHours(h) {
  if (h == null || !isFinite(h)) return '--';
  if (h >= 100) return `${Math.round(h)}h`;
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${hh}h${String(mm).padStart(2, '0')}`;
}

/** Top-down character map of part footprints (higher parts drawn last). */
export function footprint(stats, cols, rows) {
  const grid = Array.from({ length: rows }, () => Array(cols).fill('·'));
  if (!stats.count) return grid.map(r => r.join(''));
  const b = stats.box;
  const sx = (b.max.x - b.min.x) || 1, sy = (b.max.y - b.min.y) || 1;
  const order = [...stats.items].sort((a, c) => a.box.min.z - c.box.min.z || a.box.max.z - c.box.max.z);
  for (const it of order) {
    const c0 = Math.floor((it.box.min.x - b.min.x) / sx * (cols - 1e-6));
    const c1 = Math.floor((it.box.max.x - b.min.x) / sx * (cols - 1e-6));
    const r0 = Math.floor((b.max.y - it.box.max.y) / sy * (rows - 1e-6));
    const r1 = Math.floor((b.max.y - it.box.min.y) / sy * (rows - 1e-6));
    for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(cols - 1, c1); c++) grid[r][c] = it.letter;
  }
  return grid.map(r => r.join(''));
}
