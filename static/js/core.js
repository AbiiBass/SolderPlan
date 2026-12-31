'use strict';
/* =====================================================================
   SolderPlan core: geometry, connectivity analysis, design checks and
   SVG rendering.  No DOM access here, so it can be unit-tested in Node.
   Coordinates: holes are (c, r) = (column, row), 0-based, on a 2.54 mm grid.
   ===================================================================== */

const U = 28;          // pixels per hole
const OFF = 2 * U;     // margin around the board for coordinate labels

const WIRE_COLORS = {
  red: '#e5393c', black: '#23272b', yellow: '#f6d33a', green: '#2fa44f', blue: '#2a74e0', white: '#f2f3f4',
  orange: '#f58a23', purple: '#8a46c4', brown: '#7a4a2b', grey: '#9aa1a8', pink: '#ec6aa5', cyan: '#18b6c9',
};
const LED_COLORS = {
  red: '#ff4a4a', green: '#37d67a', blue: '#4a8dff', yellow: '#ffe14d', white: '#f4f4ee', orange: '#ff9d3f',
  purple: '#a46cff', pink: '#ff82bb', ir: '#5a1a1a', uv: '#7b3cff',
};
const BUTTON_COLORS = {
  black: '#2b2d31', red: '#d33c3c', green: '#2fa44f', blue: '#2a74e0', yellow: '#f0c928',
  white: '#e8eaed', orange: '#f58a23', grey: '#8a8f96',
};
const BOARD_STYLES = {
  green: { board: '#1d6b43', edge: '#0f3d26', copper: '#d6a243', cutFill: '#1d6b43' },
  tan:   { board: '#b98c5a', edge: '#7a5a36', copper: '#d6a243', cutFill: '#b98c5a' },
  blue:  { board: '#244f8f', edge: '#13294d', copper: '#e0b350', cutFill: '#244f8f' },
  black: { board: '#262a30', edge: '#0d0f12', copper: '#d6a243', cutFill: '#262a30' },
};
const BOARD_TYPES = {
  perf:   'Perfboard (isolated pads)',
  vero_h: 'Veroboard (strips run along rows)',
  vero_v: 'Veroboard (strips run along columns)',
  tri:    'Tri-pad board (3-hole pads)',
};
const SIZE_PRESETS = [
  ['2 x 8 cm', 7, 30], ['3 x 7 cm', 11, 27], ['4 x 6 cm', 15, 22], ['5 x 7 cm', 18, 24],
  ['7 x 9 cm', 27, 35], ['9 x 15 cm', 35, 58], ['Half-size breadboard layout', 30, 10], ['Full-size breadboard layout', 63, 10],
];

let DEFS = {};   // part id -> definition (built-in + custom); filled by the app

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function rowLetters(r) {
  let s = ''; r += 1;
  while (r > 0) { const m = (r - 1) % 26; s = String.fromCharCode(65 + m) + s; r = Math.floor((r - 1) / 26); }
  return s;
}
const holeName = (c, r) => rowLetters(r) + (c + 1);
const holeKey = (c, r) => c + ',' + r;

function rotPt(x, y, rot) {
  switch (((rot % 4) + 4) % 4) {
    case 0: return [x, y];
    case 1: return [-y, x];
    case 2: return [-x, -y];
    default: return [y, -x];
  }
}

