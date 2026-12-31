'use strict';
/* =====================================================================
   SolderPlan front-end.  Depends on core.js (geometry, nets, rendering).
   ===================================================================== */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const S = {
  project: newProject(),
  lib: { parts: [] },
  custom: [],
  an: null,
  undo: [], redo: [],
  dirty: false,
  ui: {
    tool: 'select', placeId: null, placeRot: 0, view: 'top',
    showTracks: true, showPins: true, showRefs: true,
    wireColor: 'red', wireSide: 'top', pending: null, check: null, checkData: null, checkFocus: null, ortho: false, mode3d: false, extra: [], marquee: null,
    sel: null, hlRoot: null, hover: null, tab: 'board', netFilter: '',
  },
  V: { x: 20, y: 20, z: 1 },
  drag: null, space: false, editingCustom: null,
};

const cv = $('#cv');

/* ---------------------------------------------------------------- utils */
async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch (e) { /* ignore */ }
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('json') ? res.json() : res;
}
const jsonOpts = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

let toastTimer = null;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast ' + kind; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}
function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fileSafe = s => (s || 'project').replace(/[^\w.-]+/g, '_');
const P = () => S.project;
const partById = id => P().parts.find(p => p.id === id);
const wireById = id => P().wires.find(w => w.id === id);

function rebuildDefs() {
  const d = {};
  S.lib.parts.forEach(p => { d[p.id] = p; });
  S.custom.forEach(p => { d[p.id] = p; });
  (P().customParts || []).forEach(p => { d[p.id] = p; });
  DEFS = d;
}
function ensureCustom(def) {
  if (!def.custom) return;
  const list = P().customParts || (P().customParts = []);
  const i = list.findIndex(x => x.id === def.id);
  if (i >= 0) list[i] = def; else list.push(def);
}

/* ------------------------------------------------------------- history */
function snap() {
  S.undo.push(JSON.stringify(P()));
  if (S.undo.length > 120) S.undo.shift();
  S.redo = [];
  S.dirty = true;
}
function restore(json) {
  if (S.ui.mode3d) exit3D();
  S.project = JSON.parse(json);
  rebuildDefs();
  S.ui.sel = null; S.ui.extra = []; S.ui.hlRoot = null; S.ui.pending = null;
  S.dirty = true;
  refresh();
}
function undo() { if (!S.undo.length) return; S.redo.push(JSON.stringify(P())); restore(S.undo.pop()); }
function redo() { if (!S.redo.length) return; S.undo.push(JSON.stringify(P())); restore(S.redo.pop()); }

/* ------------------------------------------------------------ refresh */
let saveTimer = null;
function refresh(full = true) {
  S.an = analyze(P());
  S.ui.checkData = S.ui.check ? S.an.explain(S.ui.check.c, S.ui.check.r) : null;
  if (S.ui.check && !S.ui.checkData) S.ui.check = null;
  drawCanvas();
  drawOverlay();
  if (full) renderPanels();
  $('#projName').value = P().name;
  $('#dirtyDot').hidden = !S.dirty;
  $('#btnUndo').disabled = !S.undo.length;
  $('#btnRedo').disabled = !S.redo.length;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem('solderplan.autosave', JSON.stringify(P())); } catch (e) { /* storage full or blocked */ } }, 700);
}

function sceneOpts() { return { showTracks: S.ui.showTracks, showPins: S.ui.showPins, showRefs: S.ui.showRefs }; }
let SC = null;
function drawCanvas() {
  SC = renderScene(P(), S.ui.view, sceneOpts());
  $('#gDefs').innerHTML = SC.defs;
  $('#gBase').innerHTML = SC.base;
  $('#gLabels').innerHTML = SC.labels;
  $('#gMirror').setAttribute('transform', `translate(${OFF + (SC.mirror ? SC.W : 0)},${OFF}) scale(${SC.mirror ? -1 : 1},1)`);
  $('#gLabels').setAttribute('transform', `translate(${OFF},${OFF})`);
  $('#viewBadge').textContent = S.ui.view === 'top' ? 'Component side' : 'Solder side (mirrored)';
  $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === S.ui.view));
}
function applyView() { $('#world').setAttribute('transform', `translate(${S.V.x},${S.V.y}) scale(${S.V.z})`); }
function fitView() {
  const r = cv.getBoundingClientRect();
  if (!SC || !r.width) return;
  const z = Math.min(r.width / SC.w, r.height / SC.h) * 0.97;
  S.V.z = clamp(z, 0.15, 3);
  S.V.x = (r.width - SC.w * S.V.z) / 2;
  S.V.y = (r.height - SC.h * S.V.z) / 2;
  applyView();
}
function zoomAt(mx, my, f) {
  const nz = clamp(S.V.z * f, 0.15, 5);
  S.V.x = mx - (mx - S.V.x) * (nz / S.V.z);
  S.V.y = my - (my - S.V.y) * (nz / S.V.z);
  S.V.z = nz; applyView();
}

/* ------------------------------------------------------ coordinates */
function evHole(e) {
  const r = cv.getBoundingClientRect();
  let x = (e.clientX - r.left - S.V.x) / S.V.z - OFF;
  const y = (e.clientY - r.top - S.V.y) / S.V.z - OFF;
  if (S.ui.view === 'bottom' && SC) x = SC.W - x;
  return { c: Math.round(x / U), r: Math.round(y / U), px: x, py: y };
}
const inBoard = (c, r) => c >= 0 && r >= 0 && c < P().board.cols && r < P().board.rows;

/* -------------------------------------------------------- multi-select */
const keyOf = i => i.type + ':' + i.id;
/** Every selected part / wire: the primary selection plus any shift-selected extras. */
function selItems() {
  const out = [], s = S.ui.sel;
  const add = i => { if (!out.some(o => keyOf(o) === keyOf(i))) out.push({ type: i.type, id: i.id }); };
  if (s && (s.type === 'part' || s.type === 'wire')) add(s);
  (S.ui.extra || []).forEach(add);
  return out.filter(i => (i.type === 'part' ? partById(i.id) : wireById(i.id)));
}
function setMulti(items) {
  S.ui.sel = items[0] || null; S.ui.extra = items.slice(1); S.ui.hlRoot = null;
  if (items.length) setTab('sel');
  drawOverlay(); renderPanels();
}
function toggleInSel(item) {
  const cur = selItems(), i = cur.findIndex(x => keyOf(x) === keyOf(item));
  if (i >= 0) cur.splice(i, 1); else cur.push(item);
  setMulti(cur);
}

/* ------------------------------------------------- check connections */
const KIND_COLOR = { pin: '#2456d8', wire: '#6b7886', solder: '#8a949f', label: '#18b6c9' };
function setCheck(c, r) {
  S.ui.check = { c, r }; S.ui.checkFocus = null;
  S.ui.checkData = S.an.explain(c, r);
  S.ui.hlRoot = S.an.rootAt(c, r);
  setTab('conn');
  drawOverlay(); renderConnPane();
}
/** Name tags next to every connected point. Drawn outside the mirrored layer so the text stays readable on the solder side. */
function drawTags() {
  const g = $('#gTags'), d = S.ui.checkData;
  if (!d || !S.ui.check || !SC) { g.innerHTML = ''; return; }
  const byHole = new Map();
  d.points.forEach((p, i) => { const k = p.c + ',' + p.r; if (!byHole.has(k)) byHole.set(k, { c: p.c, r: p.r, labels: [], kind: p.kind, i }); const e = byHole.get(k); if (!e.labels.includes(p.label)) e.labels.push(p.label); if (p.kind === 'pin') e.kind = 'pin'; });
  let out = '', n = 0;
  g.setAttribute('transform', `translate(${OFF},${OFF})`);
  byHole.forEach(e => {
    if (n++ > 90) return;
    const txt = e.labels.slice(0, 3).join(', ') + (e.labels.length > 3 ? ` +${e.labels.length - 3}` : '');
    const x = SC.mapX(e.c * U), y = e.r * U, w = Math.max(24, txt.length * 6.1 + 12), lift = (e.c + e.r) % 2 ? 24 : 40;
    const col = KIND_COLOR[e.kind] || '#6b7886';
    out += `<g><circle cx="${x}" cy="${y}" r="${0.2 * U}" fill="${col}" stroke="#fff" stroke-width="1.5"/>`
      + `<rect x="${x + 5}" y="${y - lift}" width="${w}" height="15" rx="7.5" fill="${col}" stroke="rgba(0,0,0,.45)"/>`
      + `<text x="${x + 5 + w / 2}" y="${y - lift + 10.8}" font-size="9.5" font-weight="600" text-anchor="middle" fill="#fff" font-family="${FONT}">${esc(txt)}</text></g>`;
  });
  g.innerHTML = out;
}
function stepFocus(dir) {
  const d = S.ui.checkData; if (!d || !d.points.length) return;
  const idx = S.ui.checkFocus ? S.ui.checkFocus.i : (dir > 0 ? -1 : 0);
  S.ui.checkFocus = { i: (idx + dir + d.points.length) % d.points.length };
  drawOverlay(); renderConnPane();
}
function renderConnPane() {
  const el = $('#pane-conn'), d = S.ui.checkData;
  if (!S.ui.check || !d) {
    el.innerHTML = `<p class="empty"><b>Check connections.</b><br>Press <kbd>C</kbd> or pick <b>Check connections</b> in the toolbar, then click any hole or pin. Everything electrically joined to it lights up, and each point is listed here with the route that links it.</p>
      <p class="empty">${S.ui.tool === 'check' ? 'Ready: click a point on the board.' : '<button data-act="cnstart" class="primary">Start checking</button>'}</p>`;
    return;
  }
  const here = d.points.filter(p => p.steps === 0), others = d.points.filter(p => p.steps > 0);
  const netName = d.net ? d.net.name : '(no net)';
  const row = p => { const i = d.points.indexOf(p), on = S.ui.checkFocus && S.ui.checkFocus.i === i; return `<div class="cn-row${on ? ' on' : ''}" data-i="${i}" title="${esc(p.via.join(' → ') || 'same hole')}">
      <span class="dot" style="background:${KIND_COLOR[p.kind] || '#6b7886'}"></span><span><span class="nm">${esc(p.label)}</span><span class="where">${holeName(p.c, p.r)}</span></span>
      <span class="via">${p.steps === 0 ? 'same hole' : 'via ' + esc(p.via.join(' → '))}</span></div>`; };
  el.innerHTML = `<div class="cn-sum"><b class="mono">${d.hole}</b> is on net <b>${esc(netName)}</b><br>
      <span class="muted">${d.holeCount} hole${d.holeCount === 1 ? '' : 's'} joined · ${others.length} other point${others.length === 1 ? '' : 's'}</span></div>
    <div class="row" style="margin-bottom:8px"><button data-act="cnprev">◀ Previous</button><button data-act="cnnext">Next ▶</button><button data-act="cndone">Done</button></div>
    ${here.length ? `<h3>At this hole</h3>${here.map(row).join('')}` : ''}
    <h3>Connected to it</h3>
    ${others.length ? others.map(row).join('') : `<p class="empty"><b>Nothing else is connected.</b><br>${d.holeCount === 1 ? 'This hole is isolated: no strip, wire or solder joins it to another hole.' : 'It shares copper with other holes, but no pin or wire end sits on them.'}</p>`}
    <p class="muted">Click a row to trace its route on the board. Click another hole to check a different point.</p>`;
}
$('#pane-conn').addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (btn) {
    const a = btn.dataset.act;
    if (a === 'cnstart') setTool('check'); else if (a === 'cnnext') stepFocus(1); else if (a === 'cnprev') stepFocus(-1); else if (a === 'cndone') setTool('select');
    return;
  }
  const row = e.target.closest('.cn-row');
  if (row) { const i = +row.dataset.i; S.ui.checkFocus = S.ui.checkFocus && S.ui.checkFocus.i === i ? null : { i }; drawOverlay(); renderConnPane(); }
});

