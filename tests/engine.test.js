// Run with:  node --test tests/engine.test.js
// Tests the browser engine (static/js/core.js) headlessly against the real parts library.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const core = require(path.join(__dirname, '..', 'static', 'js', 'core.js'));

const root = path.join(__dirname, '..');
const py = process.platform === 'win32' ? 'python' : 'python3';
const lib = JSON.parse(execFileSync(py, ['-c', 'import library,json;print(json.dumps(library.build_library()))'], { cwd: root, maxBuffer: 1 << 28 }).toString());
const defs = Object.fromEntries(lib.parts.map(p => [p.id, p]));
core.setDefs(defs);

function board(type = 'perf', cols = 20, rows = 12) {
  const P = core.newProject('t');
  P.board.type = type; P.board.cols = cols; P.board.rows = rows;
  return P;
}
let uid = 1;
function add(P, def, x, y, rot = 0, props = {}) {
  const d = defs[def];
  const p = { id: uid++, def, x, y, rot, ref: core.nextRef(P, d.prefix || 'U'), props: Object.assign({}, d.defaults, props), pinNames: {} };
  P.parts.push(p);
  return p;
}
const wire = (P, x1, y1, x2, y2, kind = 'wire') => P.wires.push({ id: uid++, kind, side: 'top', color: 'red', x1, y1, x2, y2 });
const netOf = (an, ref, pin) => an.nets.find(n => n.pins.some(p => p.ref === ref && p.n === pin));

test('perfboard holes are isolated; a wire joins them', () => {
  const P = board('perf');
  const r = add(P, 'resistor', 2, 2);          // pins at (2,2) and (6,2)
  let an = core.analyze(P);
  assert.notEqual(netOf(an, r.ref, '1'), netOf(an, r.ref, '2'));
  const led = add(P, 'led', 2, 6);              // A at (2,6)
  wire(P, 6, 2, 2, 6);
  an = core.analyze(P);
  assert.equal(netOf(an, r.ref, '2'), netOf(an, led.ref, 'A'));
});

test('veroboard strips connect along rows and stop at cuts', () => {
  const P = board('vero_h');
  const r = add(P, 'resistor', 2, 2);          // (2,2)-(6,2) same strip
  const joined = core.analyze(P);
  assert.equal(netOf(joined, r.ref, '1'), netOf(joined, r.ref, '2'));
  P.board.cuts = ['4,2'];
  const an = core.analyze(P);
  assert.notEqual(netOf(an, r.ref, '1'), netOf(an, r.ref, '2'));
});

test('veroboard vertical strips run down columns', () => {
  const P = board('vero_v');
  const a = add(P, 'led', 3, 2), b = add(P, 'led', 3, 7);
  const an = core.analyze(P);
  assert.equal(netOf(an, a.ref, 'A'), netOf(an, b.ref, 'A'));
  assert.notEqual(netOf(an, a.ref, 'A'), netOf(an, a.ref, 'K'));
});

test('tri-pad groups of three holes', () => {
  const P = board('tri');
  const a = add(P, 'led', 0, 1), b = add(P, 'led', 2, 4);   // A at col 0, b.A at col 2 -> row differs
  const c = add(P, 'led', 2, 1);                             // same row as a, cols 2 and 3: A in group 0, K in group 1
  const an = core.analyze(P);
  assert.equal(netOf(an, a.ref, 'A'), netOf(an, c.ref, 'A'));   // cols 0 and 2 share a pad
  assert.notEqual(netOf(an, c.ref, 'A'), netOf(an, c.ref, 'K')); // col 3 starts the next pad
  assert.ok(b);
});

test('solder trace joins every hole along its line', () => {
  const P = board('perf');
  const a = add(P, 'led', 1, 1), b = add(P, 'led', 5, 1);
  wire(P, 2, 1, 5, 1, 'solder');                // K of a (2,1) .. A of b (5,1)
  const an = core.analyze(P);
  assert.equal(netOf(an, a.ref, 'K'), netOf(an, b.ref, 'A'));
});