/* ---------------------------------------------------------- values */
function parseOhms(str) {
  let s = String(str ?? '').trim().replace(/Ω|ohms?/ig, '').replace(/\s+/g, '');
  let m = s.match(/^(\d+)([kKmMrR])(\d+)$/);
  if (m) {
    const mult = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, r: 1, R: 1 }[m[2]];
    return parseFloat(m[1] + '.' + m[3]) * mult;
  }
  m = s.match(/^(\d*\.?\d+)([kKmMgGrR]?)$/);
  if (!m) return NaN;
  const mult = { '': 1, k: 1e3, K: 1e3, m: 1e6, M: 1e6, g: 1e9, G: 1e9, r: 1, R: 1 }[m[2]];
  return parseFloat(m[1]) * mult;
}
function resistorBands(ohms, tol) {
  const C = ['#151515', '#7b3f00', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#9e9e9e', '#fafafa'];
  if (!(ohms > 0)) return null;
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let sig = Math.round(ohms / Math.pow(10, exp));
  if (sig >= 100) { sig = Math.round(sig / 10); exp += 1; }
  const d1 = Math.floor(sig / 10), d2 = sig % 10;
  let mult;
  if (exp === -1) mult = '#d4af37'; else if (exp === -2) mult = '#c0c0c0';
  else if (exp >= 0 && exp <= 9) mult = C[exp]; else return null;
  const tc = { '1%': '#7b3f00', '2%': '#e53935', '5%': '#d4af37', '10%': '#c0c0c0' }[tol] || '#d4af37';
  return [C[d1], C[d2], mult, tc];
}

/* ----------------------------------------------------------- pins */
const propsOf = (part, def) => Object.assign({}, def.defaults || {}, part.props || {});

/** Pins in local hole coordinates (before rotation), with user renames applied. */
function localPins(part, def) {
  const pr = propsOf(part, def);
  let pins;
  switch (def.gen) {
    case 'row': {
      const sp = +pr.spacing || 1;
      let names = def.names;
      if (def.nameSets) names = def.nameSets[pr.pinout] || Object.values(def.nameSets)[0];
      pins = names.map((n, i) => ({ n, x: i * sp, y: 0 }));
      break;
    }
    case 'header': {
      const n = clamp(+pr.pins || 1, 1, 80), rows = +pr.rows === 2 ? 2 : 1;
      pins = [];
      for (let i = 0; i < n; i++) pins.push(rows === 1 ? { n: String(i + 1), x: i, y: 0 } : { n: String(i + 1), x: Math.floor(i / 2), y: i % 2 });
      break;
    }
    case 'terminal': {
      const n = clamp(+pr.pins || 1, 1, 24), p = +pr.pitch || 2;
      pins = Array.from({ length: n }, (_, i) => ({ n: String(i + 1), x: i * p, y: 0 }));
      break;
    }
    case 'dip': {
      let n = def.names ? def.names.length : (+pr.pins || 8);
      if (n % 2) n += 1;
      const sp = +pr.spacing || 3, half = n / 2;
      pins = [];
      for (let i = 0; i < half; i++) pins.push({ n: def.names ? def.names[i] : String(i + 1), x: 0, y: i });
      for (let j = 0; j < half; j++) { const k = half + j; pins.push({ n: def.names ? (def.names[k] ?? String(k + 1)) : String(k + 1), x: sp, y: half - 1 - j }); }
      break;
    }
    case 'dual': {
      const sp = +pr.spacing || (def.defaults && def.defaults.spacing) || 6;
      pins = [];
      def.left.forEach((n, i) => pins.push({ n, x: 0, y: i }));
      def.right.forEach((n, i) => pins.push({ n, x: sp, y: i }));
      break;
    }
    default:
      pins = (def.pins || []).map(p => ({ n: p.n, x: p.x, y: p.y }));
  }
  const pn = part.pinNames || {};
  pins.forEach((p, i) => { p.i = i; p.orig = p.n; if (pn[i]) p.n = pn[i]; });
  return pins;
}

function worldPins(part) {
  const def = DEFS[part.def];
  if (!def) return [];
  const sx = part.side === 'bottom' ? -1 : 1;     // parts on the solder side are mirrored in board coordinates
  return localPins(part, def).map(p => {
    const [dx, dy] = rotPt(p.x * sx, p.y, part.rot || 0);
    return Object.assign({}, p, { c: part.x + dx, r: part.y + dy });
  });
}

function partOutline(def, lp, pr) {
  let o = null;
  if (def.outline) o = def.outline;
  else if (def.kind === 'module' && lp.length) {
    const xs = lp.map(p => p.x), ys = lp.map(p => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = 0.8;
    const depth = def.depth || 2.4;
    if (y0 === y1 && x1 > x0) o = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: depth + pad };
    else if (x0 === x1 && y1 > y0) o = { x: x0 - pad, y: y0 - pad, w: depth + pad, h: y1 - y0 + 2 * pad };
    else o = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  }
  if (o && pr && (pr.bodyL > 0 || pr.bodyW > 0)) {          // user-set board size, centred on the original
    const w = pr.bodyL > 0 ? pr.bodyL / 2.54 : o.w, h = pr.bodyW > 0 ? pr.bodyW / 2.54 : o.h;
    o = { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
  }
  return o;
}

/** Drawn body of a part in hole units (L along local x, W along local y) plus height in mm.
 *  `base` holds the defaults; the top-level values include the user's length/width/height overrides. */
function bodySpec(def, lp, pr) {
  const xs = lp.map(p => p.x), ys = lp.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const s = x1, mid = (x0 + x1) / 2, midy = (y0 + y1) / 2;
  let b;
  switch (def.kind) {
    case 'resistor': b = { cx: s / 2, cy: 0, L: Math.max(0.9, Math.min(2.7, s - 0.6)), W: 0.85, H: 2.5 }; break;
    case 'diode': b = { cx: s / 2, cy: 0, L: Math.min(2.4, s - 0.8), W: 0.8, H: 2.5 }; break;
    case 'led': { const d = 2 * (LED_R[pr.size] || 1); b = { cx: s / 2, cy: 0, L: d, W: d, H: d * 2.54 * 1.6 }; break; }
    case 'rgbled': b = { cx: s / 2, cy: 0, L: 2.3, W: 2.3, H: 7 }; break;
    case 'disc': b = { cx: s / 2, cy: -0.3, L: 1.44, W: 1.76, H: 5 }; break;
    case 'film': b = { cx: s / 2, cy: 0, L: Math.max(1.2, s + 0.5), W: 1.6, H: 7 }; break;
    case 'electro': b = { cx: s / 2, cy: 0, L: 2.1, W: 2.1, H: 11 }; break;
    case 'to92': { const L = x1 + 1.2, r = L / 2; b = { cx: s / 2, cy: (-0.1 - r + 0.45) / 2, L, W: r + 0.55, H: 5 }; break; }
    case 'to220': b = { cx: s / 2, cy: -2.05, L: 4.2, W: 3.3, H: 14 }; break;
    case 'dip': { const half = lp.length / 2; b = { cx: x1 / 2, cy: -0.5 + half / 2, L: x1 - 0.64, W: half, H: 3.3 }; break; }
    case 'header_m': b = { cx: mid, cy: midy, L: x1 - x0 + 1, W: y1 - y0 + 1, H: 2.5 }; break;
    case 'header_f': b = { cx: mid, cy: midy, L: x1 - x0 + 1, W: y1 - y0 + 1, H: 8.5 }; break;
    case 'terminal': { const p = +pr.pitch || 2; b = { cx: (x0 + x1) / 2, cy: -0.2, L: lp.length * p, W: 3.0, H: 10 }; break; }
    case 'button': b = { cx: mid, cy: midy, L: 2.5, W: 2.5, H: 5 }; break;
    case 'pot': b = { cx: s / 2, cy: 2.4, L: 3.5, W: 3.5, H: 7 }; break;
    case 'buzzer': b = { cx: s / 2, cy: 0, L: 4.6, W: 4.6, H: 9 }; break;
    case 'crystal': b = { cx: s / 2, cy: 0, L: s + 2.2, W: 1.7, H: 4 }; break;
    case 'slide': b = { cx: s / 2, cy: 0, L: s + 1.4, W: 1.8, H: 6 }; break;
    case 'link': b = { cx: s / 2, cy: 0, L: Math.max(s, 0.5), W: 0.4, H: 1 }; break;
    case 'module': {
      const o = partOutline(def, lp) || { x: x0 - 0.8, y: y0 - 0.8, w: x1 - x0 + 1.6, h: y1 - y0 + 1.6 };
      b = { cx: o.x + o.w / 2, cy: o.y + o.h / 2, L: o.w, W: o.h, H: def.height || 3 }; break;
    }
    default: b = { cx: mid, cy: midy, L: x1 - x0 + 1, W: y1 - y0 + 1, H: 3 };
  }
  return {
    cx: b.cx, cy: b.cy,
    L: pr.bodyL > 0 ? pr.bodyL / 2.54 : b.L, W: pr.bodyW > 0 ? pr.bodyW / 2.54 : b.W, H: pr.bodyH > 0 ? +pr.bodyH : b.H,
    base: b,
  };
}

/** Local-space bounding rectangle of the drawn body, in holes. */
function bodyRect(def, lp, pr) {
  const xs = lp.map(p => p.x), ys = lp.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const r = { x0: x0 - 0.5, y0: y0 - 0.5, x1: x1 + 0.5, y1: y1 + 0.5 };
  const u = (a, b, c, d) => { r.x0 = Math.min(r.x0, a); r.y0 = Math.min(r.y0, b); r.x1 = Math.max(r.x1, c); r.y1 = Math.max(r.y1, d); };
  const mid = (x0 + x1) / 2;
  switch (def.kind) {
    case 'led': { const R = LED_R[pr.size] || 1; u(mid - R, -R, mid + R, R); break; }
    case 'rgbled': u(mid - 1.2, -1.2, mid + 1.2, 1.2); break;
    case 'electro': u(mid - 1.1, -1.1, mid + 1.1, 1.1); break;
    case 'buzzer': u(mid - 2.4, -2.4, mid + 2.4, 2.4); break;
    case 'to92': u(x0 - 0.6, -1.8, x1 + 0.6, 0.5); break;
    case 'to220': u(mid - 2.2, -3.7, mid + 2.2, 0.4); break;
    case 'terminal': { const p = +pr.pitch || 2; u(x0 - p / 2, -1.7, x1 + p / 2, 1.3); break; }
    case 'pot': u(mid - 1.8, -0.6, mid + 1.8, 4.2); break;
    case 'crystal': u(mid - (x1 - x0) / 2 - 1.1, -0.9, mid + (x1 - x0) / 2 + 1.1, 0.9); break;
    case 'film': u(x0 - 0.3, -0.9, x1 + 0.3, 0.9); break;
    case 'disc': u(mid - 0.8, -1.1, mid + 0.8, 0.5); break;
    case 'module': { const o = partOutline(def, lp, pr); if (o) u(o.x, o.y, o.x + o.w, o.y + o.h); break; }
  }
  if (def.kind !== 'module' && (pr.bodyL > 0 || pr.bodyW > 0)) {      // user resized the body: rebuild around the pins
    const sp = bodySpec(def, lp, pr);
    r.x0 = x0 - 0.5; r.y0 = y0 - 0.5; r.x1 = x1 + 0.5; r.y1 = y1 + 0.5;
    u(sp.cx - sp.L / 2, sp.cy - sp.W / 2, sp.cx + sp.L / 2, sp.cy + sp.W / 2);
  }
  return r;
}
const LED_R = { '3mm': 0.62, '5mm': 1, '8mm': 1.5, '10mm': 1.9 };

/** World bounding box in holes. */
function partBBox(part) {
  const def = DEFS[part.def];
  if (!def) return { x0: part.x, y0: part.y, x1: part.x, y1: part.y };
  const lp = localPins(part, def), pr = propsOf(part, def), b = bodyRect(def, lp, pr);
  const sx = part.side === 'bottom' ? -1 : 1;
  const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => rotPt(x * sx, y, part.rot || 0));
  return {
    x0: part.x + Math.min(...pts.map(p => p[0])), x1: part.x + Math.max(...pts.map(p => p[0])),
    y0: part.y + Math.min(...pts.map(p => p[1])), y1: part.y + Math.max(...pts.map(p => p[1])),
  };
}

function partValue(part) {
  const def = DEFS[part.def];
  if (!def) return '';
  const pr = propsOf(part, def);
  switch (def.kind) {
    case 'led': return `${pr.color} ${pr.size}`;
    case 'header_m': case 'header_f': return def.gen === 'header' ? `${pr.pins}x${pr.rows === 2 ? 2 : 1}` : '';
    case 'terminal': return `${pr.pins}-way`;
    case 'dip': return (def.gen === 'dip' && !def.names ? `DIP-${pr.pins} ` : '') + (pr.value || '');
    case 'to92': case 'to220': return `${pr.value || ''}${pr.pinout ? ' (' + pr.pinout + ')' : ''}`.trim();
    case 'button': return `${pr.color || 'black'} cap`;
    case 'resistor': return pr.value ? (def.noBands ? pr.value : `${pr.value} ${pr.tol || ''}`.trim()) : '';
    case 'electro': return `${pr.value} ${pr.volt || ''}`.trim();
    default: return pr.value || '';
  }
}

/* -------------------------------------------------------- analysis */
const GND_RE = /^(A|D|P)?GND\d*(\/.*)?$|^VSS$|^GROUND$|^0V$/i;
const PWR_RE = /^(\+?3V3(_OUT|_EN)?|\+?3\.3V|\+?5V\d?|VBUS|VSYS|VIN|VCC\d?|VDD\d?|V\+|\+12V|12V|VM|VMOT|VBAT|RAW|3V)$/i;
function railOf(name) {
  const n = String(name).toUpperCase().replace('+', '');
  if (/^(3V3|3\.3V|3V)/.test(n)) return '3.3V';
  if (/^5V/.test(n) || n === 'VBUS') return '5V';
  if (/^12V/.test(n)) return '12V';
  return null;
}

function analyze(P) {
  const B = P.board, cols = B.cols, rows = B.rows, N = cols * rows;
  const par = new Int32Array(N);
  for (let i = 0; i < N; i++) par[i] = i;
  const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[b] = a; };
  const inb = (c, r) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && r >= 0 && c < cols && r < rows;
  const hid = (c, r) => r * cols + c;
  const cuts = new Set(B.cuts || []);
  const isCut = (c, r) => cuts.has(holeKey(c, r));
  const checks = [];
  const extraEdges = [];     // every non-strip link with a human description, so connections can be explained
  const link = (a, b, type, desc) => { uni(a, b); extraEdges.push({ a, b, type, desc }); };

  // 1. copper strips / pads of the board itself
  if (B.type === 'vero_h' || B.type === 'tri') {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) {
      if (B.type === 'tri' && Math.floor(c / 3) !== Math.floor((c + 1) / 3)) continue;
      if (!isCut(c, r) && !isCut(c + 1, r)) uni(hid(c, r), hid(c + 1, r));
    }
  } else if (B.type === 'vero_v') {
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows - 1; r++) {
      if (!isCut(c, r) && !isCut(c, r + 1)) uni(hid(c, r), hid(c, r + 1));
    }
  }

  // 2. wires and solder traces (polylines: a wire joins its two ends, a solder trace joins every hole it covers)
  for (const w of P.wires) {
    const path = wirePath(w);
    if (path.some(([c, r]) => !inb(c, r))) {
      checks.push({ level: 'error', msg: `A ${w.kind === 'solder' ? 'solder trace' : 'wire'} has a point off the board (${holeName(w.x1, w.y1)} to ${holeName(w.x2, w.y2)})`, sel: { type: 'wire', id: w.id } });
      continue;
    }
    if (w.kind === 'solder') {
      for (let i = 0; i < path.length - 1; i++) {
        const h = lineHoles(path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]);
        for (let k = 0; k < h.length - 1; k++) link(hid(h[k][0], h[k][1]), hid(h[k + 1][0], h[k + 1][1]), 'solder', 'solder trace');
      }
    } else link(hid(w.x1, w.y1), hid(w.x2, w.y2), 'wire', `${w.color || ''} wire`.trim() + ` (${w.side === 'top' ? 'component' : 'solder'} side)`);
  }

  // 3. parts: collect pins, internal connections
  const pinsAt = new Map();     // hole id -> [pin entries]
  const partInfo = [];
  for (const p of P.parts) {
    const def = DEFS[p.def];
    if (!def) { checks.push({ level: 'error', msg: `${p.ref}: unknown part "${p.def}"`, sel: { type: 'part', id: p.id } }); continue; }
    if (p.side === 'bottom' && B.type !== 'perf') checks.push({ level: 'error', msg: `${p.ref} is on the solder side, but only perfboard has pads on both sides`, sel: { type: 'part', id: p.id } });
    const wp = worldPins(p);
    const entries = [];
    wp.forEach(pn => {
      const e = { ref: p.ref, n: pn.n, part: p.id, i: pn.i, c: pn.c, r: pn.r };
      entries.push(e);
      if (!inb(pn.c, pn.r)) {
        checks.push({ level: 'error', msg: `${p.ref} pin ${pn.n} is off the board`, sel: { type: 'part', id: p.id } });
        return;
      }
      const h = hid(pn.c, pn.r);
      if (!pinsAt.has(h)) pinsAt.set(h, []);
      pinsAt.get(h).push(e);
      if (isCut(pn.c, pn.r) && !(p.props && p.props.plugged)) {
        checks.push({ level: 'warn', msg: `${p.ref} pin ${pn.n} sits in a cut hole (${holeName(pn.c, pn.r)}) so it has no strip connection`, sel: { type: 'part', id: p.id } });
      }
    });
    (def.internal || []).forEach(([a, b]) => {
      const A = entries[a], Bq = entries[b];
      if (A && Bq && inb(A.c, A.r) && inb(Bq.c, Bq.r)) link(hid(A.c, A.r), hid(Bq.c, Bq.r), 'internal', `${p.ref} internal link (${A.n} to ${Bq.n})`);
    });
    // Boards tie their duplicate GND / supply pins together internally (3 x GND on an ESP32, 2 x 5V on a Pi...).
    if (def.kind === 'module') {
      const groups = {};
      entries.forEach(e => {
        if (!inb(e.c, e.r) || !(GND_RE.test(e.n) || PWR_RE.test(e.n))) return;
        (groups[e.n.toUpperCase()] = groups[e.n.toUpperCase()] || []).push(e);
      });
      Object.values(groups).forEach(g => g.slice(1).forEach(e => link(hid(g[0].c, g[0].r), hid(e.c, e.r), 'tie', `${p.ref} joins its ${g[0].n} pins`)));
    }
    partInfo.push({ part: p, def, entries, bbox: partBBox(p) });
  }

  // 4. nets
  const netMap = new Map();
  const getNet = root => { let n = netMap.get(root); if (!n) { n = { root, pins: [], labels: [], wires: 0 }; netMap.set(root, n); } return n; };
  for (const [h, list] of pinsAt) for (const e of list) getNet(find(h)).pins.push(e);
  for (const k in (P.labels || {})) {
    const [c, r] = k.split(',').map(Number);
    if (inb(c, r) && P.labels[k]) getNet(find(hid(c, r))).labels.push({ text: P.labels[k], c, r, key: k });
  }
  for (const w of P.wires) if (wirePath(w).every(([c, r]) => inb(c, r))) getNet(find(hid(w.x1, w.y1))).wires++;

  const nets = [...netMap.values()];
  nets.forEach(n => {
    n.gnd = n.pins.filter(p => GND_RE.test(p.n));
    n.pwr = n.pins.filter(p => PWR_RE.test(p.n));
    const lbls = [...new Set(n.labels.map(l => l.text))];
    n.named = false;
    if (lbls.length) {
      n.name = lbls[0]; n.named = true;
      if (lbls.length > 1) checks.push({ level: 'warn', msg: `Conflicting net labels in one net: ${lbls.join(', ')}`, sel: { type: 'hole', c: n.labels[0].c, r: n.labels[0].r } });
    } else if (n.gnd.length) { n.name = 'GND'; n.auto = true; }
    else if (n.pwr.length) {
      const cnt = {};
      n.pwr.forEach(p => { cnt[p.n.toUpperCase()] = (cnt[p.n.toUpperCase()] || 0) + 1; });
      n.name = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0]; n.auto = true;
    }
  });
  nets.sort((a, b) => (a.pins[0] ? a.pins[0].ref : '~').localeCompare(b.pins[0] ? b.pins[0].ref : '~', undefined, { numeric: true }) || (a.pins[0] ? a.pins[0].i - b.pins[0].i : 0));
  let k = 1;
  nets.forEach(n => { if (!n.name) n.name = 'N$' + (k++); n.floating = n.pins.length === 1 && !n.wires && !n.labels.length; });
  nets.sort((a, b) => (b.named - a.named) || (!!a.auto === !!b.auto ? 0 : (a.auto ? -1 : 1)) || a.name.localeCompare(b.name, undefined, { numeric: true }));

  // 5. design checks on nets
  nets.forEach(n => {
    if (n.gnd.length && n.pwr.length && n.name !== 'GND') { /* labelled otherwise */ }
    if (n.gnd.length && n.pwr.length) {
      checks.push({ level: 'error', msg: `Short: ground pin ${n.gnd[0].ref}.${n.gnd[0].n} is tied to supply pin ${n.pwr[0].ref}.${n.pwr[0].n}`, sel: { type: 'net', root: n.root } });
    }
    const rails = [...new Set(n.pwr.map(p => railOf(p.n)).filter(Boolean))];
    if (rails.length > 1) checks.push({ level: 'warn', msg: `${rails.join(' and ')} rails are connected together (${n.pwr.map(p => p.ref + '.' + p.n).slice(0, 4).join(', ')})`, sel: { type: 'net', root: n.root } });
  });
  const gndNets = nets.filter(n => n.gnd.length && (n.pins.length > 1 || n.wires));
  if (gndNets.length > 1) checks.push({ level: 'warn', msg: `Ground is split across ${gndNets.length} separate nets; connect them if the circuit shares a ground` });
  const floating = nets.filter(n => n.floating);
  if (floating.length) {
    const names = floating.slice(0, 10).map(n => `${n.pins[0].ref}.${n.pins[0].n}`).join(', ');
    checks.push({ level: 'info', msg: `${floating.length} pin${floating.length > 1 ? 's are' : ' is'} not connected to anything: ${names}${floating.length > 10 ? '…' : ''}` });
  }

  // 6. shared holes and overlaps
  const isSocketKind = d => d && (d.kind === 'header_f' || d.kind === 'header_m');
  const byId = Object.fromEntries(partInfo.map(pi => [pi.part.id, pi]));
  for (const [h, list] of pinsAt) {
    const ids = [...new Set(list.map(e => e.part))];
    if (ids.length < 2) continue;
    const infos = ids.map(i => byId[i]);
    if (infos.some(pi => isSocketKind(pi.def) || (pi.part.props && pi.part.props.plugged))) continue;
    const c = h % cols, r = Math.floor(h / cols);
    checks.push({ level: 'warn', msg: `Hole ${holeName(c, r)} holds leads from ${list.map(e => e.ref + '.' + e.n).join(' and ')}`, sel: { type: 'hole', c, r } });
  }
  for (let i = 0; i < partInfo.length; i++) for (let j = i + 1; j < partInfo.length; j++) {
    const a = partInfo[i], b = partInfo[j];
    if (isSocketKind(a.def) || isSocketKind(b.def) || a.def.kind === 'link' || b.def.kind === 'link') continue;
    if ((a.part.props && a.part.props.plugged) || (b.part.props && b.part.props.plugged)) continue;
    if ((a.part.side === 'bottom') !== (b.part.side === 'bottom')) continue;      // opposite faces may overlap
    const ox = Math.min(a.bbox.x1, b.bbox.x1) - Math.max(a.bbox.x0, b.bbox.x0);
    const oy = Math.min(a.bbox.y1, b.bbox.y1) - Math.max(a.bbox.y0, b.bbox.y0);
    if (ox > 0.6 && oy > 0.6) checks.push({ level: 'warn', msg: `${a.part.ref} and ${b.part.ref} overlap on the board`, sel: { type: 'part', id: a.part.id } });
  }

  const roots = new Int32Array(N);
  for (let i = 0; i < N; i++) roots[i] = find(i);
  const netByRoot = new Map(nets.map(n => [n.root, n]));
  return {
    nets, checks, roots, cols, rows,
    netAt: (c, r) => (inb(c, r) ? netByRoot.get(roots[hid(c, r)]) || null : null),
    rootAt: (c, r) => (inb(c, r) ? roots[hid(c, r)] : -1),
    holesOfRoot: root => { const out = []; for (let i = 0; i < N; i++) if (roots[i] === root) out.push([i % cols, Math.floor(i / cols)]); return out; },
    pinsAt: (c, r) => (inb(c, r) ? pinsAt.get(hid(c, r)) || [] : []),
    inb,
    explain,
  };

  /** Everything electrically connected to hole (c, r), nearest first, with the route that joins each point to it. */
  function explain(c, r) {
    if (!inb(c, r)) return null;
    const start = hid(c, r), root = roots[start];
    const adj = new Map();
    const addAdj = (a, e) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(e); };
    extraEdges.forEach(e => { addAdj(e.a, { to: e.b, type: e.type, desc: e.desc }); addAdj(e.b, { to: e.a, type: e.type, desc: e.desc }); });
    const stripNeighbours = h => {
      const cc = h % cols, rr = Math.floor(h / cols), out = [];
      if (isCut(cc, rr)) return out;
      if (B.type === 'vero_h' || B.type === 'tri') {
        [-1, 1].forEach(d => {
          const c2 = cc + d;
          if (c2 < 0 || c2 >= cols || isCut(c2, rr)) return;
          if (B.type === 'tri' && Math.floor(cc / 3) !== Math.floor(c2 / 3)) return;
          out.push(hid(c2, rr));
        });
      } else if (B.type === 'vero_v') {
        [-1, 1].forEach(d => { const r2 = rr + d; if (r2 >= 0 && r2 < rows && !isCut(cc, r2)) out.push(hid(cc, r2)); });
      }
      return out;
    };
    const stripName = h => {
      const cc = h % cols, rr = Math.floor(h / cols);
      return B.type === 'vero_v' ? `strip ${cc + 1}` : B.type === 'tri' ? `pad ${rowLetters(rr)}${Math.floor(cc / 3) + 1}` : `strip ${rowLetters(rr)}`;
    };
    const prev = new Map([[start, null]]), order = [start];
    for (let i = 0; i < order.length; i++) {
      const h = order[i];
      for (const n of stripNeighbours(h)) if (!prev.has(n)) { prev.set(n, { from: h, type: 'strip' }); order.push(n); }
      for (const e of adj.get(h) || []) if (!prev.has(e.to)) { prev.set(e.to, { from: h, type: e.type, desc: e.desc }); order.push(e.to); }
    }
    const routeTo = h => {
      const steps = [], holes = [];
      for (let cur = h; prev.get(cur); cur = prev.get(cur).from) { steps.push({ ...prev.get(cur), to: cur }); holes.push([cur % cols, Math.floor(cur / cols)]); }
      holes.push([start % cols, Math.floor(start / cols)]);
      steps.reverse(); holes.reverse();
      const via = [];
      steps.forEach(st => {
        const last = via[via.length - 1], name = st.type === 'strip' ? stripName(st.to) : st.desc;
        if (last && last.type === 'strip' && st.type === 'strip' && last.name === name) last.n += 1;
        else via.push({ type: st.type, name, n: 1 });
      });
      return { steps: steps.length, via: via.map(v => v.name), holes };
    };
    const points = [];
    const add = (h, kind, label, extra = {}) => { if (prev.has(h)) points.push({ kind, label, c: h % cols, r: Math.floor(h / cols), ...routeTo(h), ...extra }); };
    for (const [h, list] of pinsAt) list.forEach(e => add(h, 'pin', `${e.ref}.${e.n}`, { part: e.part }));
    P.wires.forEach(w => {
      const p = wirePath(w);
      if (p.some(([cc, rr]) => !inb(cc, rr))) return;
      const nm = w.kind === 'solder' ? 'solder trace end' : `${w.color || ''} wire end`.trim();
      add(hid(w.x1, w.y1), w.kind === 'solder' ? 'solder' : 'wire', nm);
      add(hid(w.x2, w.y2), w.kind === 'solder' ? 'solder' : 'wire', nm);
    });
    for (const k in (P.labels || {})) { const [cc, rr] = k.split(',').map(Number); if (inb(cc, rr) && P.labels[k]) add(hid(cc, rr), 'label', `label "${P.labels[k]}"`); }
    const pinHoles = new Set(points.filter(p => p.kind === 'pin').map(p => p.c + ',' + p.r));
    for (let i = points.length - 1; i >= 0; i--) if (points[i].kind !== 'pin' && pinHoles.has(points[i].c + ',' + points[i].r)) points.splice(i, 1);   // a pin already names this hole
    const seen = new Set();
    for (let i = points.length - 1; i >= 0; i--) { const k = points[i].kind + points[i].label + points[i].c + ',' + points[i].r; if (seen.has(k)) points.splice(i, 1); else seen.add(k); }
    points.sort((a, b) => a.steps - b.steps || a.label.localeCompare(b.label, undefined, { numeric: true }));
    let holeCount = 0; for (let i = 0; i < N; i++) if (roots[i] === root) holeCount++;
    return { c, r, hole: holeName(c, r), net: netByRoot.get(root) || null, root, holeCount, points, reached: order.length };
  }
}

