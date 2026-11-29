// ASCII terminal: boot sequence, live dashboard, and the same text drawn onto 3D screens.
import { fmtHours, footprint } from './stats.js';

const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const SPARK = '▁▂▃▄▅▆▇█';

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A line is an array of segments: 'text' or ['text', cls] (cls: a=accent, d=dim, w=warn). */
function lineLen(line) { return line.reduce((n, s) => n + (typeof s === 'string' ? s : s[0]).length, 0); }
function fit(line, width) {
  const out = [];
  let n = 0;
  for (const s of line) {
    const t = typeof s === 'string' ? s : s[0];
    if (n + t.length > width) { const cut = t.slice(0, width - n); out.push(typeof s === 'string' ? cut : [cut, s[1]]); n = width; break; }
    out.push(s); n += t.length;
  }
  if (n < width) out.push(' '.repeat(width - n));
  return out;
}

export class Terminal {
  constructor(pre) {
    this.pre = pre;
    this.lines = [];
    this.booted = false;
    this.tick = 0;
    this.load = [];
    this.width = 48;
  }

  measure() {
    const probe = document.createElement('span');
    probe.textContent = 'M'.repeat(10);
    this.pre.appendChild(probe);
    const cw = probe.getBoundingClientRect().width / 10 || 7;
    probe.remove();
    const cs = getComputedStyle(this.pre);
    const w = this.pre.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    this.width = Math.max(36, Math.min(64, Math.floor(w / cw)));
    const lh = parseFloat(cs.lineHeight) || 15;
    this.rows = Math.max(12, Math.floor((this.pre.clientHeight - 16) / lh));
  }

  async boot(info) {
    const out = [];
    const add = async (line, ms = 70) => { out.push(line); this.pre.innerHTML = out.map(l => render(l)).join('\n') + '\n' + '<span class="cur">█</span>'; await sleep(ms); };
    await add([['CYBERDECK//SIM BIOS v0.1', 'a']], 160);
    await add([['(c) doscher.com · local build', 'd']], 120);
    await add(['CPU ........ ', ['WebGL ' + info.gl, 'a']]);
    await add(['MEM ........ ', ['640K ought to be enough', 'a']]);
    await add(['PARTS DB ... ', [`${info.parts} parts in ${info.sources} sources`, 'a']]);
    await add(['MATE SOLVER  ', ['face snap · hinge · spin ONLINE', 'a']]);
    await add(['POWER BUS .. ', ['nominal', 'a']]);
    await add(['> mount deck ', [info.deck, 'a'], ' ...'], 260);
    this.booted = true;
  }

  pushLoad(s) {
    // Cosmetic live trace: typical draw with bursts toward peak.
    const span = Math.max(0.001, s.peak - s.idle);
    const burst = Math.random() < 0.12 ? Math.random() : Math.random() * 0.25;
    const w = s.typ + (Math.random() - 0.5) * span * 0.08 + burst * (s.peak - s.typ);
    this.load.push(Math.max(s.idle, Math.min(s.peak, w)));
    if (this.load.length > 120) this.load.shift();
  }