test('GND tied to a supply pin is reported as a short', () => {
  const P = board('perf', 30, 20);
  const esp = add(P, 'esp32-devkit-v1-30-pin-doit', 1, 1);
  const g = core.worldPins(esp).find(p => p.n === 'GND'), v = core.worldPins(esp).find(p => p.n === '3V3');
  wire(P, g.c, g.r, v.c, v.r);
  const an = core.analyze(P);
  assert.ok(an.checks.some(c => c.level === 'error' && /Short/.test(c.msg)), JSON.stringify(an.checks));
});

test('modules tie duplicate GND pins together internally', () => {
  const P = board('perf', 20, 20);
  const esp = add(P, 'esp32-devkit-v1-30-pin-doit', 1, 1);
  const gnds = core.worldPins(esp).filter(p => p.n === 'GND');
  assert.equal(gnds.length, 2);
  const an = core.analyze(P);
  assert.equal(an.netAt(gnds[0].c, gnds[0].r), an.netAt(gnds[1].c, gnds[1].r));
});

test('pins off the board are errors', () => {
  const P = board('perf', 6, 6);
  add(P, 'esp32-devkit-v1-30-pin-doit', 1, 1);
  assert.ok(core.analyze(P).checks.some(c => c.level === 'error' && /off the board/.test(c.msg)));
});

test('net labels name nets; conflicting labels warn', () => {
  const P = board('vero_h');
  const r = add(P, 'resistor', 2, 2);
  P.labels['3,2'] = 'SIGNAL';
  assert.equal(netOf(core.analyze(P), r.ref, '1').name, 'SIGNAL');
  P.labels['5,2'] = 'OTHER';
  assert.ok(core.analyze(P).checks.some(c => /Conflicting/.test(c.msg)));
});

test('plugged modules over sockets do not raise shared-hole warnings', () => {
  const P = board('perf', 20, 20);
  add(P, 'header-female', 2, 2, 1, { pins: 15 });
  add(P, 'esp32-devkit-v1-30-pin-doit', 2, 2, 0, { plugged: true });
  assert.ok(!core.analyze(P).checks.some(c => /Hole/.test(c.msg)));
});

test('solder-side parts are mirrored, may overlap top parts, and are perfboard-only', () => {
  const P = board('perf', 20, 12);
  const top = add(P, 'led', 5, 5);
  const back = add(P, 'led', 5, 5);              // same footprint, other face
  back.side = 'bottom';
  const a = core.worldPins(top).map(p => p.c), b = core.worldPins(back).map(p => p.c);
  assert.deepEqual(a, [5, 6]);
  assert.deepEqual(b, [5, 4]);                    // mirrored about the anchor
  const bb = core.partBBox(back);
  assert.ok(bb.x0 < 5 && bb.x1 <= 6);
  // opposite faces do not raise an overlap warning
  const P2 = board('perf', 20, 12);
  const m1 = add(P2, 'sn-bme280-i2c-spi', 4, 3), m2 = add(P2, 'sn-bme280-i2c-spi', 12, 3);
  m2.x = 4; m2.y = 4; m2.side = 'bottom';
  assert.ok(!core.analyze(P2).checks.some(c => /overlap/.test(c.msg)), 'no overlap across faces');
  m2.side = 'top';
  assert.ok(core.analyze(P2).checks.some(c => /overlap/.test(c.msg)), 'overlap on one face');
  // stripboard has copper on one face only
  const P3 = board('vero_h'); const q = add(P3, 'led', 5, 5); q.side = 'bottom';
  assert.ok(core.analyze(P3).checks.some(c => c.level === 'error' && /solder side/.test(c.msg)));
  assert.ok(m1);
});