/* ------------------------------------------------------- rendering */
const FONT = "'Segoe UI Variable','Segoe UI',system-ui,Arial,sans-serif";
const halo = 'paint-order="stroke" stroke="rgba(8,12,18,.78)" stroke-width="2.4" stroke-linejoin="round"';
const f1 = v => Math.round(v * 10) / 10;

const DRAW = {};
DRAW.resistor = c => {
  const s = c.lp[c.lp.length - 1].x * U;
  const bl = Math.max(0.9 * U, Math.min(2.7 * U, s - 0.6 * U)), x0 = (s - bl) / 2, h = 0.85 * U;
  let o = `<line x1="0" y1="0" x2="${s}" y2="0" stroke="#aeb3b8" stroke-width="3" stroke-linecap="round"/>`;
  o += `<rect x="${f1(x0)}" y="${f1(-h / 2)}" width="${f1(bl)}" height="${h}" rx="${f1(h * 0.42)}" fill="${c.def.bodyColor || '#d9c28f'}" stroke="#6b5a2e" stroke-width="1.2"/>`;
  if (!c.def.noBands) {
    const b = resistorBands(parseOhms(c.pr.value), c.pr.tol);
    if (b) [0.15, 0.3, 0.45, 0.78].forEach((f, i) => { o += `<rect x="${f1(x0 + bl * f)}" y="${f1(-h / 2 + 0.6)}" width="${f1(bl * 0.08)}" height="${f1(h - 1.2)}" fill="${b[i]}"/>`; });
  }
  return o;
};
DRAW.led = c => {
  const s = c.lp[c.lp.length - 1].x * U, cx = s / 2, r = (LED_R[c.pr.size] || 1) * U, col = LED_COLORS[c.pr.color] || '#ff4a4a';
  return `<circle cx="${cx}" cy="0" r="${r}" fill="${col}" fill-opacity=".9" stroke="rgba(0,0,0,.6)" stroke-width="1.5"/>`
    + `<circle cx="${f1(cx - r * .22)}" cy="${f1(-r * .25)}" r="${f1(r * .4)}" fill="#fff" fill-opacity=".38"/>`
    + `<line x1="${f1(cx + r * .93)}" y1="${f1(-r * .5)}" x2="${f1(cx + r * .93)}" y2="${f1(r * .5)}" stroke="rgba(0,0,0,.7)" stroke-width="3"/>`;
};
DRAW.rgbled = c => {
  const cx = c.lp[c.lp.length - 1].x * U / 2, r = 1.15 * U;
  return `<circle cx="${cx}" cy="0" r="${r}" fill="#f3f3ee" fill-opacity=".9" stroke="rgba(0,0,0,.55)" stroke-width="1.5"/>`
    + `<circle cx="${cx - r * .45}" cy="${r * .1}" r="${r * .17}" fill="#ff4a4a"/><circle cx="${cx}" cy="${-r * .35}" r="${r * .17}" fill="#37d67a"/><circle cx="${cx + r * .45}" cy="${r * .1}" r="${r * .17}" fill="#4a8dff"/>`;
};
DRAW.disc = c => {
  const cx = c.lp[c.lp.length - 1].x * U / 2;
  return `<ellipse cx="${cx}" cy="${-0.3 * U}" rx="${0.72 * U}" ry="${0.88 * U}" fill="${c.def.color || '#d79b3d'}" stroke="rgba(0,0,0,.55)" stroke-width="1.3"/>`
    + `<ellipse cx="${cx - 5}" cy="${-0.55 * U}" rx="${0.22 * U}" ry="${0.3 * U}" fill="#fff" fill-opacity=".25"/>`;
};
DRAW.film = c => {
  const s = c.lp[c.lp.length - 1].x * U, w = Math.max(1.2 * U, s + 0.5 * U);
  return `<rect x="${(s - w) / 2}" y="${-0.8 * U}" width="${w}" height="${1.6 * U}" rx="3" fill="${c.def.color || '#e0a436'}" stroke="rgba(0,0,0,.5)" stroke-width="1.2"/>`;
};
DRAW.electro = c => {
  const cx = c.lp[c.lp.length - 1].x * U / 2, r = 1.05 * U;
  return `<circle cx="${cx}" cy="0" r="${r}" fill="#243044" stroke="#0e141d" stroke-width="1.5"/>`
    + `<path d="M ${f1(cx + r * .55)} ${f1(-r * .835)} A ${r} ${r} 0 0 1 ${f1(cx + r * .55)} ${f1(r * .835)} Z" fill="#c8d0dc"/>`
    + `<text x="${f1(cx + r * .78)}" y="3" font-size="9" font-weight="700" text-anchor="middle" fill="#243044" font-family="${FONT}">-</text>`;
};
DRAW.diode = c => {
  const s = c.lp[c.lp.length - 1].x * U, bl = Math.min(2.4 * U, s - 0.8 * U), x0 = (s - bl) / 2, h = 0.8 * U;
  return `<line x1="0" y1="0" x2="${s}" y2="0" stroke="#aeb3b8" stroke-width="3" stroke-linecap="round"/>`
    + `<rect x="${x0}" y="${-h / 2}" width="${bl}" height="${h}" rx="4" fill="${c.def.bodyColor || '#23262b'}" stroke="#000" stroke-width="1"/>`
    + `<rect x="${x0 + bl - 0.5 * U}" y="${-h / 2}" width="${0.3 * U}" height="${h}" fill="#d6d9de"/>`;
};
DRAW.to92 = c => {
  const x1 = c.lp[c.lp.length - 1].x * U, xa = -0.6 * U, xb = x1 + 0.6 * U, r = (xb - xa) / 2, yc = -0.1 * U, yb = 0.45 * U;
  return `<path d="M ${xa} ${yb} L ${xa} ${yc} A ${r} ${r} 0 0 1 ${xb} ${yc} L ${xb} ${yb} Z" fill="#202327" stroke="#555b63" stroke-width="1.3"/>`
    + `<line x1="${xa + 2}" y1="${yb - 3}" x2="${xb - 2}" y2="${yb - 3}" stroke="#555b63" stroke-width="1"/>`;
};
DRAW.to220 = c => {
  const mid = c.lp[c.lp.length - 1].x * U / 2, w = 4.2 * U;
  return `<rect x="${mid - w / 2}" y="${-3.7 * U}" width="${w}" height="${1.3 * U}" rx="3" fill="#c3c7cd" stroke="#6b7078" stroke-width="1.2"/>`
    + `<circle cx="${mid}" cy="${-3.2 * U}" r="${0.32 * U}" fill="#2a2f36"/>`
    + `<rect x="${mid - w / 2}" y="${-2.4 * U}" width="${w}" height="${2.0 * U}" rx="2" fill="#1d1f23" stroke="#555b63" stroke-width="1.2"/>`;
};
DRAW.dip = c => {
  const sp = Math.max(...c.lp.map(p => p.x)) * U, half = c.lp.length / 2;
  const x0 = 0.32 * U, w = sp - 0.64 * U, y0 = -0.5 * U, h = (half - 1) * U + U;
  return `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="3" fill="#25272b" stroke="#6b6f76" stroke-width="1.3"/>`
    + `<path d="M ${sp / 2 - 0.3 * U} ${y0} A ${0.3 * U} ${0.3 * U} 0 0 0 ${sp / 2 + 0.3 * U} ${y0}" fill="#111" stroke="#6b6f76" stroke-width="1"/>`
    + `<circle cx="${x0 + 0.38 * U}" cy="${0.25 * U}" r="${0.12 * U}" fill="#6b6f76"/>`;
};
DRAW.header_m = c => c.lp.map(p => `<rect x="${p.x * U - U / 2}" y="${p.y * U - U / 2}" width="${U}" height="${U}" fill="#1b1c1f" stroke="#000" stroke-width="1"/>`
  + `<rect x="${p.x * U - 0.16 * U}" y="${p.y * U - 0.16 * U}" width="${0.32 * U}" height="${0.32 * U}" fill="#d9b44a" stroke="#7a5f14" stroke-width=".8"/>`).join('');