/* ------------------------------------------------------ wire routing */
const pathD = pts => pts.map(([c, r], i) => (i ? 'L' : 'M') + c * U + ' ' + r * U).join(' ');
/** Points to append when going from `a` to hole `h`. With right-angle routing on, an off-axis move gets an elbow. */
function routeTo(a, h) {
  const dc = h.c - a[0], dr = h.r - a[1];
  if (S.ui.ortho && dc !== 0 && dr !== 0 && Math.abs(dc) !== Math.abs(dr)) return [[h.c, a[1]], [h.c, h.r]];
  return [[h.c, h.r]];
}
function lockPoint(h) {
  const pts = S.ui.pending.pts, last = pts[pts.length - 1];
  if (last[0] === h.c && last[1] === h.r) return;
  routeTo(last, h).forEach(p => pts.push(p));
  drawOverlay();
}
function finishWire(h) {
  const kind = S.ui.tool === 'solder' ? 'solder' : 'wire';
  const pts = S.ui.pending.pts;
  const last = pts[pts.length - 1];
  if (last[0] !== h.c || last[1] !== h.r) routeTo(last, h).forEach(p => pts.push(p));
  S.ui.pending = null;
  const clean = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  if (clean.length < 2) { drawOverlay(); return; }
  addWire(kind, clean[0][0], clean[0][1], clean[clean.length - 1][0], clean[clean.length - 1][1], clean.slice(1, -1));
}

