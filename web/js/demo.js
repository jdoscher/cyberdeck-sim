// First-run demo deck, assembled through the same connector mates a user would make.
import * as THREE from 'three';

export async function buildDemo(asm, lib) {
  const need = ['case-tray-260', 'keyboard-40', 'pi5', 'battery-18650-2s2p', 'power-usbc-pd-buck', 'lora-sx1262', 'lid-panel-260', 'display-7in'].map(s => `builtin/${s}`);
  if (need.some(id => !lib.meta(id))) return;
  const away = (x, y) => new THREE.Matrix4().makeTranslation(x, y, 0);
  const tray = await asm.add(need[0], new THREE.Matrix4(), { undo: false });
  const place = async (id, conn, target, tconn, slide, joint) => {
    const uid = await asm.add(id, away(0, -400), { undo: false });
    asm.mateConnectors(uid, conn, target, tconn);
    asm.setJoint(uid, { slide, joint });
    return uid;
  };
  await place(need[1], 'bottom', tray, 'floor', { u: 0, v: -40 });
  await place(need[2], 'bottom', tray, 'floor', { u: 80, v: 55 });
  await place(need[3], 'bottom', tray, 'floor', { u: -85, v: 45 });
  await place(need[4], 'bottom', tray, 'floor', { u: -15, v: 55 });
  await place(need[5], 'bottom', tray, 'floor', { u: -20, v: 12 });
  const lid = await place(need[6], 'bottom', tray, 'rim', { u: 0, v: 0 }, { type: 'hinge', edge: 'v+', min: 0, max: 120, angle: 100 });
  await place(need[7], 'back', lid, 'bottom', { u: 0, v: 0 });
  // Demo setup shouldn't be undoable step by step.
  asm.undoStack.length = 0;
  asm.redoStack.length = 0;
}