DRAW.header_f = c => c.lp.map(p => `<rect x="${p.x * U - U / 2}" y="${p.y * U - U / 2}" width="${U}" height="${U}" fill="#1b1c1f" stroke="#000" stroke-width="1"/>`
  + `<rect x="${p.x * U - 0.25 * U}" y="${p.y * U - 0.25 * U}" width="${0.5 * U}" height="${0.5 * U}" fill="#050506" stroke="#5a5f66" stroke-width="1"/>`).join('');
DRAW.terminal = c => {
  const p = +c.pr.pitch || 2, n = c.lp.length, x0 = -p * U / 2, w = n * p * U;
  let o = `<rect x="${x0}" y="${-1.7 * U}" width="${w}" height="${3.0 * U}" rx="3" fill="#2e6bb5" stroke="#173a66" stroke-width="1.3"/>`;
  c.lp.forEach(q => { o += `<circle cx="${q.x * U}" cy="${-0.5 * U}" r="${0.62 * U * Math.min(1, p / 2)}" fill="#cfd4da" stroke="#6b7078"/><line x1="${q.x * U - 6}" y1="${-0.5 * U}" x2="${q.x * U + 6}" y2="${-0.5 * U}" stroke="#4a4f57" stroke-width="2"/>`; });
  return o;
};
DRAW.button = c => {
  const xs = c.lp.map(p => p.x), ys = c.lp.map(p => p.y), cx = (Math.min(...xs) + Math.max(...xs)) / 2 * U, cy = (Math.min(...ys) + Math.max(...ys)) / 2 * U;
  const cap = BUTTON_COLORS[c.pr.color] || BUTTON_COLORS.black;
  return `<rect x="${cx - 1.25 * U}" y="${cy - 1.25 * U}" width="${2.5 * U}" height="${2.5 * U}" rx="3" fill="#4b4f55" stroke="#1d2024" stroke-width="1.3"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${0.85 * U}" fill="${cap}" stroke="rgba(0,0,0,.65)" stroke-width="1.4"/>`
    + `<circle cx="${cx - 0.25 * U}" cy="${cy - 0.28 * U}" r="${0.28 * U}" fill="#fff" fill-opacity=".22"/>`;
};
DRAW.pot = c => {
  const cx = c.lp[c.lp.length - 1].x * U / 2, cy = 2.4 * U, r = 1.75 * U;
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#35679a" stroke="#1b3652" stroke-width="1.5"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${r * .62}" fill="#cfd5dc" stroke="#6b7078"/><line x1="${cx}" y1="${cy - r * .5}" x2="${cx}" y2="${cy + r * .1}" stroke="#2a2f36" stroke-width="3" stroke-linecap="round"/>`;
};
DRAW.buzzer = c => {
  const cx = c.lp[c.lp.length - 1].x * U / 2, r = 2.3 * U;
  return `<circle cx="${cx}" cy="0" r="${r}" fill="#1c1d20" stroke="#000" stroke-width="1.5"/><circle cx="${cx}" cy="0" r="${0.35 * U}" fill="#3a3d42"/>`
    + `<text x="${cx - r * .62}" y="${-r * .4}" font-size="11" fill="#9aa1aa" font-family="${FONT}">+</text>`;
};
DRAW.crystal = c => {
  const s = c.lp[c.lp.length - 1].x * U, w = s + 2.2 * U;
  return `<rect x="${(s - w) / 2}" y="${-0.85 * U}" width="${w}" height="${1.7 * U}" rx="${0.85 * U}" fill="#cfd3d7" stroke="#80868d" stroke-width="1.3"/>`;
};
DRAW.slide = c => {
  const s = c.lp[c.lp.length - 1].x * U;
  return `<rect x="${-0.7 * U}" y="${-0.9 * U}" width="${s + 1.4 * U}" height="${1.8 * U}" rx="3" fill="#4a4e55" stroke="#1d2024" stroke-width="1.2"/>`
    + `<rect x="${s / 2 - 0.45 * U}" y="${-0.5 * U}" width="${0.9 * U}" height="${1.0 * U}" rx="2" fill="#dfe3e8"/>`;
};
DRAW.link = c => {
  const s = c.lp[c.lp.length - 1].x * U;
  return `<line x1="0" y1="0" x2="${s}" y2="0" stroke="#4d5662" stroke-width="7" stroke-linecap="round"/><line x1="0" y1="0" x2="${s}" y2="0" stroke="#aab4c0" stroke-width="3.5" stroke-linecap="round"/>`;
};
DRAW.module = c => {
  const ol = partOutline(c.def, c.lp, c.pr);
  let o = '';
  if (ol) {
    const op = c.def.ghost ? 0.35 : 0.94;
    o += `<rect x="${ol.x * U}" y="${ol.y * U}" width="${ol.w * U}" height="${ol.h * U}" rx="5" fill="${c.def.color || '#445'}" fill-opacity="${op}" stroke="${c.def.ghost ? '#7ad39a' : 'rgba(0,0,0,.55)'}" stroke-width="${c.def.ghost ? 1.6 : 1.4}"${c.def.ghost ? ' stroke-dasharray="7 5"' : ''}/>`;
    if (c.def.usb) {
      const cxm = (ol.x + ol.w / 2) * U, cym = (ol.y + ol.h / 2) * U, uw = 2.6 * U, ud = 1.5 * U;
      const r = {
        top: [cxm - uw / 2, ol.y * U - 3, uw, ud], bottom: [cxm - uw / 2, (ol.y + ol.h) * U - ud + 3, uw, ud],
        left: [ol.x * U - 3, cym - uw / 2, ud, uw], right: [(ol.x + ol.w) * U - ud + 3, cym - uw / 2, ud, uw],
      }[c.def.usb];
      if (r) o += `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="2" fill="#aeb4bc" stroke="#5a6068" stroke-width="1.2"/>`;
    }
  }
  c.lp.forEach((p, i) => {
    o += `<circle cx="${p.x * U}" cy="${p.y * U}" r="${0.27 * U}" fill="#d9b44a" stroke="#6e5513" stroke-width="1"/>`;
  });
  const p0 = c.lp[0];
  if (p0) o += `<rect x="${p0.x * U - 0.34 * U}" y="${p0.y * U - 0.34 * U}" width="${0.68 * U}" height="${0.68 * U}" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="1.4"/>`;
  return o;
};
const PIN_DOT_KINDS = new Set(['resistor', 'diode', 'led', 'rgbled', 'disc', 'film', 'electro', 'to92', 'to220', 'dip', 'button', 'pot', 'buzzer', 'crystal', 'slide', 'link']);