  dashboard(s, deckName, status, width = this.width, rows = 99, compact = false) {
    const W = width, I = W - 4;
    const L = [];
    const row = (...segs) => L.push(['│ ', ...fit(segs, I), ' │']);
    const rule = title => L.push([`├─ ${title} `.padEnd(W - 1, '─') + '┤']);
    const now = new Date().toTimeString().slice(0, 8);
    const head = `┌─ ${deckName.slice(0, W - 20)} `;
    L.push([head + '─'.repeat(Math.max(1, W - head.length - now.length - 2)) + ` ${now}┐`]);
    const spin = SPIN[this.tick % SPIN.length];
    const kg = s.mass >= 1000 ? `${(s.mass / 1000).toFixed(2)} kg` : `${Math.round(s.mass)} g`;
    row(['PARTS ', 'd'], String(s.count).padEnd(4), ['MASS ', 'd'], kg + (s.massEstimated ? '~' : ''), '  ', [spin + ' ONLINE', 'a']);
    const sz = s.size;
    row(['SIZE  ', 'd'], `${Math.round(sz.x)} × ${Math.round(sz.y)} × ${Math.round(sz.z)} mm`);
    rule('POWER');
    const barW = Math.max(8, I - 26);
    const maxW = Math.max(s.peak, 1);
    for (const [k, v, rt] of [['idle', s.idle, s.runtime.idle], ['typ', s.typ, s.runtime.typ], ['peak', s.peak, s.runtime.peak]]) {
      const n = Math.round(v / maxW * barW);
      row([k.padEnd(5), 'd'], `${v.toFixed(1).padStart(5)} W `, ['▕' + '█'.repeat(n), 'a'], ['░'.repeat(barW - n) + '▏', 'd'], ' ' + fmtHours(rt).padStart(6));
    }
    if (s.wh > 0) row(['batt ', 'd'], `${s.wh.toFixed(1)} Wh @ ${s.battV ?? '?'} V`, ['  conv ', 'd'], `${Math.round(s.effUsed * 100)}%` + (s.eff == null ? ' (assumed)' : ''));
    else row(['batt ', 'd'], ['none — add a battery part for runtime', 'd']);
    if (this.load.length) {
      const hist = this.load.slice(-(I - 6));
      const spark = hist.map(w => SPARK[Math.min(7, Math.floor((w - s.idle) / Math.max(0.001, s.peak - s.idle) * 7.99))]).join('');
      row(['load ', 'd'], [spark, 'a']);
    }
    if (!compact) {
      rule('JOINTS');
      row(`${s.joints.fixed} fixed  ${s.joints.hinge} hinge  ${s.joints.spin} spin`, ['  · ', 'd'], `${s.roots} free part${s.roots === 1 ? '' : 's'}`);
    }
    rule('TOP VIEW');
    const mapRows = compact ? Math.max(3, rows - L.length - 3) : Math.min(9, Math.max(4, rows - L.length - 8));
    for (const m of footprint(s, I, mapRows)) row([m, 'a']);
    if (!compact) {
      const legend = s.items.map(it => `${it.letter} ${it.name}`);
      let cur = '';
      const legendLines = [];
      for (const l of legend) {
        const piece = l.length > 22 ? l.slice(0, 21) + '…' : l;
        if ((cur + '  ' + piece).length > I) { legendLines.push(cur); cur = piece; } else cur = cur ? cur + '  ' + piece : piece;
      }
      if (cur) legendLines.push(cur);
      const room = Math.max(1, rows - L.length - 6);
      legendLines.slice(0, room).forEach(l => row([l, 'd']));
      if (legendLines.length > room) row([`… +${legendLines.length - room} more`, 'd']);
      rule('STATUS');
      const msgs = [];
      for (const [a, b] of s.overlaps.slice(0, 3)) msgs.push([['! overlap ', 'w'], nameOf(s, a) + ' ↔ ' + nameOf(s, b)]);
      if (s.overlaps.length > 3) msgs.push([['! ', 'w'], `${s.overlaps.length - 3} more overlaps`]);
      for (const w of s.warnings) msgs.push([['! ', 'w'], w]);
      if (!msgs.length) msgs.push([['✓ no overlaps', 'a']]);
      msgs.forEach(m => row(...m));
      row(['> ', 'a'], status || '', ['█', 'cur']);
    }
    L.push(['└' + '─'.repeat(W - 2) + '┘']);
    return L;
  }

  render(s, deckName, status) {
    if (!this.booted) return;
    this.tick++;
    this.pre.innerHTML = this.dashboard(s, deckName, status, this.width, this.rows).map(render).join('\n');
  }
}

function nameOf(s, uid) { const it = s.items.find(i => i.uid === uid); return it ? `${it.letter} ${it.name}` : `#${uid}`; }

function render(line) {
  return line.map(seg => (typeof seg === 'string' ? esc(seg) : `<span class="${seg[1]}">${esc(seg[0])}</span>`)).join('');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Draw dashboard lines onto a canvas (for the 3D screen texture). */
export function drawScreen(canvas, lines, theme, cols) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, H);
  const cw = W / (cols + 1);
  const fs = cw / 0.6;
  const lh = fs * 1.12;
  ctx.font = `${fs}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'top';
  ctx.shadowBlur = fs * 0.4;
  const color = { a: theme.accent, d: theme.dim, w: theme.warn, cur: theme.fg };
  lines.forEach((line, r) => {
    let x = cw / 2;
    const y = r * lh + lh * 0.3;
    if (y > H) return;
    for (const seg of line) {
      const t = typeof seg === 'string' ? seg : seg[0];
      const c = typeof seg === 'string' ? theme.fg : color[seg[1]] || theme.fg;
      ctx.fillStyle = c; ctx.shadowColor = c;
      for (const ch of t) { ctx.fillText(ch, x, y); x += cw; }
    }
  });
  // scanlines
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
}

export { lineLen };