test('solder-side parts show joints on the component view and solid bodies on the solder view', () => {
  const P = board('perf', 20, 12);
  const q = add(P, 'led', 5, 5); q.side = 'bottom';
  const top = core.sceneToSvg(P, 'top', {}), bot = core.sceneToSvg(P, 'bottom', {});
  assert.ok(top.includes('url(#spSolder)') && /opacity="0.22"/.test(top));
  assert.ok(!/opacity="0.22"/.test(bot));
});

test('wires can bend: only the ends connect, solder traces join every hole they cover', () => {
  const P = board('perf', 20, 12);
  const a = add(P, 'led', 1, 1), b = add(P, 'led', 8, 6);        // a.K (2,1) ... b.A (8,6)
  P.wires.push({ id: uid++, kind: 'wire', side: 'top', color: 'red', x1: 2, y1: 1, x2: 8, y2: 6, via: [[2, 6]] });
  let an = core.analyze(P);
  assert.equal(netOf(an, a.ref, 'K'), netOf(an, b.ref, 'A'));
  assert.deepEqual(core.wirePath(P.wires[0]), [[2, 1], [2, 6], [8, 6]]);
  const P2 = board('perf', 20, 12);
  const c = add(P2, 'led', 1, 1), d = add(P2, 'led', 6, 4);
  const onRun = add(P2, 'led', 2, 3);                            // A at (2,3): on the vertical leg of the trace
  const off = add(P2, 'led', 4, 2);                              // A at (4,2): not on the trace
  P2.wires.push({ id: uid++, kind: 'solder', side: 'bottom', x1: 2, y1: 1, x2: 6, y2: 4, via: [[2, 4]] });   // down column 2, then along row 4
  an = core.analyze(P2);
  assert.equal(netOf(an, c.ref, 'K'), netOf(an, d.ref, 'A'));    // (2,1) .. (2,4) .. (6,4)
  assert.equal(netOf(an, c.ref, 'K'), netOf(an, onRun.ref, 'A'));
  assert.notEqual(netOf(an, c.ref, 'K'), netOf(an, off.ref, 'A'));
});

test('wire with a bend off the board is an error', () => {
  const P = board('perf', 10, 10);
  P.wires.push({ id: uid++, kind: 'wire', side: 'top', color: 'red', x1: 1, y1: 1, x2: 5, y2: 5, via: [[30, 1]] });
  assert.ok(core.analyze(P).checks.some(c => c.level === 'error' && /off the board/.test(c.msg)));
});

test('body length/width overrides resize the body and the selection box, not the pins', () => {
  const P = board('perf', 30, 12);
  const r = add(P, 'resistor', 2, 5);
  const base = core.partBBox(r), pins0 = core.worldPins(r).map(p => [p.c, p.r]);
  r.props.bodyL = 20; r.props.bodyW = 8;                           // mm
  const def = defs.resistor, lp = core.localPins(r, def), sp = core.bodySpec(def, lp, core.propsOf(r, def));
  assert.ok(Math.abs(sp.L * 2.54 - 20) < 1e-9 && Math.abs(sp.W * 2.54 - 8) < 1e-9);
  assert.ok(sp.base.L < sp.L);
  const big = core.partBBox(r);
  assert.ok(big.y1 - big.y0 > base.y1 - base.y0, 'taller selection box');
  assert.deepEqual(core.worldPins(r).map(p => [p.c, p.r]), pins0);
  assert.ok(core.sceneToSvg(P, 'top', {}).includes('scale('));
  const m = add(P, 'sn-bme280-i2c-spi', 12, 4);                    // modules resize their outline instead
  const o0 = core.partOutline(defs[m.def], core.localPins(m, defs[m.def]), core.propsOf(m, defs[m.def]));
  m.props.bodyL = 30; m.props.bodyW = 20;
  const o1 = core.partOutline(defs[m.def], core.localPins(m, defs[m.def]), core.propsOf(m, defs[m.def]));
  assert.ok(Math.abs(o1.w * 2.54 - 30) < 1e-9 && Math.abs(o1.h * 2.54 - 20) < 1e-9);
  assert.ok(Math.abs((o1.x + o1.w / 2) - (o0.x + o0.w / 2)) < 1e-9, 'stays centred');
});