function partBodySvg(part, view, o = {}) {
  const def = DEFS[part.def];
  if (!def) return '';
  const lp = localPins(part, def), pr = propsOf(part, def);
  const ctx = { def, pr, lp, part };
  let inner = (DRAW[def.kind] || DRAW.module)(ctx);
  if (def.kind !== 'module' && (pr.bodyL > 0 || pr.bodyW > 0)) {          // length / width override: stretch the body, not the leads
    const sp = bodySpec(def, lp, pr), cx = sp.base.cx * U, cy = sp.base.cy * U;
    inner = `<g transform="translate(${f1(cx)},${f1(cy)}) scale(${f1(sp.L / sp.base.L * 1000) / 1000},${f1(sp.W / sp.base.W * 1000) / 1000}) translate(${f1(-cx)},${f1(-cy)})">${inner}</g>`;
  }
  if (PIN_DOT_KINDS.has(def.kind)) inner += lp.map(p => `<circle cx="${p.x * U}" cy="${p.y * U}" r="${0.21 * U}" fill="#dfe3e8" stroke="#6d737b" stroke-width="1"/>`).join('');
  const plugged = !!pr.plugged;
  const side = part.side === 'bottom' ? 'bottom' : 'top';
  const op = o.opacity != null ? o.opacity : (side !== view ? 0.22 : (plugged ? 0.6 : 1));
  const flip = side === 'bottom' ? ' scale(-1,1)' : '';
  return `<g data-part="${part.id}" transform="translate(${part.x * U},${part.y * U}) rotate(${(part.rot || 0) * 90})${flip}" opacity="${op}">${inner}</g>`;
}