/* ---------------------------------------------------------- overlay */
function drawOverlay() {
  const ui = S.ui, an = S.an;
  let o = '';
  if (ui.hlRoot != null && an) {
    an.holesOfRoot(ui.hlRoot).forEach(([c, r]) => {
      o += `<circle cx="${c * U}" cy="${r * U}" r="${0.46 * U}" fill="rgba(24,182,201,.22)" stroke="#18b6c9" stroke-width="1.6"/>`;
    });
  }
  if (ui.tool === 'check' && ui.hover && inBoard(ui.hover.c, ui.hover.r) && an) {          // preview the net under the pointer
    const hr = an.rootAt(ui.hover.c, ui.hover.r);
    if (hr !== ui.hlRoot) an.holesOfRoot(hr).forEach(([c, r]) => { o += `<circle cx="${c * U}" cy="${r * U}" r="${0.36 * U}" fill="rgba(255,255,255,.08)" stroke="rgba(255,255,255,.5)" stroke-width="1.2"/>`; });
  }
  if (ui.check && ui.checkData) {
    o += `<circle cx="${ui.check.c * U}" cy="${ui.check.r * U}" r="${0.62 * U}" fill="none" stroke="#ffb84d" stroke-width="3"/>`;
    const f = ui.checkFocus && ui.checkData.points[ui.checkFocus.i];
    if (f) {
      o += `<path d="${pathD(f.holes)}" fill="none" stroke="#ffb84d" stroke-width="${0.3 * U}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity=".9" stroke-dasharray="3 7"/>`;
      o += `<circle cx="${f.c * U}" cy="${f.r * U}" r="${0.62 * U}" fill="rgba(255,184,77,.25)" stroke="#ffb84d" stroke-width="3"/>`;
    }
  }
  const sel = ui.sel;
  selItems().forEach(it => {
    if (it.type === 'part') {
      const b = partBBox(partById(it.id));
      o += `<rect x="${b.x0 * U}" y="${b.y0 * U}" width="${(b.x1 - b.x0) * U}" height="${(b.y1 - b.y0) * U}" rx="5" fill="rgba(36,86,216,.10)" stroke="#6f9bff" stroke-width="2" stroke-dasharray="6 4"/>`;
    } else {
      o += `<path d="${pathD(wirePath(wireById(it.id)))}" fill="none" stroke="#6f9bff" stroke-opacity=".6" stroke-width="${0.7 * U}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  });
  if (sel && sel.type === 'hole') o += `<circle cx="${sel.c * U}" cy="${sel.r * U}" r="${0.55 * U}" fill="none" stroke="#6f9bff" stroke-width="2.2"/>`;
  if (ui.marquee) { const m = ui.marquee; o += `<rect x="${Math.min(m.x0, m.x1)}" y="${Math.min(m.y0, m.y1)}" width="${Math.abs(m.x1 - m.x0)}" height="${Math.abs(m.y1 - m.y0)}" fill="rgba(111,155,255,.12)" stroke="#9bb8ff" stroke-width="1.5" stroke-dasharray="5 4"/>`; }
  const h = ui.hover;
  if (h && inBoard(h.c, h.r)) {
    if (ui.tool === 'place' && ui.placeId) {
      const def = DEFS[ui.placeId];
      if (def) {
        const ghost = { id: 0, def: def.id, x: h.c, y: h.r, rot: ui.placeRot, side: placeSide(), ref: '', props: Object.assign({}, def.defaults || {}) };
        o += partBodySvg(ghost, ui.view, { opacity: 0.72 });
        const b = partBBox(ghost);
        o += `<rect x="${b.x0 * U}" y="${b.y0 * U}" width="${(b.x1 - b.x0) * U}" height="${(b.y1 - b.y0) * U}" rx="5" fill="none" stroke="#9bb8ff" stroke-width="1.5" stroke-dasharray="4 4"/>`;
      }
    } else {
      o += `<circle cx="${h.c * U}" cy="${h.r * U}" r="${0.4 * U}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.5"/>`;
    }
  }
  if (ui.pending) {
    const col = ui.tool === 'solder' ? '#cfd5db' : (WIRE_COLORS[ui.wireColor] || '#e5393c');
    const pts = ui.pending.pts.slice();
    const a = pts[pts.length - 1];
    o += pts.map(([c, r]) => `<circle cx="${c * U}" cy="${r * U}" r="${0.2 * U}" fill="${col}" stroke="#fff" stroke-width="1.5"/>`).join('');
    o += `<circle cx="${pts[0][0] * U}" cy="${pts[0][1] * U}" r="${0.42 * U}" fill="none" stroke="${col}" stroke-width="2.4"/>`;
    if (pts.length > 1) o += `<path d="${pathD(pts)}" fill="none" stroke="${col}" stroke-width="${0.24 * U}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (h && inBoard(h.c, h.r)) o += `<path d="${pathD([a, ...routeTo(a, h)])}" fill="none" stroke="${col}" stroke-width="${0.24 * U}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity=".7" stroke-dasharray="8 6"/>`;
  }
  $('#gOver').innerHTML = o;
  drawTags();
  // draggable wire end handles live outside the pointer-events:none layer
  let hs = '';
  if (sel && sel.type === 'wire' && ui.tool === 'select' && !(ui.extra || []).length) {
    const w = wireById(sel.id);
    if (w) {
      const mx = x => (SC && SC.mirror ? SC.W - x : x);
      [['1', w.x1, w.y1], ['2', w.x2, w.y2]].forEach(([k, c, r]) => {
        hs += `<circle data-handle="${k}" cx="${OFF + mx(c * U)}" cy="${OFF + r * U}" r="9" fill="#fff" stroke="#2456d8" stroke-width="3" style="cursor:grab"/>`;
      });
      (w.via || []).forEach(([c, r], i) => {
        hs += `<circle data-handle="v${i}" cx="${OFF + mx(c * U)}" cy="${OFF + r * U}" r="7" fill="#ffb84d" stroke="#7a4a00" stroke-width="2.5" style="cursor:grab"><title>Bend: drag to move, double-click to remove</title></circle>`;
      });
    }
  }
  $('#gHandles').innerHTML = hs;
}

/* ------------------------------------------------------------- tools */
const HINTS = {
  select: 'Click a part, wire or hole. Drag a part to move it. Drag empty space to pan.',
  place: 'Click the board to place. R rotates, Esc stops placing. On a perfboard, parts go on the side you are viewing (F flips).',
  wire: 'Click a start hole, click to lock each bend while you move around, then double-click the hole where the wire ends. Backspace undoes a bend, Esc cancels.',
  solder: 'Click a start hole, click to lock bends, double-click to finish. Straight and 45° runs join every hole in between.',
  cut: 'Click a hole to cut the strip there (strip boards only). Click again to restore.',
  label: 'Click a hole to name its net. Leave the name empty to remove it.',
  erase: 'Click a part, wire, label or cut to delete it.',
  check: 'Click any hole or pin to see everything connected to it. Click a row in the Connect tab to trace its route. Esc leaves this mode.',
};
function setTool(t) {
  if (S.ui.mode3d) exit3D();
  if (S.ui.tool === 'check' && t !== 'check') { S.ui.check = null; S.ui.checkData = null; S.ui.checkFocus = null; S.ui.hlRoot = null; $('#gTags').innerHTML = ''; renderConnPane(); }
  S.ui.tool = t; S.ui.pending = null;
  if (t === 'check') setTab('conn');
  if (t !== 'place') S.ui.placeId = null;
  $$('#toolSeg button').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $$('#libTree .item').forEach(b => b.classList.toggle('on', t === 'place' && b.dataset.id === S.ui.placeId));
  cv.setAttribute('class', 't-' + t + (S.drag && S.drag.type === 'pan' ? ' panning' : ''));
  $('#wireOpts').style.display = (t === 'wire' || t === 'solder') ? 'flex' : 'none';
  $('#stHint').textContent = HINTS[t] || '';
  drawOverlay();
}
function startPlace(id) {
  if (S.ui.mode3d) exit3D();
  S.ui.placeId = id; S.ui.placeRot = 0;
  setTool('place');
  $$('#libTree .item').forEach(b => b.classList.toggle('on', b.dataset.id === id));
  $('#stHint').textContent = `${DEFS[id].name}: ${HINTS.place}`;
}

function select(sel) {
  S.ui.sel = sel; S.ui.extra = [];
  if (sel && sel.type === 'hole') S.ui.hlRoot = S.an.rootAt(sel.c, sel.r);
  else if (sel && sel.type === 'net') S.ui.hlRoot = sel.root;
  else if (sel && sel.type === 'part') {
    const p = partById(sel.id);
    const pn = p ? worldPins(p)[0] : null;
    S.ui.hlRoot = pn ? S.an.rootAt(pn.c, pn.r) : null;
  } else S.ui.hlRoot = null;
  if (sel && sel.type !== 'net') setTab('sel');
  drawOverlay(); renderPanels();
}
function clearSel() { S.ui.sel = null; S.ui.extra = []; S.ui.hlRoot = null; drawOverlay(); renderPanels(); }

/* ---------------------------------------------------------- mutations */
/** On a perfboard, whichever face you are looking at is the face a new part goes on. */
function placeSide() { return S.ui.view === 'bottom' && P().board.type === 'perf' ? 'bottom' : 'top'; }
function placePart(defId, c, r, rot) {
  const def = DEFS[defId];
  if (S.ui.view === 'bottom' && P().board.type !== 'perf') toast('Strip boards only take parts on the component side, so this one went on top.', 'err');
  snap();
  const p = { id: makeId(P()), def: defId, x: c, y: r, rot, side: placeSide(), ref: nextRef(P(), def.prefix || 'U'), props: Object.assign({}, def.defaults || {}), pinNames: {} };
  P().parts.push(p);
  ensureCustom(def);
  refresh();
  return p;
}
function addWire(kind, c1, r1, c2, r2, via = []) {
  snap();
  const w = { id: makeId(P()), kind, side: kind === 'solder' ? 'bottom' : S.ui.wireSide, color: S.ui.wireColor, x1: c1, y1: r1, x2: c2, y2: r2, via };
  P().wires.push(w);
  refresh();
  return w;
}
function deleteSelection() {
  const items = selItems();
  if (!items.length) return;
  snap();
  const pid = new Set(items.filter(i => i.type === 'part').map(i => i.id)), wid = new Set(items.filter(i => i.type === 'wire').map(i => i.id));
  P().parts = P().parts.filter(p => !pid.has(p.id));
  P().wires = P().wires.filter(w => !wid.has(w.id));
  S.ui.sel = null; S.ui.extra = []; S.ui.hlRoot = null;
  refresh();
}
function rotateSelected(dir) {
  const parts = selItems().filter(i => i.type === 'part').map(i => partById(i.id));
  if (!parts.length) return;
  snap();
  parts.forEach(p => { p.rot = (((p.rot || 0) + dir) % 4 + 4) % 4; });
  refresh();
}
function nudge(dx, dy) {
  const items = selItems();
  if (!items.length) return;
  snap();
  items.forEach(it => {
    if (it.type === 'part') { const p = partById(it.id); p.x += dx; p.y += dy; }
    else { const w = wireById(it.id); w.x1 += dx; w.x2 += dx; w.y1 += dy; w.y2 += dy; (w.via || []).forEach(v => { v[0] += dx; v[1] += dy; }); }
  });
  refresh();
}

/* ------------------------------------------------- copy / cut / paste */
let pasteN = 0;
function itemsBBox(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  items.forEach(it => {
    if (it.type === 'part') { const b = partBBox(partById(it.id)); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    else wirePath(wireById(it.id)).forEach(([c, r]) => { x0 = Math.min(x0, c - 0.5); y0 = Math.min(y0, r - 0.5); x1 = Math.max(x1, c + 0.5); y1 = Math.max(y1, r + 0.5); });
  });
  return { x0, y0, x1, y1 };
}
function describeItems(parts, wires) {
  const bits = [];
  if (parts) bits.push(`${parts} part${parts === 1 ? '' : 's'}`);
  if (wires) bits.push(`${wires} wire${wires === 1 ? '' : 's'}`);
  return bits.join(' and ');
}
/** Copy the selected parts and wires. Returns false when nothing is selected. */
function copySel(quiet) {
  const items = selItems();
  if (!items.length) { toast('Nothing to copy yet. Click a part or wire first (Shift-click or Shift-drag to pick several).', 'err'); return false; }
  const parts = items.filter(i => i.type === 'part').map(i => JSON.parse(JSON.stringify(partById(i.id))));
  const wires = items.filter(i => i.type === 'wire').map(i => JSON.parse(JSON.stringify(wireById(i.id))));
  const b = itemsBBox(items), ox = Math.ceil(b.x0 - 1e-9), oy = Math.ceil(b.y0 - 1e-9);
  const custom = [...new Set(parts.map(p => p.def))].map(id => DEFS[id]).filter(d => d && d.custom);
  S.clip = { v: 1, parts, wires, origin: { x: ox, y: oy }, ex: b.x1 - ox, ey: b.y1 - oy, custom };
  pasteN = 0;
  try { localStorage.setItem('solderplan.clip', JSON.stringify(S.clip)); } catch (e) { /* storage blocked: in-memory copy still works */ }
  if (!quiet) toast(`Copied ${describeItems(parts.length, wires.length)}. Press Ctrl+V to paste.`, 'ok');
  return true;
}
function cutSel() {
  if (!copySel(true)) return;
  const n = selItems(), np = n.filter(i => i.type === 'part').length, nw = n.length - np;
  deleteSelection();
  toast(`Cut ${describeItems(np, nw)}. Press Ctrl+V to paste.`, 'ok');
}
/** Paste at the mouse position when it is over the board, otherwise one hole down and right of where it came from. */
function pasteClip(opts = {}) {
  let clip = S.clip;
  try { const raw = localStorage.getItem('solderplan.clip'); if (raw) clip = JSON.parse(raw); } catch (e) { /* use in-memory copy */ }
  if (!clip || !((clip.parts || []).length || (clip.wires || []).length)) { toast('Nothing to paste yet. Select something and press Ctrl+C first.', 'err'); return; }
  const B = P().board, hv = S.ui.hover;
  let dx, dy;
  if (!opts.offset && hv && inBoard(hv.c, hv.r)) { dx = hv.c - clip.origin.x; dy = hv.r - clip.origin.y; pasteN = 0; }
  else { pasteN += 1; dx = dy = opts.offset || pasteN; }
  dx = clamp(dx, -clip.origin.x, Math.max(-clip.origin.x, (B.cols - 1) - (clip.origin.x + clip.ex)));   // keep it on the board when it fits
  dy = clamp(dy, -clip.origin.y, Math.max(-clip.origin.y, (B.rows - 1) - (clip.origin.y + clip.ey)));
  (clip.custom || []).forEach(d => { if (!DEFS[d.id]) DEFS[d.id] = d; ensureCustom(DEFS[d.id]); });
  const parts = (clip.parts || []).filter(p => DEFS[p.def]);
  if (!parts.length && !(clip.wires || []).length) { toast('Those parts are no longer in the library.', 'err'); return; }
  snap();
  const made = [];
  parts.forEach(src => {
    const p = JSON.parse(JSON.stringify(src));
    p.id = makeId(P()); p.x += dx; p.y += dy; p.ref = nextRef(P(), DEFS[p.def].prefix || 'U');
    P().parts.push(p); made.push({ type: 'part', id: p.id });
  });
  (clip.wires || []).forEach(src => {
    const w = JSON.parse(JSON.stringify(src));
    w.id = makeId(P()); w.x1 += dx; w.x2 += dx; w.y1 += dy; w.y2 += dy; w.via = (w.via || []).map(([c, r]) => [c + dx, r + dy]);
    P().wires.push(w); made.push({ type: 'wire', id: w.id });
  });
  setTool('select');
  refresh();
  setMulti(made);
  toast(`Pasted ${describeItems(parts.length, (clip.wires || []).length)}.`, 'ok');
}
function duplicateSelected() { if (copySel(true)) pasteClip({ offset: 1 }); }
function selectAll() { setMulti([...P().parts.map(p => ({ type: 'part', id: p.id })), ...P().wires.map(w => ({ type: 'wire', id: w.id }))]); }
function toggleCut(c, r) {
  const t = P().board.type;
  if (t === 'perf') { toast('Cuts only apply to strip boards. Change the board type in the Board tab.', 'err'); return; }
  snap();
  const k = holeKey(c, r), cuts = P().board.cuts || (P().board.cuts = []), i = cuts.indexOf(k);
  if (i >= 0) cuts.splice(i, 1); else cuts.push(k);
  refresh();
}
function setLabel(c, r, text) {
  snap();
  const k = holeKey(c, r);
  if (text) P().labels[k] = text; else delete P().labels[k];
  refresh();
}

/* ------------------------------------------------------- mouse events */
let rafPending = false;
function schedule(fn) { if (rafPending) return; rafPending = true; requestAnimationFrame(() => { rafPending = false; fn(); }); }

cv.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (S.ui.tool === 'place') { const last = P().parts[P().parts.length - 1]; setTool('select'); if (last) select({ type: 'part', id: last.id }); }
  else if (S.ui.tool !== 'select') setTool('select');
});

cv.addEventListener('mousedown', e => {
  cv.focus();
  if (e.button === 1 || (e.button === 0 && S.space)) { startPan(e); e.preventDefault(); return; }
  if (e.button !== 0) return;
  const h = evHole(e), t = S.ui.tool, tgt = e.target;
  const handle = tgt.closest && tgt.closest('[data-handle]');
  if (handle) { S.drag = { type: 'handle', end: handle.dataset.handle, id: S.ui.sel.id, moved: false }; return; }

  if (t === 'select') {
    const partEl = tgt.closest('[data-part]'), wireEl = tgt.closest('[data-wire]');
    if (partEl || wireEl) {
      const item = partEl ? { type: 'part', id: +partEl.dataset.part } : { type: 'wire', id: +wireEl.dataset.wire };
      if (partEl && !partById(item.id)) return;
      if (e.shiftKey) { toggleInSel(item); return; }                       // Shift-click adds or removes
      const group = selItems(), inGroup = group.length > 1 && group.some(x => keyOf(x) === keyOf(item));
      if (inGroup) {                                                        // drag everything that is selected
        S.drag = { type: 'group', c0: h.c, r0: h.r, moved: false, item,
          parts: group.filter(i => i.type === 'part').map(i => { const p = partById(i.id); return { p, x0: p.x, y0: p.y }; }),
          wires: group.filter(i => i.type === 'wire').map(i => { const w = wireById(i.id); return { w, o: JSON.parse(JSON.stringify(w)) }; }) };
        return;
      }
      if (partEl) {
        const p = partById(item.id);
        S.ui.sel = item; S.ui.extra = [];
        S.drag = { type: 'part', id: p.id, c0: h.c, r0: h.r, x0: p.x, y0: p.y, moved: false };
        drawOverlay();
      } else select(item);
      return;
    }
    if (e.shiftKey) { S.drag = { type: 'marquee', moved: false }; S.ui.marquee = { x0: h.px, y0: h.py, x1: h.px, y1: h.py }; return; }
    S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: S.V.x, vy: S.V.y, moved: false, hole: h };
    return;
  }
  if (!inBoard(h.c, h.r)) return;
  if (t === 'place') { placePart(S.ui.placeId, h.c, h.r, S.ui.placeRot); }
  else if (t === 'wire' || t === 'solder') {
    if (!S.ui.pending) { S.ui.pending = { pts: [[h.c, h.r]] }; drawOverlay(); }
    else if (e.detail >= 2) finishWire(h);        // double-click: this is where the wire ends
    else lockPoint(h);                             // single click: lock a bend and keep going
  } else if (t === 'cut') toggleCut(h.c, h.r);
  else if (t === 'check') setCheck(h.c, h.r);
  else if (t === 'label') {
    const cur = P().labels[holeKey(h.c, h.r)] || '';
    const net = S.an.netAt(h.c, h.r);
    const text = prompt(`Net name at ${holeName(h.c, h.r)} (empty removes it)`, cur || (net && net.named ? net.name : ''));
    if (text !== null) setLabel(h.c, h.r, text.trim());
  } else if (t === 'erase') eraseAt(e, h);
});

function eraseAt(e, h) {
  const partEl = e.target.closest('[data-part]'), wireEl = e.target.closest('[data-wire]');
  if (partEl) { snap(); P().parts = P().parts.filter(p => p.id !== +partEl.dataset.part); refresh(); return; }
  if (wireEl) { snap(); P().wires = P().wires.filter(w => w.id !== +wireEl.dataset.wire); refresh(); return; }
  const k = holeKey(h.c, h.r);
  if (P().labels[k]) { snap(); delete P().labels[k]; refresh(); return; }
  const i = (P().board.cuts || []).indexOf(k);
  if (i >= 0) { snap(); P().board.cuts.splice(i, 1); refresh(); }
}

function startPan(e) {
  S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: S.V.x, vy: S.V.y, moved: true, force: true };
  cv.classList.add('panning');
}

window.addEventListener('mousemove', e => {
  const d = S.drag;
  const inCanvas = e.target instanceof Node && (e.target === cv || cv.contains(e.target));
  if (!d && !inCanvas) return;
  const h = evHole(e);
  if (d) {
    if (d.type === 'pan') {
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) > 4) { d.moved = true; cv.classList.add('panning'); }
      if (d.moved) { S.V.x = d.vx + dx; S.V.y = d.vy + dy; applyView(); }
    } else if (d.type === 'part') {
      const p = partById(d.id), nx = d.x0 + (h.c - d.c0), ny = d.y0 + (h.r - d.r0);
      if (p && (nx !== p.x || ny !== p.y)) {
        if (!d.moved) { snap(); d.moved = true; }
        p.x = nx; p.y = ny;
        schedule(() => { S.an = analyze(P()); drawCanvas(); drawOverlay(); });
      }
    } else if (d.type === 'group') {
      const dc = h.c - d.c0, dr = h.r - d.r0;
      if (dc || dr) {
        if (!d.moved) { snap(); d.moved = true; }
        d.parts.forEach(({ p, x0, y0 }) => { p.x = x0 + dc; p.y = y0 + dr; });
        d.wires.forEach(({ w, o }) => { w.x1 = o.x1 + dc; w.x2 = o.x2 + dc; w.y1 = o.y1 + dr; w.y2 = o.y2 + dr; w.via = (o.via || []).map(([c, r]) => [c + dc, r + dr]); });
        schedule(() => { S.an = analyze(P()); drawCanvas(); drawOverlay(); });
      }
    } else if (d.type === 'marquee') {
      S.ui.marquee.x1 = h.px; S.ui.marquee.y1 = h.py; d.moved = true;
    } else if (d.type === 'handle') {
      const w = wireById(d.id), c = clamp(h.c, 0, P().board.cols - 1), r = clamp(h.r, 0, P().board.rows - 1);
      if (w) {
        const cur = d.end === '1' ? [w.x1, w.y1] : d.end === '2' ? [w.x2, w.y2] : (w.via || [])[+d.end.slice(1)];
        if (cur && (cur[0] !== c || cur[1] !== r)) {
          if (!d.moved) { snap(); d.moved = true; }
          if (d.end === '1') { w.x1 = c; w.y1 = r; } else if (d.end === '2') { w.x2 = c; w.y2 = r; } else w.via[+d.end.slice(1)] = [c, r];
          schedule(() => { S.an = analyze(P()); drawCanvas(); drawOverlay(); });
        }
      }
    }
  }
  S.ui.hover = h;
  updateStatus(h);
  if (!d || d.type === 'pan' || d.type === 'marquee') schedule(drawOverlay);
});

window.addEventListener('mouseup', () => {
  const d = S.drag;
  if (!d) return;
  S.drag = null;
  cv.classList.remove('panning');
  if (d.type === 'pan' && !d.moved && !d.force) {
    const h = d.hole;
    if (inBoard(h.c, h.r)) select({ type: 'hole', c: h.c, r: h.r }); else clearSel();
  } else if (d.type === 'group') {
    if (d.moved) refresh(); else select(d.item);
  } else if (d.type === 'marquee') {
    const m = S.ui.marquee; S.ui.marquee = null;
    const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
    const items = [];
    if (d.moved) {
      P().parts.forEach(p => { const b = partBBox(p); if (b.x1 * U >= x0 && b.x0 * U <= x1 && b.y1 * U >= y0 && b.y0 * U <= y1) items.push({ type: 'part', id: p.id }); });
      P().wires.forEach(w => { if (wirePath(w).every(([c, r]) => c * U >= x0 && c * U <= x1 && r * U >= y0 && r * U <= y1)) items.push({ type: 'wire', id: w.id }); });
    }
    if (items.length) setMulti(items); else { clearSel(); }
  } else if (d.type === 'part' || d.type === 'handle') {
    if (d.moved) { if (d.type === 'part') setTab('sel'); refresh(); } else if (d.type === 'part') select({ type: 'part', id: d.id });
  }
});
cv.addEventListener('mouseleave', () => { if (!S.drag) { S.ui.hover = null; drawOverlay(); $('#stHole').textContent = ''; } });

/** Double-click a wire to add a bend there; double-click a bend handle to remove it. */
function distToSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}
cv.addEventListener('dblclick', e => {
  if (S.ui.tool !== 'select') return;
  const handle = e.target.closest && e.target.closest('[data-handle]');
  if (handle && handle.dataset.handle[0] === 'v') {
    const w = wireById(S.ui.sel.id); snap(); w.via.splice(+handle.dataset.handle.slice(1), 1); refresh(); return;
  }
  const wireEl = e.target.closest && e.target.closest('[data-wire]');
  if (!wireEl) return;
  const w = wireById(+wireEl.dataset.wire), h = evHole(e);
  if (!w || !inBoard(h.c, h.r)) return;
  const path = wirePath(w);
  let best = 0, bd = Infinity;
  for (let i = 0; i < path.length - 1; i++) { const d = distToSeg(h.px / U, h.py / U, path[i], path[i + 1]); if (d < bd) { bd = d; best = i; } }
  snap(); w.via = w.via || []; w.via.splice(best, 0, [h.c, h.r]);
  S.ui.sel = { type: 'wire', id: w.id };
  refresh();
});

cv.addEventListener('wheel', e => {
  e.preventDefault();
  const r = cv.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

function updateStatus(h) {
  const el = $('#stHole');
  if (!inBoard(h.c, h.r)) { el.textContent = ''; return; }
  let t = holeName(h.c, h.r);
  const net = S.an && S.an.netAt(h.c, h.r);
  const pins = S.an ? S.an.pinsAt(h.c, h.r) : [];
  if (pins.length) t += '  ·  ' + pins.map(p => `${p.ref}.${p.n}`).join(', ');
  if (net) t += '  ·  net ' + net.name;
  el.textContent = t;
}

/* ----------------------------------------------------------- keyboard */
window.addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input, textarea, select, dialog')) return;
  if (S.ui.mode3d && e.key !== 'Escape') return;
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  if (k === ' ') { S.space = true; e.preventDefault(); return; }
  if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (ctrl && k.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
  if (ctrl && k.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
  if (ctrl && k.toLowerCase() === 'c') { e.preventDefault(); copySel(); return; }
  if (ctrl && k.toLowerCase() === 'x') { e.preventDefault(); cutSel(); return; }
  if (ctrl && k.toLowerCase() === 'v') { e.preventDefault(); pasteClip(); return; }
  if (ctrl && k.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
  if (ctrl) return;
  const lk = k.toLowerCase();
  const map = { v: 'select', w: 'wire', t: 'solder', x: 'cut', l: 'label', e: 'erase', c: 'check' };
  if (map[lk]) { setTool(map[lk]); return; }
  if (lk === 'r') {
    if (S.ui.tool === 'place') { S.ui.placeRot = (S.ui.placeRot + (e.shiftKey ? 3 : 1)) % 4; drawOverlay(); }
    else rotateSelected(e.shiftKey ? -1 : 1);
    return;
  }
  if (lk === 'f') { setView(S.ui.view === 'top' ? 'bottom' : 'top'); return; }
  if (k === 'Escape') {
    if (S.ui.mode3d) { exit3D(); return; }
    if (S.ui.pending) { S.ui.pending = null; drawOverlay(); return; }
    if (S.ui.tool !== 'select') setTool('select'); else clearSel(); return;
  }
  if (k === 'Backspace' && S.ui.pending) {                       // undo the last locked bend while drawing
    e.preventDefault();
    if (S.ui.pending.pts.length > 1) S.ui.pending.pts.pop(); else S.ui.pending = null;
    drawOverlay(); return;
  }
  if (k === 'Delete' || k === 'Backspace') { deleteSelection(); return; }
  if (k === '+' || k === '=') { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.2); return; }
  if (k === '-') { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.2); return; }
  if (k === '0') { fitView(); return; }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[k] && S.ui.sel) { e.preventDefault(); nudge(...arrows[k]); }
});
window.addEventListener('keyup', e => { if (e.key === ' ') S.space = false; });

function setView(v) { if (S.ui.mode3d) exit3D(); S.ui.view = v; S.ui.pending = null; refresh(false); }

/* ============================================================ LIBRARY */
function pinCountText(def) {
  if (def.gen === 'header' || def.gen === 'terminal') return 'adjustable';
  if (def.gen === 'dip' && !def.names) return 'DIP-N';
  try {
    const n = localPins({ def: def.id, props: {} }, def).length;
    return n + (n === 1 ? ' pin' : ' pins');
  } catch (e) { return ''; }
}

function buildLibrary() {
  const q = $('#libSearch').value.trim().toLowerCase();
  const tree = $('#libTree');
  const all = [...S.lib.parts, ...S.custom.map(c => Object.assign({}, c, { cat: 'My parts' }))];
  const order = ['Components', 'Boards', 'Sensors & modules', 'My parts'];
  const sensorOrder = S.lib.sensor_categories || [];
  let html = '';
  for (const cat of order) {
    let items = all.filter(d => d.cat === cat);
    if (q) items = items.filter(d => (d.name + ' ' + d.sub + ' ' + (d.desc || '') + ' ' + (d.names || []).join(' ')).toLowerCase().includes(q));
    if (!items.length && !(cat === 'My parts' && !q)) continue;
    const subs = [];
    items.forEach(d => { if (!subs.includes(d.sub)) subs.push(d.sub); });
    if (cat === 'Sensors & modules') subs.sort((a, b) => sensorOrder.indexOf(a) - sensorOrder.indexOf(b));
    html += `<details class="l1" ${q || cat === 'Components' ? 'open' : ''}><summary>${esc(cat)}<span class="n">${items.length}</span></summary>`;
    if (cat === 'My parts') html += `<button class="add-custom" id="btnAddCustom">+ New custom part…</button>`;
    for (const sub of subs) {
      const list = items.filter(d => d.sub === sub);
      html += `<details class="l2" ${q ? 'open' : ''}><summary>${esc(sub)}<span class="n">${list.length}</span></summary>`;
      html += list.map(d => `<div class="row" style="gap:0;flex-wrap:nowrap"><button class="item${S.ui.placeId === d.id && S.ui.tool === 'place' ? ' on' : ''}" data-id="${esc(d.id)}" title="${esc(d.desc || d.name)}"><span>${esc(d.name)}</span><span class="meta">${pinCountText(d)}</span></button>`
        + (cat === 'My parts' ? `<button class="x" data-edit="${esc(d.id)}" title="Edit">Edit</button><button class="x" data-del="${esc(d.id)}" title="Delete from my library">✕</button>` : '') + '</div>').join('');
      html += '</details>';
    }
    html += '</details>';
  }
  tree.innerHTML = html || '<p class="empty" style="padding:12px">No parts match. Try a chip or sensor name, or build your own under My parts.</p>';
}
$('#libSearch').addEventListener('input', buildLibrary);
$('#libTree').addEventListener('click', e => {
  const it = e.target.closest('.item');
  if (it) { startPlace(it.dataset.id); return; }
  if (e.target.id === 'btnAddCustom') { openCustom(null); return; }
  const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
  if (ed) openCustom(S.custom.find(c => c.id === ed.dataset.edit));
  if (del && confirm('Remove this part from your library? Projects that already use it keep their copy.')) {
    S.custom = S.custom.filter(c => c.id !== del.dataset.del);
    saveCustom(); buildLibrary();
  }
});

/* ======================================================= CUSTOM PARTS */
const splitNames = t => t.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
function openCustom(def) {
  S.editingCustom = def || null;
  const m = def && def.meta ? def.meta : {};
  $('#customTitle').textContent = def ? 'Edit custom part' : 'New custom part';
  $('#cuName').value = def ? def.name : '';
  $('#cuSub').value = def ? def.sub : 'Sensor';
  $('#cuLayout').value = m.layout || 'row';
  $('#cuColor').value = def ? def.color : '#2f6f9f';
  $('#cuNames').value = (m.names || []).join(', ');
  $('#cuLeft').value = (m.left || []).join('\n');
  $('#cuRight').value = (m.right || []).join('\n');
  $('#cuSpacing').value = m.spacing || 6;
  $('#cuCoords').value = m.coords || '';
  $('#cuDepth').value = def && def.depth ? def.depth : 2.5;
  syncCustomLayout();
  $('#dlgCustom').showModal();
}
function syncCustomLayout() {
  const l = $('#cuLayout').value;
  $('#cuNamesWrap').hidden = !(l === 'row' || l === 'paired');
  $('#cuSidesWrap').hidden = l !== 'sides';
  $('#cuCoordsWrap').hidden = l !== 'coords';
  $('#cuDepthWrap').hidden = l !== 'row';
}
$('#cuLayout').addEventListener('change', syncCustomLayout);

function buildCustomDef() {
  const layout = $('#cuLayout').value, name = $('#cuName').value.trim();
  if (!name) throw new Error('Give the part a name.');
  let pins = [];
  const meta = { layout };
  if (layout === 'row' || layout === 'paired') {
    const names = splitNames($('#cuNames').value); meta.names = names;
    pins = names.map((n, i) => layout === 'row' ? { n, x: i, y: 0 } : { n, x: Math.floor(i / 2), y: i % 2 });
  } else if (layout === 'sides') {
    const left = splitNames($('#cuLeft').value), right = splitNames($('#cuRight').value), sp = clamp(+$('#cuSpacing').value || 6, 1, 40);
    Object.assign(meta, { left, right, spacing: sp });
    pins = left.map((n, i) => ({ n, x: 0, y: i })).concat(right.map((n, i) => ({ n, x: sp, y: i })));
  } else {
    const lines = $('#cuCoords').value.split('\n').map(s => s.trim()).filter(Boolean);
    meta.coords = lines.join('\n');
    lines.forEach(line => {
      const t = line.split(/[\s,;]+/);
      const y = parseFloat(t.pop()), x = parseFloat(t.pop());
      if (!t.length || isNaN(x) || isNaN(y)) throw new Error(`Cannot read the line "${line}". Use: name x y`);
      pins.push({ n: t.join(' '), x: Math.round(x), y: Math.round(y) });
    });
  }
  if (!pins.length) throw new Error('Add at least one pin.');
  const seen = new Set();
  for (const p of pins) { const k = p.x + ',' + p.y; if (seen.has(k)) throw new Error(`Two pins share the position ${p.x},${p.y}.`); seen.add(k); }
  const id = S.editingCustom ? S.editingCustom.id : 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 6);
  return {
    id, name, cat: 'My parts', sub: $('#cuSub').value.trim() || 'Custom', kind: 'module', prefix: 'M', pins,
    color: $('#cuColor').value, depth: layout === 'row' ? clamp(+$('#cuDepth').value || 2.5, 1, 30) : undefined,
    pinLabels: true, custom: true, desc: 'Custom part', meta,
  };
}
$('#btnCuSave').addEventListener('click', async e => {
  e.preventDefault();
  let def;
  try { def = buildCustomDef(); } catch (err) { $('#cuInfo').textContent = err.message; return; }
  const i = S.custom.findIndex(c => c.id === def.id);
  if (i >= 0) S.custom[i] = def; else S.custom.push(def);
  DEFS[def.id] = def;
  (P().customParts || []).forEach((p, j) => { if (p.id === def.id) P().customParts[j] = def; });
  $('#dlgCustom').close();
  await saveCustom();
  buildLibrary(); refresh();
  toast(`Saved "${def.name}" to My parts`, 'ok');
});
async function saveCustom() {
  try { await api('/api/custom', jsonOpts('PUT', S.custom)); } catch (e) { toast('Could not save your parts: ' + e.message, 'err'); }
}

/* ============================================================== PANELS */
function setTab(t) {
  S.ui.tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.pane').forEach(p => { p.hidden = p.id !== 'pane-' + t; });
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });

function renderPanels() {
  renderBoardPane(); renderSelPane(); renderNetsPane(); renderConnPane(); renderChecksPane(); renderBomPane();
  const errs = S.an.checks.filter(c => c.level === 'error').length, warns = S.an.checks.filter(c => c.level === 'warn').length;
  const b = $('#chkBadge');
  b.hidden = !(errs || warns);
  b.textContent = errs || warns;
  b.className = 'count' + (errs ? '' : ' warn');
}

/* ---- board */
function renderBoardPane() {
  const B = P().board;
  const preset = SIZE_PRESETS.find(p => p[1] === B.cols && p[2] === B.rows);
  const mm = v => ((v + 0.8) * 2.54).toFixed(0);
  $('#pane-board').innerHTML = `
    <h3>Board</h3>
    <div class="field"><label for="bType">Type</label><select id="bType">${Object.entries(BOARD_TYPES).map(([k, v]) => `<option value="${k}" ${B.type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
    <div class="field"><label for="bPreset">Size preset</label><select id="bPreset"><option value="">Custom</option>${SIZE_PRESETS.map((p, i) => `<option value="${i}" ${preset === p ? 'selected' : ''}>${esc(p[0])} (${p[1]} × ${p[2]} holes)</option>`).join('')}</select></div>
    <div class="field"><label for="bCols">Columns</label><input type="number" id="bCols" min="3" max="120" value="${B.cols}"></div>
    <div class="field"><label for="bRows">Rows</label><input type="number" id="bRows" min="3" max="120" value="${B.rows}"></div>
    <div class="field"><label for="bColor">Board colour</label><select id="bColor">${Object.keys(BOARD_STYLES).map(k => `<option ${B.color === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
    <p class="muted">Hole area about ${mm(B.cols - 1)} × ${mm(B.rows - 1)} mm. Rows are lettered, columns numbered, so a hole reads like <span class="mono">C12</span>.</p>
    ${B.type !== 'perf' ? `<div class="row"><span class="pill">${(B.cuts || []).length} strip cut${(B.cuts || []).length === 1 ? '' : 's'}</span><button id="bClearCuts" ${(B.cuts || []).length ? '' : 'disabled'}>Clear all cuts</button></div>` : ''}
    <h3>Project notes</h3>
    <textarea id="pNotes" rows="5" placeholder="Supply voltage, enclosure, things to remember…">${esc(P().notes || '')}</textarea>
    <h3>At a glance</h3>
    <div class="row"><span class="pill">${P().parts.length} parts</span><span class="pill">${P().wires.filter(w => w.kind === 'wire').length} wires</span><span class="pill">${P().wires.filter(w => w.kind === 'solder').length} solder traces</span><span class="pill">${S.an.nets.filter(n => n.pins.length > 1).length} nets</span></div>`;
}
$('#pane-board').addEventListener('change', e => {
  const id = e.target.id, B = P().board;
  if (id === 'bType') {
    snap(); B.type = e.target.value; if (B.type === 'perf') B.cuts = [];
    B.color = B.type === 'perf' ? 'green' : 'tan';        // each board type starts from its own default colour
    refresh();
  }
  else if (id === 'bPreset') { const p = SIZE_PRESETS[+e.target.value]; if (p) { snap(); B.cols = p[1]; B.rows = p[2]; refresh(); fitView(); } }
  else if (id === 'bCols' || id === 'bRows') {
    snap(); B[id === 'bCols' ? 'cols' : 'rows'] = clamp(parseInt(e.target.value) || 10, 3, 120);
    B.cuts = (B.cuts || []).filter(k => { const [c, r] = k.split(',').map(Number); return c < B.cols && r < B.rows; });
    refresh(); fitView();
  } else if (id === 'bColor') { snap(); B.color = e.target.value; refresh(); }
  else if (id === 'pNotes') { snap(); P().notes = e.target.value; refresh(false); }
});
$('#pane-board').addEventListener('click', e => { if (e.target.id === 'bClearCuts') { snap(); P().board.cuts = []; refresh(); } });

/* ---- selection */
function renderSelPane() {
  const el = $('#pane-sel'), sel = S.ui.sel;
  const items = selItems();
  if (items.length > 1) {
    const np = items.filter(i => i.type === 'part').length, nw = items.length - np;
    const refs = items.filter(i => i.type === 'part').map(i => partById(i.id).ref).join(', ');
    el.innerHTML = `<h3>${items.length} items selected</h3>
      <p>${describeItems(np, nw)}${refs ? `<br><span class="mono muted">${esc(refs)}</span>` : ''}</p>
      <div class="row"><button data-act="copy">Copy <kbd>Ctrl+C</kbd></button><button data-act="cut">Cut <kbd>Ctrl+X</kbd></button><button data-act="dup">Duplicate <kbd>Ctrl+D</kbd></button></div>
      <div class="row" style="margin-top:8px"><button data-act="rotr" ${np ? '' : 'disabled'}>⟳ Rotate parts 90°</button><button data-act="del" class="danger">Delete</button></div>
      <p class="muted">Drag any selected item to move the whole group. Arrow keys nudge it. Click empty space or press <kbd>Esc</kbd> to deselect.</p>`;
    return;
  }
  if (!sel || sel.type === 'net') {
    el.innerHTML = `<p class="empty"><b>Nothing selected.</b><br>Click a part or wire to edit it, or click any hole to see everything connected to it.</p>
      <p class="empty">Placing a part? Pick one from the library, click the board, then press <kbd>Esc</kbd> and click it to change its value or rename its pins.</p>`;
    return;
  }
  if (sel.type === 'part') return renderPartPane(el, partById(sel.id));
  if (sel.type === 'wire') return renderWirePane(el, wireById(sel.id));
  if (sel.type === 'hole') return renderHolePane(el, sel);
}
function renderPartPane(el, p) {
  if (!p) { el.innerHTML = '<p class="empty">That part no longer exists.</p>'; return; }
  const def = DEFS[p.def];
  if (!def) { el.innerHTML = '<p class="empty">Unknown part type.</p>'; return; }
  const pr = propsOf(p, def), pins = localPins(p, def), wp = worldPins(p);
  const paramHtml = (def.params || []).map(pa => {
    const v = pr[pa.key] ?? pa.default ?? '';
    let input;
    if (pa.type === 'select') input = `<select data-prop="${pa.key}">${pa.options.map(o => `<option value="${esc(o)}" ${String(o) === String(v) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (pa.type === 'number') input = `<input type="number" data-prop="${pa.key}" value="${esc(v)}" min="${pa.min ?? ''}" max="${pa.max ?? ''}">`;
    else input = `<input type="text" data-prop="${pa.key}" value="${esc(v)}" ${pa.options ? `list="dl-${pa.key}"` : ''} spellcheck="false">` + (pa.options ? `<datalist id="dl-${pa.key}">${pa.options.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : '');
    return `<div class="field"><label>${esc(pa.label)}</label>${input}</div>`;
  }).join('');
  const custom = p.pinNames && Object.keys(p.pinNames).length;
  el.innerHTML = `
    <h3>${esc(def.name)}</h3>
    ${def.desc ? `<p class="muted" style="margin:0 0 8px">${esc(def.desc)}</p>` : ''}
    <div class="field"><label>Reference</label><input type="text" data-k="ref" value="${esc(p.ref)}" spellcheck="false"></div>
    ${paramHtml}
    ${def.kind === 'module' ? `<div class="field"><label>Mounting</label><label style="color:var(--ink)"><input type="checkbox" data-prop="plugged" ${pr.plugged ? 'checked' : ''}> Plug-in module (not soldered)</label></div>` : ''}
    <div class="field"><label>Mounted on</label><select data-k="side" ${P().board.type === 'perf' ? '' : 'disabled title="Only perfboard has pads on both sides"'}><option value="top" ${p.side !== 'bottom' ? 'selected' : ''}>Component side</option><option value="bottom" ${p.side === 'bottom' ? 'selected' : ''}>Solder side (soldered from the top)</option></select></div>
    <div class="field"><label>Position</label><div class="row"><input type="number" data-k="x" value="${p.x + 1}" style="width:68px" aria-label="Column"><input type="number" data-k="y" value="${p.y + 1}" style="width:68px" aria-label="Row"><span class="muted mono">${holeName(p.x, p.y)}</span></div></div>
    <div class="field"><label>Rotation</label><div class="row"><button data-act="rotl" title="Rotate back (Shift+R)">⟲ 90°</button><button data-act="rotr" title="Rotate (R)">⟳ 90°</button><span class="muted">${(p.rot || 0) * 90}°</span></div></div>
    <div class="row" style="margin-top:10px"><button data-act="copy">Copy</button><button data-act="cut">Cut</button><button data-act="dup">Duplicate</button><button data-act="del" class="danger">Delete</button></div>
    <h3>Body size</h3>
    ${sizeFields(p, def, pr, pins)}
    <h3>Pins <span class="muted" style="font-weight:400">- rename to match your board</span></h3>
    <div class="pinlist">${pins.map((pn, i) => `<span class="i" title="${esc(holeName(wp[i].c, wp[i].r))}">${i + 1}</span><input type="text" data-pin="${i}" value="${esc(pn.n)}" placeholder="${esc(pn.orig)}" spellcheck="false">`).join('')}</div>
    <div class="row" style="margin-top:8px"><button data-act="resetpins" ${custom ? '' : 'disabled'}>Reset pin names</button></div>
    <h3>Note</h3>
    <textarea data-k="note" rows="2" placeholder="Orientation, datasheet link…">${esc(p.note || '')}</textarea>`;
}
function sizeFields(p, def, pr, pins) {
  const sp = bodySpec(def, pins, pr), b = sp.base, mm = v => Math.round(v * 2.54 * 10) / 10;
  const f = (key, label, ph, val) => `<div class="field"><label>${label}</label><input type="number" step="0.1" min="0.3" data-prop="${key}" placeholder="${ph}" value="${val > 0 ? val : ''}"></div>`;
  return f('bodyL', 'Length (mm)', mm(b.L), pr.bodyL) + f('bodyW', 'Width (mm)', mm(b.W), pr.bodyW) + f('bodyH', 'Height (mm)', Math.round(b.H * 10) / 10, pr.bodyH)
    + `<p class="muted" style="margin:2px 0 6px">Blank uses the default shown. Length runs along the part's own X axis, so it turns when you rotate. Height is used in the 3D view.</p>
    <button data-act="resetsize" ${(pr.bodyL || pr.bodyW || pr.bodyH) ? '' : 'disabled'}>Reset size</button>`;
}

function renderWirePane(el, w) {
  if (!w) { el.innerHTML = '<p class="empty">That wire no longer exists.</p>'; return; }
  const net = S.an.netAt(w.x1, w.y1);
  const route = wirePath(w).map(([c, r]) => holeName(c, r)).join(' → ');
  el.innerHTML = `
    <h3>${w.kind === 'solder' ? 'Solder trace' : 'Wire'}</h3>
    <div class="field"><label>Route</label><span class="mono">${route}</span></div>
    <div class="field"><label>Bends</label><span>${(w.via || []).length}${(w.via || []).length ? ' <button data-act="straighten">Make straight</button>' : ''}</span></div>
    <div class="field"><label>Net</label><span>${net ? esc(net.name) : '-'}</span></div>
    <div class="field"><label>Kind</label><select data-w="kind"><option value="wire" ${w.kind === 'wire' ? 'selected' : ''}>Hook-up wire</option><option value="solder" ${w.kind === 'solder' ? 'selected' : ''}>Solder trace / bridge</option></select></div>
    ${w.kind === 'wire' ? `<div class="field"><label>Colour</label><select data-w="color">${Object.keys(WIRE_COLORS).map(c => `<option ${w.color === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    <div class="field"><label>Side</label><select data-w="side"><option value="top" ${w.side === 'top' ? 'selected' : ''}>Component side</option><option value="bottom" ${w.side !== 'top' ? 'selected' : ''}>Solder side</option></select></div>` : ''}
    <p class="muted">Drag the white handles to move an end and the orange ones to move a bend. Double-click the wire to add a bend; double-click a bend to remove it.</p>
    <div class="row"><button data-act="del" class="danger">Delete</button></div>`;
}
function renderHolePane(el, sel) {
  const net = S.an.netAt(sel.c, sel.r), pins = S.an.pinsAt(sel.c, sel.r);
  const lab = P().labels[holeKey(sel.c, sel.r)] || '';
  const isCut = (P().board.cuts || []).includes(holeKey(sel.c, sel.r));
  el.innerHTML = `
    <h3>Hole <span class="mono">${holeName(sel.c, sel.r)}</span></h3>
    <div class="field"><label>Net</label><span>${net ? `<b>${esc(net.name)}</b> <span class="muted">(${net.pins.length} pin${net.pins.length === 1 ? '' : 's'})</span>` : '<span class="muted">Not connected to anything</span>'}</span></div>
    <div class="field"><label>Pins here</label><span class="mono">${pins.length ? pins.map(p => esc(p.ref + '.' + p.n)).join(', ') : '-'}</span></div>
    <div class="field"><label for="hLabel">Net label</label><input type="text" id="hLabel" value="${esc(lab)}" placeholder="e.g. I2C_SDA" spellcheck="false"></div>
    ${P().board.type !== 'perf' ? `<div class="row" style="margin-top:6px"><button data-act="cut">${isCut ? 'Restore strip here' : 'Cut strip here'}</button></div>` : ''}
    ${net ? `<h3>Everything on this net</h3><div class="row" style="gap:4px">${net.pins.map(p => `<span class="chip pill mono">${esc(p.ref + '.' + p.n)}</span>`).join('') || '<span class="muted">No pins, just copper and wire.</span>'}</div>` : ''}`;
}

$('#pane-sel').addEventListener('change', e => {
  const sel = S.ui.sel, t = e.target;
  if (!sel) return;
  if (sel.type === 'part') {
    const p = partById(sel.id), def = DEFS[p.def];
    if (t.dataset.k) {
      snap();
      if (t.dataset.k === 'ref') p.ref = t.value.trim() || p.ref;
      else if (t.dataset.k === 'x') p.x = (parseInt(t.value) || 1) - 1;
      else if (t.dataset.k === 'y') p.y = (parseInt(t.value) || 1) - 1;
      else p[t.dataset.k] = t.value;
    } else if (t.dataset.prop) {
      snap();
      const pa = (def.params || []).find(x => x.key === t.dataset.prop);
      p.props = p.props || {};
      if (t.dataset.prop.startsWith('body')) { if (+t.value > 0) p.props[t.dataset.prop] = +t.value; else delete p.props[t.dataset.prop]; }
      else if (t.type === 'checkbox') p.props[t.dataset.prop] = t.checked;
      else if (pa && (pa.numeric || pa.type === 'number')) p.props[t.dataset.prop] = Number(t.value);
      else p.props[t.dataset.prop] = t.value;
    } else if (t.dataset.pin != null) {
      snap();
      const i = +t.dataset.pin, v = t.value.trim();
      p.pinNames = p.pinNames || {};
      if (v && v !== localPins(Object.assign({}, p, { pinNames: {} }), def)[i].n) p.pinNames[i] = v; else delete p.pinNames[i];
    }
    refresh();
  } else if (sel.type === 'wire') {
    const w = wireById(sel.id);
    if (t.dataset.w) { snap(); w[t.dataset.w] = t.value; if (t.dataset.w === 'kind' && t.value === 'solder') w.side = 'bottom'; refresh(); }
  } else if (sel.type === 'hole' && t.id === 'hLabel') {
    setLabel(sel.c, sel.r, t.value.trim());
  }
});
$('#pane-sel').addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');           // the label may be a child <kbd>
  const a = btn && btn.dataset.act;
  if (!a) return;
  const sel = S.ui.sel;
  if (a === 'copy') copySel();
  else if (a === 'cut') cutSel();
  else if (a === 'rotr') rotateSelected(1);
  else if (a === 'rotl') rotateSelected(-1);
  else if (a === 'dup') duplicateSelected();
  else if (a === 'del') deleteSelection();
  else if (a === 'resetpins') { snap(); partById(sel.id).pinNames = {}; refresh(); }
  else if (a === 'cut') toggleCut(sel.c, sel.r);
  else if (a === 'straighten') { snap(); wireById(sel.id).via = []; refresh(); }
  else if (a === 'resetsize') { const p = partById(sel.id); snap(); ['bodyL', 'bodyW', 'bodyH'].forEach(k => delete p.props[k]); refresh(); }
});

/* ---- nets */
function renderNetsPane() {
  const f = S.ui.netFilter.toLowerCase();
  const nets = S.an.nets.filter(n => n.pins.length > 1 || n.named || n.wires);
  const single = S.an.nets.filter(n => n.floating).length;
  const shown = nets.filter(n => !f || (n.name + ' ' + n.pins.map(p => p.ref + '.' + p.n).join(' ')).toLowerCase().includes(f));
  $('#pane-nets').innerHTML = `
    <div class="field" style="grid-template-columns:1fr"><input type="text" id="netFilter" placeholder="Filter nets or pins…" value="${esc(S.ui.netFilter)}" spellcheck="false"></div>
    ${shown.length ? shown.map(n => `
      <div class="net${S.ui.hlRoot === n.root ? ' hl' : ''}" data-root="${n.root}">
        <div class="hd"><input type="text" data-netname="${n.root}" value="${esc(n.name)}" aria-label="Net name" spellcheck="false"><span class="pill">${n.pins.length} pin${n.pins.length === 1 ? '' : 's'}</span></div>
        <div class="mem">${n.pins.slice(0, 40).map(p => `<button class="chip" data-pinpart="${p.part}">${esc(p.ref + '.' + p.n)}</button>`).join('')}${n.pins.length > 40 ? `<span class="muted">+${n.pins.length - 40} more</span>` : ''}</div>
      </div>`).join('') : `<p class="empty"><b>No connected nets yet.</b><br>Wire two pins together, or put them in the same strip, and the net appears here.</p>`}
    ${single ? `<p class="muted">${single} pin${single === 1 ? '' : 's'} not connected to anything.</p>` : ''}
    <p class="muted">Rename a net here to put a label on it. Nets named GND / 3V3 / 5V come from pin names.</p>`;
}
$('#pane-nets').addEventListener('input', e => { if (e.target.id === 'netFilter') { S.ui.netFilter = e.target.value; const pos = e.target.selectionStart; renderNetsPane(); const n = $('#netFilter'); n.focus(); n.setSelectionRange(pos, pos); } });
$('#pane-nets').addEventListener('click', e => {
  const chip = e.target.closest('[data-pinpart]');
  if (chip) { select({ type: 'part', id: +chip.dataset.pinpart }); return; }
  const net = e.target.closest('.net');
  if (net && e.target.tagName !== 'INPUT') { S.ui.hlRoot = +net.dataset.root; drawOverlay(); renderNetsPane(); }
});
$('#pane-nets').addEventListener('change', e => {
  if (!e.target.dataset.netname) return;
  const root = +e.target.dataset.netname, n = S.an.nets.find(x => x.root === root), name = e.target.value.trim();
  if (!n) return;
  snap();
  if (n.labels.length) n.labels.forEach(l => { if (name) P().labels[l.key] = name; else delete P().labels[l.key]; });
  else if (name) {
    const at = n.pins[0] ? { c: n.pins[0].c, r: n.pins[0].r } : null;
    if (at) P().labels[holeKey(at.c, at.r)] = name;
  }
  refresh();
});

/* ---- checks */
function renderChecksPane() {
  const cs = S.an.checks;
  const order = { error: 0, warn: 1, info: 2 };
  const sorted = [...cs].sort((a, b) => order[a.level] - order[b.level]);
  $('#pane-checks').innerHTML = (sorted.length ? '' : '<p class="ok-msg">No problems found.</p><p class="muted">Checks cover shorts between supply and ground, mixed rails, pins off the board, shared holes, overlapping parts and cut holes.</p>')
    + sorted.map((c, i) => `<div class="chk-item ${c.level}" data-i="${cs.indexOf(c)}"><b>${c.level === 'error' ? 'Error' : c.level === 'warn' ? 'Warning' : 'Note'}</b><span>${esc(c.msg)}</span></div>`).join('');
}
$('#pane-checks').addEventListener('click', e => {
  const it = e.target.closest('.chk-item');
  if (!it) return;
  const c = S.an.checks[+it.dataset.i];
  if (c && c.sel) select(c.sel.type === 'net' ? { type: 'net', root: c.sel.root } : c.sel);
});

/* ---- BOM */
function bomRows() {
  const map = new Map();
  [...P().parts].sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true })).forEach(p => {
    const def = DEFS[p.def]; if (!def) return;
    const val = partValue(p), plug = !!(p.props && p.props.plugged), back = p.side === 'bottom';
    const key = [def.name, val, plug, back].join('|');
    if (!map.has(key)) map.set(key, { name: def.name, val, plug, back, refs: [] });
    map.get(key).refs.push(p.ref);
  });
  return [...map.values()];
}
function renderBomPane() {
  const rows = bomRows();
  const wires = {};
  P().wires.filter(w => w.kind === 'wire').forEach(w => { wires[w.color] = (wires[w.color] || 0) + 1; });
  const solder = P().wires.filter(w => w.kind === 'solder').length;
  $('#pane-bom').innerHTML = rows.length || Object.keys(wires).length ? `
    <table class="bom"><tr><th class="q">Qty</th><th>Part</th><th>Refs</th></tr>
    ${rows.map(r => `<tr><td class="q">${r.refs.length}</td><td>${esc(r.name)}${r.val ? `<br><span class="muted">${esc(r.val)}</span>` : ''}${r.plug ? ' <span class="pill">plug-in</span>' : ''}${r.back ? ' <span class="pill">solder side</span>' : ''}</td><td class="mono">${esc(r.refs.join(', '))}</td></tr>`).join('')}
    ${Object.entries(wires).map(([c, n]) => `<tr><td class="q">${n}</td><td>Hook-up wire (${esc(c)})</td><td></td></tr>`).join('')}
    ${solder ? `<tr><td class="q">${solder}</td><td>Solder trace / bridge</td><td></td></tr>` : ''}
    </table>
    <div class="row" style="margin-top:12px"><button data-exp="bom">Download CSV</button><button data-exp="guide">Solder guide</button></div>` : '<p class="empty"><b>No parts yet.</b><br>The bill of materials fills in as you place parts.</p>';
}
$('#pane-bom').addEventListener('click', e => { if (e.target.dataset.exp) doExport(e.target.dataset.exp); });

/* ================================================================== IO */
$('#projName').addEventListener('change', e => { snap(); P().name = e.target.value.trim() || 'Untitled project'; refresh(false); });

function adoptProject(obj, label) {
  if (S.ui.mode3d) exit3D();
  if (!obj || !obj.board || !Array.isArray(obj.parts)) throw new Error('That file is not a SolderPlan project.');
  obj.wires = obj.wires || []; obj.labels = obj.labels || {}; obj.customParts = obj.customParts || [];
  obj.board.cuts = obj.board.cuts || [];
  obj.nextId = obj.nextId || (Math.max(0, ...obj.parts.map(p => p.id), ...obj.wires.map(w => w.id)) + 1);
  S.project = obj; S.undo = []; S.redo = []; S.dirty = false;
  S.ui.sel = null; S.ui.extra = []; S.ui.hlRoot = null; S.ui.pending = null;
  rebuildDefs();
  const missing = [...new Set(obj.parts.filter(p => !DEFS[p.def]).map(p => p.def))];
  if (missing.length) toast('Unknown parts in this file: ' + missing.join(', '), 'err');
  refresh(); fitView();
  if (label) toast(label, 'ok');
}
async function saveProject() {
  try {
    const name = P().name || 'Untitled project';
    await api('/api/projects/' + encodeURIComponent(name), jsonOpts('PUT', P()));
    S.dirty = false; refresh(false);
    toast(`Saved "${name}" to the data folder`, 'ok');
  } catch (e) { toast('Save failed: ' + e.message, 'err'); }
}
async function openDialog() {
  const list = $('#openList');
  list.innerHTML = '<p class="muted">Loading…</p>';
  $('#dlgOpen').showModal();
  try {
    const items = await api('/api/projects');
    list.innerHTML = items.length ? items.map(i => `<div class="open-item" data-name="${esc(i.name)}"><div><div class="nm">${esc(i.name)}</div><div class="sub">${i.cols ? `${i.cols} × ${i.rows} holes · ${i.parts ?? 0} parts · ` : ''}${esc((i.modified || '').replace('T', ' '))}</div></div><span class="spacer"></span><button data-delname="${esc(i.name)}" class="danger">Delete</button></div>`).join('')
      : '<p class="muted">No saved projects yet. Save one, or load the example.</p>';
  } catch (e) { list.innerHTML = `<p class="muted">Could not list projects: ${esc(e.message)}</p>`; }
}
$('#openList').addEventListener('click', async e => {
  const del = e.target.closest('[data-delname]');
  if (del) {
    e.stopPropagation();
    if (confirm(`Delete "${del.dataset.delname}" permanently?`)) { await api('/api/projects/' + encodeURIComponent(del.dataset.delname), { method: 'DELETE' }); openDialog(); }
    return;
  }
  const it = e.target.closest('.open-item');
  if (it) {
    try { adoptProject(await api('/api/projects/' + encodeURIComponent(it.dataset.name)), `Opened "${it.dataset.name}"`); $('#dlgOpen').close(); }
    catch (err) { toast(err.message, 'err'); }
  }
});
function guardUnsaved() { return !S.dirty || confirm('You have unsaved changes. Continue anyway?'); }
$('#btnNew').addEventListener('click', () => {
  if (!guardUnsaved()) return;
  adoptProject(newProject(), 'Started a new project');
});
$('#btnOpen').addEventListener('click', () => { if (guardUnsaved()) openDialog(); });
$('#btnSave').addEventListener('click', saveProject);
$('#btnUndo').addEventListener('click', undo);
$('#btnRedo').addEventListener('click', redo);
$('#btnHelp').addEventListener('click', () => $('#dlgHelp').showModal());
$('#btnImport').addEventListener('click', () => $('#fileIn').click());
$('#fileIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { adoptProject(JSON.parse(await f.text()), `Imported ${f.name}`); S.dirty = true; refresh(false); $('#dlgOpen').close(); }
  catch (err) { toast('Import failed: ' + err.message, 'err'); }
});
$('#btnExample').addEventListener('click', () => { adoptProject(buildExample(), 'Loaded the example'); S.dirty = true; refresh(false); $('#dlgOpen').close(); });

/* ----- exports */
function buildExportModel() {
  const p = P(), an = S.an;
  const parts = [...p.parts].sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true })).map(part => {
    const def = DEFS[part.def];
    const wp = worldPins(part);
    const pins = wp.map(pn => ({ n: pn.n, loc: an.inb(pn.c, pn.r) ? holeName(pn.c, pn.r) : '(off board)', net: (an.netAt(pn.c, pn.r) || {}).name || '' }));
    return {
      ref: part.ref, name: def ? def.name : part.def, category: def ? def.sub : '', kind: def ? def.kind : '', value: partValue(part),
      plugged: !!(part.props && part.props.plugged), side: part.side === 'bottom' ? 'bottom' : 'top', loc: pins[0] ? pins[0].loc : holeName(part.x, part.y), rot: (part.rot || 0) * 90, pins,
    };
  });
  const wires = p.wires.map(w => ({ kind: w.kind, color: w.color, side: w.side, a: holeName(w.x1, w.y1), b: holeName(w.x2, w.y2), via: (w.via || []).map(([c, r]) => holeName(c, r)), net: (an.netAt(w.x1, w.y1) || {}).name || '' }));
  const o = sceneOpts();
  return {
    meta: { name: p.name, date: new Date().toISOString().slice(0, 16).replace('T', ' '), board: { type: p.board.type, label: BOARD_TYPES[p.board.type], cols: p.board.cols, rows: p.board.rows } },
    parts, wires,
    cuts: (p.board.cuts || []).map(k => { const [c, r] = k.split(',').map(Number); return holeName(c, r); }),
    labels: Object.entries(p.labels).map(([k, t]) => { const [c, r] = k.split(',').map(Number); return { loc: holeName(c, r), text: t }; }),
    nets: an.nets.map(n => ({ name: n.name, named: n.named, auto: !!n.auto, pins: n.pins.map(x => `${x.ref}.${x.n}`) })),
    checks: an.checks.map(c => ({ level: c.level, msg: c.msg })),
    svg: { top: sceneToSvg(p, 'top', Object.assign({}, o, { showTracks: true })), bottom: sceneToSvg(p, 'bottom', Object.assign({}, o, { showTracks: true })) },
  };
}
async function doExport(kind) {
  const base = fileSafe(P().name);
  try {
    if (kind === 'json') { download(new Blob([JSON.stringify(P(), null, 1)], { type: 'application/json' }), base + '.solderplan.json'); return; }
    if (kind === 'import') { $('#fileIn').click(); return; }
    if (kind.startsWith('svg-') || kind.startsWith('png-')) {
      const view = kind.endsWith('top') ? 'top' : 'bottom';
      const svg = sceneToSvg(P(), view, sceneOpts());
      if (kind.startsWith('svg-')) { download(new Blob([svg], { type: 'image/svg+xml' }), `${base}_${view}.svg`); return; }
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('could not rasterise')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
      const k = 2, c = document.createElement('canvas');
      c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => download(b, `${base}_${view}.png`), 'image/png');
      return;
    }
    var win = kind === 'guide' ? window.open('', '_blank') : null;
    const res = await api('/api/export/' + kind, jsonOpts('POST', buildExportModel()));
    if (kind === 'guide') {
      const html = await res.text();
      if (win) { win.document.open(); win.document.write(html); win.document.close(); }
      else download(new Blob([html], { type: 'text/html' }), base + '_guide.html');
    } else download(await res.blob(), `${base}_${kind === 'bom' ? 'bom.csv' : 'netlist.txt'}`);
  } catch (e) { if (typeof win !== 'undefined' && win) win.close(); toast('Export failed: ' + e.message, 'err'); }
}
$('#btnExport').addEventListener('click', e => { e.stopPropagation(); const m = $('#menuExport'); m.hidden = !m.hidden; $('#btnExport').setAttribute('aria-expanded', String(!m.hidden)); });
$('#menuExport').addEventListener('click', e => { const b = e.target.closest('[data-exp]'); if (b) { $('#menuExport').hidden = true; doExport(b.dataset.exp); } });
document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) $('#menuExport').hidden = true; });

/* ================================================================ EXAMPLE */
function buildExample() {
  const proj = newProject('Example - ESP32 + OLED + LED');
  proj.board = { type: 'perf', cols: 34, rows: 22, color: 'green', cuts: [] };
  S.project = proj;
  const add = (def, x, y, rot = 0, props = {}) => {
    const d = DEFS[def];
    const p = { id: makeId(proj), def, x, y, rot, ref: nextRef(proj, d.prefix || 'U'), props: Object.assign({}, d.defaults || {}, props), pinNames: {} };
    proj.parts.push(p); return p;
  };
  const pin = (part, name) => worldPins(part).find(p => p.n === name);
  const wire = (a, b, color, side = 'top', kind = 'wire', via = []) => {
    proj.wires.push({ id: makeId(proj), kind, side, color, x1: a.c, y1: a.r, x2: b.c, y2: b.r, via });
  };
  const esp = add('esp32-devkit-v1-30-pin-doit', 2, 3, 0, { plugged: true });
  add('header-female', 2, 3, 1, { pins: 15, rows: 1 });
  add('header-female', 11, 3, 1, { pins: 15, rows: 1 });
  const oled = add('sn-ssd1306-oled-0-96in-i2c', 18, 3, 0);
  const r1 = add('resistor', 18, 11, 0, { value: '330' });
  const led = add('led', 24, 11, 0, { color: 'green' });
  const r2 = add('resistor', 18, 15, 0, { value: '10k' });
  const btn = add('button', 25, 14, 0);
  wire(pin(esp, '3V3'), pin(oled, 'VCC'), 'red');
  wire(pin(esp, 'GND'), pin(oled, 'GND'), 'black');
  const oScl = pin(oled, 'SCL'), oSda = pin(oled, 'SDA'), g22 = pin(esp, 'GPIO22'), g21 = pin(esp, 'GPIO21');
  wire(g22, oScl, 'yellow', 'top', 'wire', [[oScl.c, g22.r]]);       // bent: along the row, then up
  wire(g21, oSda, 'green', 'top', 'wire', [[oSda.c, g21.r]]);
  wire(pin(esp, 'GPIO2'), pin(r1, '1'), 'orange');
  wire(pin(r1, '2'), pin(led, 'A'), 'orange', 'bottom');
  const gnds = worldPins(esp).filter(p => p.n === 'GND');
  wire(pin(led, 'K'), gnds[0], 'black', 'bottom');
  wire(pin(esp, 'GPIO4'), pin(r2, '1'), 'blue');
  wire(pin(r2, '2'), pin(btn, 'A1'), 'blue', 'bottom');
  wire(pin(btn, 'B1'), gnds[1], 'black', 'bottom');
  const sda = pin(oled, 'SDA'), scl = pin(oled, 'SCL');
  proj.labels[holeKey(sda.c, sda.r)] = 'I2C_SDA';
  proj.labels[holeKey(scl.c, scl.r)] = 'I2C_SCL';
  proj.notes = 'Demo: ESP32 DevKit V1 plugged into two socket strips, SSD1306 OLED on I2C, an LED on GPIO2 and a button on GPIO4.';
  return proj;
}

/* ===================================================================== 3D */
let V3 = null;
const api3d = () => ({ BOARD_STYLES, WIRE_COLORS, LED_COLORS, BUTTON_COLORS, propsOf, localPins, bodySpec, partOutline, worldPins, wirePath, lineHoles, resistorBands, parseOhms });
async function enter3D() {
  if (S.ui.mode3d) return;
  const btn = $('#btn3d');
  btn.disabled = true; btn.textContent = 'Loading 3D…';
  try {
    const mod = await import(window.SP.static + 'js/view3d.js');      // loaded only now; the editor never needs it
    S.ui.pending = null; S.drag = null; drawOverlay();
    V3 = mod.open($('#view3d'), { P: JSON.parse(JSON.stringify(P())), DEFS, api: api3d() }, {
      onExit: exit3D, onShot: b => download(b, fileSafe(P().name) + '_3d.png'),
      onGlb: (blob, st) => { download(blob, fileSafe(P().name) + '_3d.glb'); toast(`Exported one .glb file (${(blob.size / 1048576).toFixed(1)} MB, in colour). In PowerPoint: Insert > 3D Models > This Device.${st.skippedInstanced ? ' Hole and pad discs were left out to keep it small.' : ''}`, 'ok'); },
      onGlbError: err => toast('3D export failed: ' + err.message, 'err'),
    });
    S.ui.mode3d = true;
    $('#stage').classList.add('is3d'); document.body.classList.add('mode3d');
    btn.textContent = 'Back to 2D';
    $('#stHint').textContent = '3D view: drag to orbit, wheel to zoom, right-drag to pan. Edit in 2D, then come back.';
  } catch (e) {
    btn.textContent = 'View in 3D';
    toast('3D view could not start: ' + e.message, 'err');
  } finally { btn.disabled = false; }
}
function exit3D() {
  if (V3) { V3.dispose(); V3 = null; }
  S.ui.mode3d = false;
  $('#stage').classList.remove('is3d'); document.body.classList.remove('mode3d');
  $('#btn3d').textContent = 'View in 3D';
  $('#stHint').textContent = HINTS[S.ui.tool] || '';
}
$('#btn3d').addEventListener('click', () => (S.ui.mode3d ? exit3D() : enter3D()));
$('#optOrtho').addEventListener('change', e => { S.ui.ortho = e.target.checked; drawOverlay(); });

/* ============================================================== WIRING UI */
function buildSwatches() {
  $('#swatches').innerHTML = Object.entries(WIRE_COLORS).map(([k, v]) => `<button class="sw${S.ui.wireColor === k ? ' on' : ''}" data-color="${k}" title="${k}" aria-label="${k}" style="background:${v}"></button>`).join('');
}
$('#swatches').addEventListener('click', e => { const b = e.target.closest('[data-color]'); if (b) { S.ui.wireColor = b.dataset.color; buildSwatches(); drawOverlay(); } });
$('#sideSeg').addEventListener('click', e => { const b = e.target.closest('[data-side]'); if (b) { S.ui.wireSide = b.dataset.side; $$('#sideSeg button').forEach(x => x.classList.toggle('on', x === b)); } });
$('#toolSeg').addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
$('#viewSeg').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
$('#optTracks').addEventListener('change', e => { S.ui.showTracks = e.target.checked; refresh(false); });
$('#optPins').addEventListener('change', e => { S.ui.showPins = e.target.checked; refresh(false); });
$('#optRefs').addEventListener('change', e => { S.ui.showRefs = e.target.checked; refresh(false); });
$('#zIn').addEventListener('click', () => { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.25); });
$('#zOut').addEventListener('click', () => { const r = cv.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 0.8); });
$('#zFit').addEventListener('click', fitView);
window.addEventListener('resize', () => schedule(applyView));

/* ================================================================== INIT */
async function init() {
  try {
    const [lib, custom] = await Promise.all([api('/api/library'), api('/api/custom').catch(() => [])]);
    S.lib = lib; S.custom = custom;
  } catch (e) {
    toast('Could not load the parts library: ' + e.message, 'err');
    return;
  }
  rebuildDefs();
  let restored = false;
  try {
    const raw = localStorage.getItem('solderplan.autosave');
    if (raw) { const o = JSON.parse(raw); if (o && o.board && o.parts && o.parts.length) { adoptProject(o); restored = true; S.dirty = true; } }
  } catch (e) { /* ignore corrupt autosave */ }
  buildSwatches(); buildLibrary(); setTool('select'); setTab('board');
  refresh();
  fitView();
  if (restored) toast('Restored your last session. Use New for a blank board.', 'ok');
  else if (!P().parts.length) $('#stHint').textContent = 'Pick a part on the left to begin, or open Help for a 1-minute tour.';
}
init();