test('tactile button cap colour is a property and shows in the drawing', () => {
  const P = board('perf', 12, 10);
  const b = add(P, 'button', 3, 3, 0, { color: 'red' });
  assert.ok(core.sceneToSvg(P, 'top', {}).includes(core.BUTTON_COLORS.red));
  b.props.color = 'blue';
  const svg = core.sceneToSvg(P, 'top', {});
  assert.ok(svg.includes(core.BUTTON_COLORS.blue) && !svg.includes(core.BUTTON_COLORS.red));
  assert.equal(core.partValue(b), 'blue cap');
});

test('explain(): lists every connected point with the route that joins it', () => {
  const P = board('vero_h', 20, 12);
  const r = add(P, 'resistor', 2, 2);                                  // (2,2)-(6,2) share strip C
  const led = add(P, 'led', 9, 2);                                     // A (9,2), K (10,2) - same strip
  const far = add(P, 'led', 4, 8);                                     // A (4,8) on strip I
  P.wires.push({ id: uid++, kind: 'wire', side: 'top', color: 'yellow', x1: 10, y1: 2, x2: 4, y2: 8, via: [[10, 8]] });
  const an = core.analyze(P);
  const e = an.explain(2, 2);                                          // click R1 pin 1
  const lbl = p => p.label;
  assert.equal(e.hole, 'C3');
  const labels = e.points.map(lbl);
  for (const want of [`${r.ref}.1`, `${r.ref}.2`, `${led.ref}.A`, `${led.ref}.K`, `${far.ref}.A`]) assert.ok(labels.includes(want), `${want} missing from ${labels}`);
  const toFar = e.points.find(p => p.label === `${far.ref}.A`);
  assert.deepEqual(toFar.via, ['strip C', 'yellow wire (component side)']);          // the wire lands right on this pin
  assert.deepEqual(toFar.holes[0], [2, 2]);
  assert.deepEqual(toFar.holes[toFar.holes.length - 1], [4, 8]);
  const hop = e.points.find(p => p.label === `${far.ref}.K`);                          // its other lead is one hole along strip I
  assert.deepEqual(hop.via, ['strip C', 'yellow wire (component side)', 'strip I']);
  assert.equal(e.points.find(p => p.label === `${r.ref}.1`).steps, 0);        // same hole as the click
  assert.equal(e.points.filter(p => p.kind === 'wire').length, 0, 'wire ends that sit on a pin are not listed twice');
  assert.ok(e.points.every((p, i, a) => i === 0 || a[i - 1].steps <= p.steps), 'nearest first');
  // a cut isolates: pins beyond the cut are no longer listed
  P.board.cuts = ['7,2'];
  const cut = core.analyze(P).explain(2, 2);
  assert.ok(!cut.points.some(p => p.label === `${led.ref}.A`) || cut.points.find(p => p.label === `${led.ref}.A`).via.some(v => /wire/.test(v)));
  // an unused hole reports nothing connected
  const strip = core.analyze(P).explain(15, 10);                        // unused strip: copper only, no pins or wires on it
  assert.equal(strip.points.length, 0); assert.equal(strip.holeCount, 20);
  P.board.cuts = ['14,10', '16,10'];
  const lone = core.analyze(P).explain(15, 10);                         // cut on both sides: truly isolated
  assert.equal(lone.points.length, 0); assert.equal(lone.holeCount, 1);
  assert.equal(core.analyze(P).explain(-1, 0), null);
});