/** Direction (local, axis-aligned) the label of a pin extends towards. */
function pinLabelDir(def, lp, p, ol) {
  const xs = new Set(lp.map(q => q.x)), ys = new Set(lp.map(q => q.y));
  const minX = Math.min(...xs), maxY = Math.max(...ys);
  const columnsLayout = xs.size <= 2 && ys.size > 2;      // e.g. Raspberry Pi 2x20 standing upright
  if (def.kind === 'header_m' || def.kind === 'header_f') {
    if (columnsLayout) return [p.x === minX ? -1 : 1, 0];
    return (ys.size > 1 && p.y === maxY) ? [0, 1] : [0, -1];
  }
  if (def.kind !== 'module') return [0, 1];
  const has = (dx, dy) => lp.some(q => q.x === p.x + dx && q.y === p.y + dy);
  const hn = has(1, 0) || has(-1, 0), vn = has(0, 1) || has(0, -1);
  const cx = ol ? ol.x + ol.w / 2 : p.x, cy = ol ? ol.y + ol.h / 2 : p.y;
  const vx = cx - p.x, vy = cy - p.y;
  const sgn = v => (v < 0 ? -1 : 1);
  if (hn && vn) {                                           // tight grid: put labels outside
    if (columnsLayout) return [p.x === minX ? -1 : 1, 0];
    return [0, vy === 0 ? -1 : -sgn(vy)];
  }
  if (hn) return [0, vy === 0 ? 1 : sgn(vy)];
  if (vn) return [vx === 0 ? 1 : sgn(vx), 0];
  return Math.abs(vx) >= Math.abs(vy) ? [vx === 0 ? 1 : sgn(vx), 0] : [0, sgn(vy)];
}

function partLabelsSvg(part, view, o, mapX) {
  const def = DEFS[part.def];
  if (!def) return '';
  const lp = localPins(part, def), pr = propsOf(part, def), ol = partOutline(def, lp, pr);
  const mirror = view === 'bottom';
  const customNames = part.pinNames && Object.keys(part.pinNames).length;
  const side = part.side === 'bottom' ? 'bottom' : 'top', sx = side === 'bottom' ? -1 : 1, onView = side === view;
  let s = '';
  const showPins = o.showPins && onView && (def.pinLabels || customNames);
  if (showPins) {
    const small = def.kind !== 'module' && def.kind !== 'header_m' && def.kind !== 'header_f';
    lp.forEach(p => {
      const [ldx, ldy] = pinLabelDir(def, lp, p, ol);
      const [dx, dy] = rotPt(ldx * sx, ldy, part.rot || 0);
      const [wx, wy] = rotPt(p.x * sx, p.y, part.rot || 0);
      const px = mapX((part.x + wx) * U), py = (part.y + wy) * U;
      const ddx = mirror ? -dx : dx;
      const txt = esc(String(p.n).length > 14 ? String(p.n).slice(0, 13) + '…' : p.n);
      if (small) {
        s += `<text x="${f1(px + ddx * 0.85 * U)}" y="${f1(py + dy * 0.85 * U + 3)}" font-size="8.5" text-anchor="middle" fill="#fff" ${halo} font-family="${FONT}">${txt}</text>`;
      } else if (dy !== 0) {
        s += `<text transform="translate(${f1(px + 3)},${f1(py + dy * 0.5 * U)}) rotate(${dy > 0 ? 90 : -90})" font-size="8.5" text-anchor="start" fill="#fff" ${halo} font-family="${FONT}">${txt}</text>`;
      } else {
        s += `<text x="${f1(px + ddx * 0.5 * U)}" y="${f1(py + 3)}" font-size="8.5" text-anchor="${ddx > 0 ? 'start' : 'end'}" fill="#fff" ${halo} font-family="${FONT}">${txt}</text>`;
      }
    });
  }
  if (o.showRefs) {
    const b = partBBox(part), w = (b.x1 - b.x0), h = (b.y1 - b.y0);
    const cx = mapX((b.x0 + b.x1) / 2 * U), cy = (b.y0 + b.y1) / 2 * U;
    const val = partValue(part);
    if (def.kind === 'module') {
      const name = def.name.length > 30 ? def.name.slice(0, 29) + '…' : def.name;
      if (w * h < 60 || Math.min(w, h) < 5) {            // small breakout: label above, keep the body for pin names
        s += `<text x="${f1(cx)}" y="${f1(b.y0 * U - 4)}" font-size="9.5" font-weight="600" text-anchor="middle" fill="#f4f7fb" ${halo} font-family="${FONT}">${esc(part.ref + ' ' + name)}</text>`;
      } else {
        s += `<text x="${f1(cx)}" y="${f1(cy - 4)}" font-size="13" font-weight="700" text-anchor="middle" fill="#fff" ${halo} font-family="${FONT}">${esc(part.ref)}</text>`
          + `<text x="${f1(cx)}" y="${f1(cy + 11)}" font-size="9.5" text-anchor="middle" fill="#dfe8f3" ${halo} font-family="${FONT}">${esc(name)}</text>`;
      }
    } else {
      const label = part.ref + (val && def.kind !== 'dip' && !['header_m', 'header_f', 'terminal', 'led'].includes(def.kind) ? ' ' + val : '');
      s += `<text x="${f1(cx)}" y="${f1(b.y0 * U - 4)}" font-size="9.5" font-weight="600" text-anchor="middle" fill="#f4f7fb" ${halo} font-family="${FONT}">${esc(label)}</text>`;
      if (def.kind === 'dip' && val) s += `<text x="${f1(cx)}" y="${f1(cy + 3)}" font-size="9" text-anchor="middle" fill="#d6dbe2" ${halo} font-family="${FONT}" ${h > w ? `transform="rotate(-90 ${f1(cx)} ${f1(cy)})"` : ''}>${esc(val)}</text>`;
    }
  }
  return onView ? s : `<g opacity=".5">${s}</g>`;
}

/** A wire is a polyline: start, optional bend points (`via`), end. */
const wirePath = w => [[w.x1, w.y1], ...(w.via || []), [w.x2, w.y2]];

function lineHoles(x1, y1, x2, y2) {
  const ax = Math.abs(x2 - x1), ay = Math.abs(y2 - y1), out = [];
  if (!(ax === 0 || ay === 0 || ax === ay)) return [[x1, y1], [x2, y2]];
  const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1), n = Math.max(ax, ay);
  for (let i = 0; i <= n; i++) out.push([x1 + dx * i, y1 + dy * i]);
  return out;
}

function wireSvg(w, view) {
  const path = wirePath(w);
  const d = path.map(([c, r], i) => (i ? 'L' : 'M') + c * U + ' ' + r * U).join(' ');
  const [c1, r1] = path[0], [c2, r2] = path[path.length - 1];
  const x1 = c1 * U, y1 = r1 * U, x2 = c2 * U, y2 = r2 * U;
  const bottomView = view === 'bottom';
  const hit = `<path data-wire="${w.id}" d="${d}" fill="none" stroke="transparent" stroke-width="${0.5 * U}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const stroke = (col, wd, extra = '') => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${wd}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
  if (w.kind === 'solder') {
    if (!bottomView) return `<g>${stroke('#cfd5db', 3, 'stroke-opacity=".4" stroke-dasharray="2 5"')}${hit}</g>`;
    let o = stroke('#6f777f', 0.52 * U) + stroke('url(#spSolderLine)', 0.4 * U);
    for (let i = 0; i < path.length - 1; i++) {
      lineHoles(path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]).forEach(([c, r]) => { o += `<circle cx="${c * U}" cy="${r * U}" r="${0.34 * U}" fill="url(#spSolder)" stroke="#6f777f" stroke-width="1"/>`; });
    }
    return `<g>${o}${hit}</g>`;
  }
  const col = WIRE_COLORS[w.color] || w.color || '#e5393c';
  const solid = (w.side === 'top') !== bottomView;     // top wire on top view, bottom wire on bottom view
  if (solid) {
    return `<g>${stroke('rgba(0,0,0,.55)', 0.34 * U)}${stroke(col, 0.24 * U)}`
      + `<circle cx="${x1}" cy="${y1}" r="${0.2 * U}" fill="#dde1e6" stroke="rgba(0,0,0,.6)"/><circle cx="${x2}" cy="${y2}" r="${0.2 * U}" fill="#dde1e6" stroke="rgba(0,0,0,.6)"/>${hit}</g>`;
  }
  let ends = '';
  if (bottomView) ends = `<circle cx="${x1}" cy="${y1}" r="${0.34 * U}" fill="url(#spSolder)" stroke="#6f777f"/><circle cx="${x2}" cy="${y2}" r="${0.34 * U}" fill="url(#spSolder)" stroke="#6f777f"/>`;
  return `<g>${stroke(col, 3, 'stroke-opacity=".28" stroke-dasharray="6 5"')}${ends}${hit}</g>`;
}

function boardLayer(P, view, o) {
  const B = P.board, S = BOARD_STYLES[B.color] || BOARD_STYLES.green, W = (B.cols - 1) * U, H = (B.rows - 1) * U;
  const bottom = view === 'bottom';
  let s = `<rect x="${-0.9 * U}" y="${-0.9 * U}" width="${W + 1.8 * U}" height="${H + 1.8 * U}" rx="7" fill="${S.board}" stroke="${S.edge}" stroke-width="2.5"/>`;
  const x0 = -0.5 * U, y0 = -0.5 * U, bw = B.cols * U, bh = B.rows * U;
  const cutKeys = (B.cuts || []);
  if (B.type === 'perf') {
    s += `<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" fill="url(#spPad)" opacity="${bottom ? 1 : 0.9}"/>`;
  } else {
    const alpha = bottom ? 1 : (o.showTracks ? 0.2 : 0);
    if (alpha > 0) {
      let strips = '';
      if (B.type === 'vero_h') for (let r = 0; r < B.rows; r++) strips += `<rect x="${-0.8 * U}" y="${r * U - 0.36 * U}" width="${W + 1.6 * U}" height="${0.72 * U}" rx="3"/>`;
      else if (B.type === 'vero_v') for (let c = 0; c < B.cols; c++) strips += `<rect x="${c * U - 0.36 * U}" y="${-0.8 * U}" width="${0.72 * U}" height="${H + 1.6 * U}" rx="3"/>`;
      else for (let r = 0; r < B.rows; r++) for (let c0 = 0; c0 < B.cols; c0 += 3) {
        const c1 = Math.min(c0 + 2, B.cols - 1);
        strips += `<rect x="${c0 * U - 0.44 * U}" y="${r * U - 0.42 * U}" width="${(c1 - c0) * U + 0.88 * U}" height="${0.84 * U}" rx="${0.4 * U}"/>`;
      }
      s += `<g fill="${S.copper}" opacity="${alpha}">${strips}</g>`;
      if (bottom) s += `<g fill="#fff" opacity=".07">${strips}</g>`;
    }
    cutKeys.forEach(k => {
      const [c, r] = k.split(',').map(Number);
      if (c >= 0 && r >= 0 && c < B.cols && r < B.rows) s += `<circle cx="${c * U}" cy="${r * U}" r="${0.5 * U}" fill="${S.cutFill}"/>`;
    });
    s += `<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" fill="url(#spHole)"/>`;
  }
  cutKeys.forEach(k => {
    const [c, r] = k.split(',').map(Number);
    if (c >= 0 && r >= 0 && c < B.cols && r < B.rows) {
      s += `<circle cx="${c * U}" cy="${r * U}" r="${0.44 * U}" fill="none" stroke="#ff5a4f" stroke-width="2" stroke-dasharray="3 3"/>`;
      s += `<circle cx="${c * U}" cy="${r * U}" r="${0.17 * U}" fill="#0b0d10"/>`;
    }
  });
  return s;
}