test('explain(): solder traces, button internals and module ties are named', () => {
  const P = board('perf', 20, 14);
  const b = add(P, 'button', 2, 2);                                    // A1 (2,2) joined to A2 (2,5) inside the switch
  const a = add(P, 'led', 8, 2), z = add(P, 'led', 12, 2);
  P.wires.push({ id: uid++, kind: 'solder', side: 'bottom', x1: 9, y1: 2, x2: 12, y2: 2, via: [] });
  let e = core.analyze(P).explain(2, 2);
  const a2 = e.points.find(p => p.label === `${b.ref}.A2`);
  assert.ok(a2 && /internal link/.test(a2.via[0]), JSON.stringify(a2 && a2.via));
  e = core.analyze(P).explain(9, 2);                                   // a.K ... solder ... z.A
  const zA = e.points.find(p => p.label === `${z.ref}.A`);
  assert.deepEqual(zA.via, ['solder trace', 'solder trace', 'solder trace']);
  assert.ok(a);
  const P3 = board('vero_h', 20, 12); const q = add(P3, 'led', 2, 2);
  P3.wires.push({ id: uid++, kind: 'wire', side: 'top', color: 'green', x1: 2, y1: 2, x2: 8, y2: 9, via: [] });   // ends on an empty hole
  const junction = core.analyze(P3).explain(2, 2).points.find(p => p.kind === 'wire');
  assert.ok(junction && junction.c === 8 && junction.r === 9, 'wire end on an empty hole is a listed junction');
  assert.ok(q);
  const P2 = board('perf', 30, 20);
  const esp = add(P2, 'esp32-devkit-v1-30-pin-doit', 1, 1);
  const g = core.worldPins(esp).filter(p => p.n === 'GND');
  const e2 = core.analyze(P2).explain(g[0].c, g[0].r);
  const other = e2.points.find(p => p.label === `${esp.ref}.GND` && !(p.c === g[0].c && p.r === g[0].r));
  assert.ok(other && /joins its GND pins/.test(other.via[0]), JSON.stringify(other && other.via));
});

test('resistor colour codes', () => {
  const same = (a, b) => assert.deepEqual(a, b);
  const C = { black: '#151515', brown: '#7b3f00', red: '#e53935', orange: '#fb8c00', yellow: '#fdd835', green: '#43a047', blue: '#1e88e5', violet: '#8e24aa', gold: '#d4af37', silver: '#c0c0c0' };
  same(core.resistorBands(220, '5%'), [C.red, C.red, C.brown, C.gold]);
  same(core.resistorBands(4700, '5%'), [C.yellow, C.violet, C.red, C.gold]);
  same(core.resistorBands(4.7, '5%'), [C.yellow, C.violet, C.gold, C.gold]);
  same(core.resistorBands(10e6, '5%'), [C.brown, C.black, C.blue, C.gold]);
  assert.equal(core.parseOhms('4k7'), 4700);
  assert.equal(core.parseOhms('2.2M'), 2.2e6);
  assert.equal(core.parseOhms('330 Ω'), 330);
  assert.ok(Number.isNaN(core.parseOhms('abc')));
});

test('hole names read like a spreadsheet', () => {
  assert.equal(core.holeName(0, 0), 'A1');
  assert.equal(core.holeName(11, 3), 'D12');
  assert.equal(core.holeName(0, 26), 'AA1');
});

test('every library part analyses and renders on both sides, at all rotations', () => {
  for (const d of lib.parts) {
    for (let rot = 0; rot < 4; rot++) {
      const P = board('perf', 70, 70);
      P.parts.push({ id: 1, def: d.id, x: 30, y: 30, rot, ref: 'X1', props: Object.assign({}, d.defaults), pinNames: {} });
      core.analyze(P);
      if (rot === 1) P.parts[0].side = 'bottom';
      for (const view of ['top', 'bottom']) {
        const svg = core.sceneToSvg(P, view, { showTracks: true, showPins: true, showRefs: true });
        assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), d.id);
        assert.ok(!/undefined|NaN/.test(svg), `${d.id} rot ${rot} ${view}: bad number in SVG`);
      }
    }
  }
});