function sceneDefs(P, view, o) {
  const B = P.board, S = BOARD_STYLES[B.color] || BOARD_STYLES.green;
  return `<defs>
<pattern id="spHole" patternUnits="userSpaceOnUse" x="${-0.5 * U}" y="${-0.5 * U}" width="${U}" height="${U}"><circle cx="${U / 2}" cy="${U / 2}" r="${0.17 * U}" fill="#0b0d10"/><circle cx="${U / 2}" cy="${U / 2}" r="${0.26 * U}" fill="none" stroke="rgba(255,255,255,.1)"/></pattern>
<pattern id="spPad" patternUnits="userSpaceOnUse" x="${-0.5 * U}" y="${-0.5 * U}" width="${U}" height="${U}"><circle cx="${U / 2}" cy="${U / 2}" r="${0.42 * U}" fill="${S.copper}"/><circle cx="${U / 2}" cy="${U / 2}" r="${0.42 * U}" fill="none" stroke="rgba(0,0,0,.25)"/><circle cx="${U / 2}" cy="${U / 2}" r="${0.17 * U}" fill="#0b0d10"/></pattern>
<radialGradient id="spSolder" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#cdd3d9"/><stop offset="1" stop-color="#7d858d"/></radialGradient>
<linearGradient id="spSolderLine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef1f4"/><stop offset="1" stop-color="#9aa2aa"/></linearGradient>
</defs>`;
}

function renderScene(P, view, o = {}) {
  const B = P.board, W = (B.cols - 1) * U, H = (B.rows - 1) * U, mirror = view === 'bottom';
  const mapX = x => (mirror ? W - x : x);
  let base = boardLayer(P, view, o);
  const bottomItems = P.wires.filter(w => w.kind === 'solder' || w.side !== 'top');
  const topItems = P.wires.filter(w => w.kind !== 'solder' && w.side === 'top');
  const zOrder = p => { const d = DEFS[p.def]; return ((p.side === 'bottom' ? 'bottom' : 'top') === view ? 10 : 0) + (!d ? 1 : (d.kind === 'header_f' || d.kind === 'header_m') ? 0 : d.kind === 'module' ? 2 : 1); };
  const ordered = P.parts.slice().sort((a, b) => zOrder(a) - zOrder(b));   // sockets under components under modules
  const parts = ordered.map(p => partBodySvg(p, view)).join('');
  // Solder joints show on the face opposite to the part; plugged modules are not soldered.
  let joints = '';
  P.parts.forEach(p => {
    if ((p.side === 'bottom' ? 'bottom' : 'top') === view || (p.props && p.props.plugged)) return;
    worldPins(p).forEach(pn => {
      if (pn.c < 0 || pn.r < 0 || pn.c >= B.cols || pn.r >= B.rows) return;
      joints += `<circle data-part="${p.id}" cx="${pn.c * U}" cy="${pn.r * U}" r="${0.4 * U}" fill="url(#spSolder)" stroke="#6f777f" stroke-width="1"/>`;
    });
  });
  if (!mirror) base += bottomItems.map(w => wireSvg(w, view)).join('') + parts + topItems.map(w => wireSvg(w, view)).join('') + joints;
  else base += parts + topItems.map(w => wireSvg(w, view)).join('') + bottomItems.map(w => wireSvg(w, view)).join('') + joints;

  // labels (never mirrored)
  let labels = '';
  const fs = B.cols > 45 ? 7.5 : 9;
  for (let c = 0; c < B.cols; c++) {
    const t = `<text x="${f1(mapX(c * U))}" y="`;
    labels += `${t}${-1.25 * U}" font-size="${fs}" text-anchor="middle" fill="#9fb0c3" font-family="${FONT}">${c + 1}</text>`;
    labels += `${t}${H + 1.55 * U}" font-size="${fs}" text-anchor="middle" fill="#9fb0c3" font-family="${FONT}">${c + 1}</text>`;
  }
  for (let r = 0; r < B.rows; r++) {
    labels += `<text x="${-1.35 * U}" y="${r * U + 3.5}" font-size="${fs}" text-anchor="middle" fill="#9fb0c3" font-family="${FONT}">${rowLetters(r)}</text>`;
    labels += `<text x="${W + 1.35 * U}" y="${r * U + 3.5}" font-size="${fs}" text-anchor="middle" fill="#9fb0c3" font-family="${FONT}">${rowLetters(r)}</text>`;
  }
  ordered.forEach(p => { labels += partLabelsSvg(p, view, o, mapX); });
  for (const k in (P.labels || {})) {
    const [c, r] = k.split(',').map(Number), t = P.labels[k];
    if (!t || c < 0 || r < 0 || c >= B.cols || r >= B.rows) continue;
    const px = mapX(c * U), py = r * U, w = Math.max(24, String(t).length * 6.4 + 12), lift = (c % 2) * 19;
    labels += `<g><rect x="${f1(px + 6)}" y="${f1(py - 25 - lift)}" width="${f1(w)}" height="16" rx="8" fill="#18b6c9" stroke="#0b5560"/><text x="${f1(px + 6 + w / 2)}" y="${f1(py - 13.5 - lift)}" font-size="9.5" font-weight="700" text-anchor="middle" fill="#04262b" font-family="${FONT}">${esc(t)}</text><circle cx="${f1(px)}" cy="${py}" r="${0.46 * U}" fill="none" stroke="#18b6c9" stroke-width="2"/></g>`;
  }
  return { w: W + 2 * OFF, h: H + 2 * OFF, W, H, mirror, mapX, defs: sceneDefs(P, view, o), base, labels };
}

function sceneToSvg(P, view, o = {}) {
  const sc = renderScene(P, view, o);
  const tf = `translate(${OFF + (sc.mirror ? sc.W : 0)},${OFF}) scale(${sc.mirror ? -1 : 1},1)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sc.w} ${sc.h}" width="${sc.w}" height="${sc.h}">`
    + `<rect width="100%" height="100%" fill="#10151c"/>${sc.defs}<g transform="${tf}">${sc.base}</g><g transform="translate(${OFF},${OFF})">${sc.labels}</g></svg>`;
}

/* ------------------------------------------------------- project */
function newProject(name = 'Untitled project') {
  return {
    app: 'SolderPlan', version: 1, name,
    board: { type: 'perf', cols: 30, rows: 20, color: 'green', cuts: [] },
    parts: [], wires: [], labels: {}, customParts: [], notes: '', nextId: 1,
  };
}
function nextRef(P, prefix) {
  const used = new Set(P.parts.map(p => p.ref));
  let n = 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}
function makeId(P) { return P.nextId++; }

if (typeof module !== 'undefined') {
  module.exports = { BOARD_STYLES, WIRE_COLORS, LED_COLORS, propsOf, wirePath, lineHoles, bodySpec, partOutline, BUTTON_COLORS, U, OFF, analyze, worldPins, localPins, partBBox, renderScene, sceneToSvg, newProject, nextRef, parseOhms, resistorBands, holeName, rotPt, partValue, setDefs: d => { DEFS = d; } };
}
