// Run with:  node --test tests/view3d.test.mjs
// Builds the 3D scene graph headlessly (no WebGL needed) and checks it is sane for every library part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const threeUrl = pathToFileURL(path.join(root, 'static/vendor/three/three.module.js')).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){ if(s==='three') return {url:${JSON.stringify(threeUrl)}, shortCircuit:true}; return n(s,c);}`));
const THREE = await import('three');
const { buildScene, cameraFor, exportOBJ, makeZip, buildObjZip, bakeForGLB, exportGLB } = await import(pathToFileURL(path.join(root, 'static/js/view3d.js')).href);
const core = createRequire(import.meta.url)(path.join(root, 'static/js/core.js'));
const py = process.platform === 'win32' ? 'python' : 'python3';
const lib = JSON.parse(execFileSync(py, ['-c', 'import library,json;print(json.dumps(library.build_library()))'], { cwd: root, maxBuffer: 1 << 28 }).toString());
const defs = Object.fromEntries(lib.parts.map(p => [p.id, p]));
core.setDefs(defs);
const api = core;

function project(type = 'perf') {
  const P = core.newProject('t3d'); P.board.type = type; P.board.cols = 40; P.board.rows = 30; return P;
}
let uid = 1;
const add = (P, def, x, y, rot = 0, props = {}, side) => {
  const p = { id: uid++, def, x, y, rot, side, ref: core.nextRef(P, defs[def].prefix || 'U'), props: Object.assign({}, defs[def].defaults, props), pinNames: {} };
  P.parts.push(p); return p;
};
const finite = box => [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite);

test('an empty board is a 1.6 mm slab with the right footprint', () => {
  const P = project();
  const { root: r, bounds } = buildScene(THREE, { P, DEFS: defs, api });
  const box = new THREE.Box3().setFromObject(r);
  assert.ok(finite(box));
  assert.ok(Math.abs(bounds.W - 39 * 2.54) < 1e-6);
  assert.ok(box.min.y <= -1.6 && box.max.y < 1);                 // nothing sticks up on an empty board
});

test('parts stand on top of the board and solder-side parts hang below it', () => {
  const P = project();
  const top = add(P, 'cap-electrolytic', 5, 5);
  const back = add(P, 'cap-electrolytic', 15, 5, 0, {}, 'bottom');
  const { root: r } = buildScene(THREE, { P, DEFS: defs, api });
  const groups = r.children.filter(o => o.isGroup && !o.name.startsWith('Joints_'));      // part groups (each part also gets a Joints_ group)
  assert.equal(groups.length, 2);
  const [g1, g2] = groups, b1 = new THREE.Box3().setFromObject(g1), b2 = new THREE.Box3().setFromObject(g2);
  assert.ok(b1.max.y > 8, 'top part is tall above the board');
  assert.ok(b2.min.y < -8, 'bottom part hangs below the board');
  assert.ok(Math.abs(g2.position.x - 15 * 2.54) < 1e-9);
  assert.ok(top && back);
});

test('wires with bends become tubes at the bend points', () => {
  const P = project();
  P.wires.push({ id: 90, kind: 'wire', side: 'top', color: 'red', x1: 2, y1: 2, x2: 10, y2: 8, via: [[10, 2]] });
  const count = root => { let n = 0; root.traverse(o => { if (o.isMesh) n++; }); return n; };
  const before = count(buildScene(THREE, { P: project(), DEFS: defs, api }).root);
  const scene = buildScene(THREE, { P, DEFS: defs, api });
  assert.ok(count(scene.root) - before >= 5, `expected rods and joints, got ${count(scene.root) - before}`);
  assert.ok(scene.root.children.some(o => o.name === 'Wire_90_red'), 'the wire is one named group');
});

test('button cap colour reaches the material', () => {
  const P = project();
  add(P, 'button', 5, 5, 0, { color: 'green' });
  const { root: r } = buildScene(THREE, { P, DEFS: defs, api });
  const colours = new Set(); r.traverse(o => { if (o.material && o.material.color) colours.add(o.material.color.getHexString()); });
  assert.ok(colours.has(new THREE.Color(core.BUTTON_COLORS.green).getHexString()));
});

test('length / width / height overrides change the 3D size', () => {
  const mk = props => { const P = project(); add(P, 'cap-electrolytic', 5, 5, 0, props); return new THREE.Box3().setFromObject(buildScene(THREE, { P, DEFS: defs, api }).root.children.find(o => o.isGroup)); };
  const a = mk({}), b = mk({ bodyH: 25 });
  assert.ok(b.max.y - b.min.y > a.max.y - a.min.y + 8);
});

test('every library part builds finite geometry at every rotation, on both faces', () => {
  for (const d of lib.parts) {
    for (const [rot, side] of [[0, undefined], [1, 'bottom'], [2, undefined], [3, 'bottom']]) {
      const P = project();
      add(P, d.id, 20, 15, rot, {}, side);
      const { root: r } = buildScene(THREE, { P, DEFS: defs, api });
      const g = r.children.find(o => o.isGroup);
      assert.ok(g && g.children.length > 0, `${d.id}: nothing built`);
      assert.ok(finite(new THREE.Box3().setFromObject(g)), `${d.id} rot ${rot}: bad bounds`);
    }
  }
});

test('3D has one top/underside toggle: both cameras look at the board, on opposite faces', () => {
  const top = cameraFor('top', 80, 40, 25), under = cameraFor('under', 80, 40, 25);
  assert.ok(top.y > 0 && under.y < 0);
  assert.ok(Math.abs(top.y) === Math.abs(under.y));
  assert.ok(Math.abs(top.z - 25) > 0 && Math.sign(top.z - 25) === -Math.sign(under.z - 25));   // mirrored offset keeps rows running downward
  assert.equal(top.x, 40);
});

test('wire ends are soldered: a joint on the far face and a fillet where the wire enters', () => {
  const P = project();
  P.wires.push({ id: 91, kind: 'wire', side: 'top', color: 'red', x1: 3, y1: 3, x2: 9, y2: 3, via: [[9, 3]] });
  P.wires.push({ id: 92, kind: 'wire', side: 'bottom', color: 'blue', x1: 3, y1: 8, x2: 9, y2: 8, via: [] });
  const { root: r } = buildScene(THREE, { P, DEFS: defs, api });
  const joints = [];
  r.traverse(o => { if (o.isMesh && o.geometry.type === 'SphereGeometry' && o.material.metalness > 0.8) joints.push(o.position); });
  const at = (c, row, y) => joints.some(p => Math.abs(p.x - c * 2.54) < 1e-6 && Math.abs(p.z - row * 2.54) < 1e-6 && Math.abs(p.y - y) < 1e-6);
  for (const [c, row] of [[3, 3], [9, 3]]) {                       // component-side wire: joint underneath, fillet on top
    assert.ok(at(c, row, -1.6 - 0.05), `underside joint at ${c},${row}`);
    assert.ok(at(c, row, 0.05), `top fillet at ${c},${row}`);
  }
  for (const [c, row] of [[3, 8], [9, 8]]) {                       // solder-side wire: joint on top, fillet underneath
    assert.ok(at(c, row, 0.05) && at(c, row, -1.6 - 0.05), `both faces at ${c},${row}`);
  }
  assert.ok(!at(9, 5, 0.05), 'no joint where nothing is soldered');
  // a wire bend is routing, not a joint
  P.wires.length = 1;
  const joints2 = []; buildScene(THREE, { P, DEFS: defs, api }).root.traverse(o => { if (o.isMesh && o.geometry.type === 'SphereGeometry' && o.material.metalness > 0.8) joints2.push(o); });
  assert.equal(joints2.length, 4, 'two ends x two faces');
});

/* ------------------------------------------------------------------ OBJ export */
const sceneFor = P => { const r = buildScene(THREE, { P, DEFS: defs, api }); return { ...r, off: [-r.bounds.cx, 0, -r.bounds.cz] }; };
const hexToRgb = h => { const c = new THREE.Color(h); const o = {}; c.getRGB(o, THREE.SRGBColorSpace); return [o.r, o.g, o.b]; };
const kdOf = (mtl, name) => { const blk = mtl.split('newmtl ').find(b => b.startsWith(name + '\n')); return blk.match(/Kd ([\d. ]+)/)[1].trim().split(' ').map(Number); };
const near = (a, b, e = 0.0007) => a.every((x, i) => Math.abs(x - b[i]) <= e);
function parseObj(text) {
  const v = [], faces = [], objects = [];
  let cur = null;
  for (const line of text.split('\n')) {
    const t = line.split(' ');
    if (t[0] === 'v') v.push(t.slice(1).map(Number));
    else if (t[0] === 'o') { cur = { name: t[1], mtl: null, faces: 0, idx: new Set() }; objects.push(cur); }
    else if (t[0] === 'usemtl') cur.mtl = t[1];
    else if (t[0] === 'f') { cur.faces++; const f = t.slice(1).map(x => +x.split('/')[0]); f.forEach(i => cur.idx.add(i)); faces.push(f); }
  }
  const vertsOf = o => [...o.idx].map(i => v[i - 1]);
  return { v, faces, objects, vertsOf };
}
function sample() {
  const P = project();
  add(P, 'led', 5, 5, 0, { color: 'green' }); add(P, 'button', 12, 5, 0, { color: 'red' }); add(P, 'resistor', 5, 10, 0, { value: '330' });
  add(P, 'sn-sharp-gp2y0e02b-ir-distance-i2c', 20, 12, 0, {}, 'bottom');
  P.wires.push({ id: 91, kind: 'wire', side: 'top', color: 'blue', x1: 3, y1: 3, x2: 9, y2: 3, via: [[9, 3]] });
  return P;
}

test('OBJ export is structurally valid: every face index exists, every material is defined, no NaN', () => {
  const { root: r, off } = sceneFor(sample());
  const out = exportOBJ(r, { name: 'My Board', offset: off });
  const { v, faces, objects } = parseObj(out.obj);
  assert.ok(out.obj.startsWith('# SolderPlan 3D export') && /^mtllib My_Board\.mtl$/m.test(out.obj));
  assert.equal(v.length, out.stats.vertices); assert.equal(faces.length, out.stats.faces);
  assert.ok(v.every(p => p.length === 3 && p.every(Number.isFinite)), 'finite vertices');
  assert.ok(faces.every(f => f.length === 3 && f.every(i => i >= 1 && i <= v.length)), 'face indices in range');
  const defined = new Set([...out.mtl.matchAll(/^newmtl (\S+)/gm)].map(m => m[1]));
  assert.ok(objects.every(o => o.mtl && defined.has(o.mtl)), 'every usemtl has a newmtl');
  assert.equal(objects.length, out.stats.objects); assert.equal(defined.size, out.stats.materials);
});

test('OBJ export keeps the original colours (sRGB), opacity and emissive glow', () => {
  const { root: r, off } = sceneFor(sample());
  const out = exportOBJ(r, { name: 'x', offset: off });
  const find = (hex) => { const want = hexToRgb(hex); return out.mtl.split('newmtl ').slice(1).find(b => near(b.match(/Kd ([\d. ]+)/)[1].trim().split(' ').map(Number), want)); };
  for (const [what, hex] of [['green LED', core.LED_COLORS.green], ['red button cap', core.BUTTON_COLORS.red], ['blue wire', core.WIRE_COLORS.blue], ['board', core.BOARD_STYLES.green.board], ['pad copper', core.BOARD_STYLES.green.copper]]) assert.ok(find(hex), `${what} colour ${hex} present in the MTL`);
  const led = find(core.LED_COLORS.green);
  assert.match(led, /^d 0\.88$/m, 'LED stays translucent');
  assert.ok(Math.max(...led.match(/Ke ([\d. ]+)/)[1].trim().split(' ').map(Number)) > 0.05, 'LED glow is written as Ke');
  const cu = find(core.BOARD_STYLES.green.copper);
  assert.match(cu, /^Pm 0\.6$/m); assert.match(cu, /^Pr 0\.35$/m);                       // metalness and roughness survive
});

test('OBJ export is in millimetres, centred on the board, Y up, with named objects', () => {
  const P = sample(), { root: r, bounds, off } = sceneFor(P);
  const out = exportOBJ(r, { name: 'x', offset: off }), { v, objects, vertsOf } = parseObj(out.obj);
  const board = objects.find(o => o.name === 'Board'); assert.ok(board, 'Board object');
  const bv = vertsOf(board), xs = bv.map(p => p[0]), ys = bv.map(p => p[1]), zs = bv.map(p => p[2]);
  const W = (P.board.cols - 1 + 1.8) * 2.54, H = (P.board.rows - 1 + 1.8) * 2.54;
  assert.ok(Math.abs(Math.max(...xs) - W / 2) < 0.01 && Math.abs(Math.min(...xs) + W / 2) < 0.01, 'board is W mm wide and centred on X');
  assert.ok(Math.abs(Math.max(...zs) - H / 2) < 0.01 && Math.abs(Math.min(...zs) + H / 2) < 0.01, 'board is H mm deep and centred on Z');
  assert.ok(Math.abs(Math.max(...ys)) < 1e-6 && Math.abs(Math.min(...ys) + 1.6) < 1e-6, 'top surface at Y = 0, 1.6 mm thick');
  for (const ref of P.parts.map(p => p.ref)) assert.ok(objects.some(o => o.name.startsWith(ref + '_') || o.name.includes('.' + ref + '_') || o.name.startsWith('Joints_' + ref)), `an object is named after ${ref}`);
  assert.ok(objects.some(o => /^Wire_91_blue/.test(o.name)), 'wires are named with their colour');
  const back = P.parts.find(p => p.side === 'bottom'), bo = objects.filter(o => o.name.startsWith(back.ref + '_'));
  const ys2 = bo.flatMap(o => vertsOf(o).map(p => p[1]));
  assert.ok(Math.min(...ys2) < -8, 'a solder-side part hangs below the board');
});

test('OBJ export drops very large instanced hole/pad sets instead of making a giant file', () => {
  const P = project(); P.board.cols = 60; P.board.rows = 60;
  const { root: r } = sceneFor(P);
  const big = exportOBJ(r, { name: 'big', maxInstances: 1000 });
  assert.ok(big.stats.skippedInstanced >= 3600 * 2 && !/^o Holes_/m.test(big.obj) && /^o Board$/m.test(big.obj));
  const small = exportOBJ(sceneFor(project()).root, { name: 'small' });
  assert.equal(small.stats.skippedInstanced, 0); assert.match(small.obj, /^o Holes_top$/m);
});

test('OBJ export writes canvas textures as PNG files with UVs and map_Kd', () => {
  const fakePng = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
  const img = { width: 4, height: 4, toDataURL: () => fakePng };
  const group = new THREE.Group(); group.name = 'Label_test';
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial({ map: new THREE.Texture(img), transparent: true })));
  const out = exportOBJ(group, { name: 'tex' });
  assert.equal(out.textures.length, 1); assert.deepEqual([...out.textures[0].data.slice(0, 4)], [137, 80, 78, 71]);
  assert.match(out.mtl, new RegExp(`^map_Kd ${out.textures[0].name.replace('.', '\\.')}$`, 'm'));
  assert.match(out.mtl, new RegExp(`^map_d ${out.textures[0].name.replace('.', '\\.')}$`, 'm'), 'alpha map so the label background is transparent');
  assert.ok(/^vt /m.test(out.obj) && /^f \d+\/\d+\/\d+ /m.test(out.obj), 'faces reference texture coordinates');
});

test('mirrored (negative-determinant) meshes keep outward-facing triangles', () => {
  const g = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: 0x336699 }));
  g.add(m); g.scale.set(-1, 1, 1);                                          // a single mirror flips the winding
  const { v, faces } = parseObj(exportOBJ(g, { name: 'mir' }).obj);
  let inward = 0; for (const f of faces) { const [a, b, c] = f.map(i => v[i - 1]); const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])]; const ctr = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3); if (n[0] * ctr[0] + n[1] * ctr[1] + n[2] * ctr[2] < 0) inward++; }
  assert.equal(inward, 0, 'all triangles still face outward');
});

/** Minimal zip reader for the tests, independent of the writer. */
function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = {};
  let end = u8.length - 22; assert.equal(dv.getUint32(end, true), 0x06054b50, 'end-of-central-directory record');
  const n = dv.getUint16(end + 10, true); let p = dv.getUint32(end + 16, true);
  for (let i = 0; i < n; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), off = dv.getUint32(p + 42, true);
    const name = Buffer.from(u8.slice(p + 46, p + 46 + nl)).toString('utf8');
    assert.equal(dv.getUint32(off, true), 0x04034b50, 'local header');
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), raw = u8.slice(start, start + csize);
    const data = method === 8 ? new Uint8Array(zlib.inflateRawSync(Buffer.from(raw))) : raw;
    assert.equal(data.length, size, name + ' size'); if (zlib.crc32) assert.equal(zlib.crc32(Buffer.from(data)) >>> 0, crc, name + ' crc');
    files[name] = data; p += 46 + nl;
  }
  return files;
}

test('makeZip produces a valid archive (stored and deflated entries, UTF-8 names)', () => {
  const stored = makeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/é.bin', data: new Uint8Array([1, 2, 3]) }]);
  const f = readZip(stored); assert.equal(Buffer.from(f['a.txt']).toString(), 'hello'); assert.deepEqual([...f['dir/é.bin']], [1, 2, 3]);
  const raw = Buffer.from('abc'.repeat(500)), comp = new Uint8Array(zlib.deflateRawSync(raw));
  const z = readZip(makeZip([{ name: 'c.txt', data: new Uint8Array(raw), comp }])); assert.equal(Buffer.from(z['c.txt']).toString(), raw.toString());
});

test('buildObjZip returns a compressed zip holding the .obj, .mtl and a README that round-trip', async () => {
  const { root: r, off } = sceneFor(sample());
  const zip = await buildObjZip(r, { name: 'Round Trip', offset: off }), files = readZip(zip.bytes);
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'Round_Trip.mtl', 'Round_Trip.obj']);
  assert.equal(Buffer.from(files['Round_Trip.obj']).toString(), exportOBJ(r, { name: 'Round Trip', offset: off }).obj);
  assert.ok(zip.bytes.length < files['Round_Trip.obj'].length / 2, 'DEFLATE shrinks the OBJ by at least half');
  assert.match(Buffer.from(files['README.txt']).toString(), /millimetres/);
});

/* ------------------------------------------------------------------ GLB export (single file for PowerPoint) */
globalThis.FileReader ??= class {                                         // GLTFExporter needs FileReader to assemble the binary
  readAsArrayBuffer(b) { b.arrayBuffer().then(r => { this.result = r; this.onloadend && this.onloadend(); }); }
  readAsDataURL(b) { b.arrayBuffer().then(r => { this.result = `data:${b.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`; this.onloadend && this.onloadend(); }); }
};
function readGlb(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'magic "glTF"'); assert.equal(dv.getUint32(4, true), 2, 'version 2'); assert.equal(dv.getUint32(8, true), u8.length, 'declared length');
  const jl = dv.getUint32(12, true); assert.equal(dv.getUint32(16, true), 0x4e4f534a, 'JSON chunk');
  return JSON.parse(Buffer.from(u8.slice(20, 20 + jl)).toString('utf8'));
}
const toLinear = h => { const o = {}; new THREE.Color(h).getRGB(o, THREE.LinearSRGBColorSpace); return [o.r, o.g, o.b]; };
const matByColor = (j, hex) => j.materials.find(m => toLinear(hex).every((x, i) => Math.abs(m.pbrMetallicRoughness.baseColorFactor[i] - x) < 0.004));

test('GLB export is one valid binary glTF 2.0 file with no extensions', async () => {
  const { root: r } = sceneFor(sample());
  const out = await exportGLB(r, { name: 'My Board' }), j = readGlb(out.bytes);
  assert.equal(out.base, 'My_Board'); assert.equal(j.asset.version, '2.0');
  assert.ok(!j.extensionsUsed && !j.extensionsRequired, 'plain core glTF: nothing PowerPoint might not understand');
  assert.ok(!j.images && !(j.buffers || []).some(b => b.uri), 'no external files');
  assert.ok(j.meshes.length > 20 && j.meshes.length === out.stats.meshes);
  assert.ok(j.materials.length < 45 && j.materials.length === out.stats.materials, `materials are shared, not one per part (${j.materials.length})`);
  const text = JSON.stringify(j); for (const bad of ['EXT_mesh_gpu_instancing', 'KHR_materials_unlit', 'KHR_materials_emissive_strength']) assert.ok(!text.includes(bad), bad + ' avoided');
});

test('GLB export keeps the original colours, translucency and glow', async () => {
  const { root: r } = sceneFor(sample()), j = readGlb((await exportGLB(r, { name: 'x' })).bytes);
  for (const [what, hex] of [['green LED', core.LED_COLORS.green], ['red button cap', core.BUTTON_COLORS.red], ['blue wire', core.WIRE_COLORS.blue], ['board', core.BOARD_STYLES.green.board], ['copper', core.BOARD_STYLES.green.copper]]) assert.ok(matByColor(j, hex), `${what} ${hex} is in the file`);
  const led = matByColor(j, core.LED_COLORS.green);
  assert.equal(led.alphaMode, 'BLEND'); assert.ok(Math.abs(led.pbrMetallicRoughness.baseColorFactor[3] - 0.88) < 1e-6, 'LED stays 88% opaque');
  assert.ok(Math.max(...led.emissiveFactor) > 0.02, 'LED glow is a plain emissiveFactor');
  assert.equal(matByColor(j, core.BOARD_STYLES.green.copper).pbrMetallicRoughness.metallicFactor, 0.6, 'metalness survives');
});

test('GLB export is in metres, centred on its bounding box, with transforms baked in', async () => {
  const P = sample(), { root: r } = sceneFor(P), j = readGlb((await exportGLB(r, { name: 'x' })).bytes);
  const pos = j.meshes.map(m => j.accessors[m.primitives[0].attributes.POSITION]);
  const mn = [0, 1, 2].map(a => Math.min(...pos.map(p => p.min[a]))), mx = [0, 1, 2].map(a => Math.max(...pos.map(p => p.max[a])));
  [0, 1, 2].forEach(a => assert.ok(Math.abs(mn[a] + mx[a]) < 1e-5, 'centred on axis ' + a));
  const W = (P.board.cols - 1 + 1.8) * 2.54 / 1000, H = (P.board.rows - 1 + 1.8) * 2.54 / 1000;
  assert.ok(Math.abs((mx[0] - mn[0]) - W) < 1e-4 && Math.abs((mx[2] - mn[2]) - H) < 1e-4, `board is ${(W * 1000).toFixed(1)} x ${(H * 1000).toFixed(1)} mm expressed in metres`);
  assert.ok(j.nodes.every(n => !n.matrix && !n.scale && !n.rotation && !n.translation), 'no node transforms to go wrong');
  const bi = j.nodes.findIndex(n => n.name === 'Board'), back = P.parts.find(p => p.side === 'bottom');
  const part = j.nodes.find(n => n.name && n.name.includes(back.ref + '_')), pa = j.accessors[j.meshes[part.mesh].primitives[0].attributes.POSITION], ba = j.accessors[j.meshes[j.nodes[bi].mesh].primitives[0].attributes.POSITION];
  assert.ok(bi >= 0 && pa.min[1] < ba.min[1], 'the solder-side part still hangs below the board');
});

test('GLB export expands instanced discs, and drops them on huge boards', async () => {
  const j = readGlb((await exportGLB(sceneFor(project()).root, { name: 'x' })).bytes);
  assert.ok(j.nodes.some(n => n.name === 'Holes_top') && j.nodes.some(n => n.name === 'Pads_top'), 'holes and pads are ordinary meshes');
  const P = project(); P.board.cols = 60; P.board.rows = 60;
  const big = await exportGLB(sceneFor(P).root, { name: 'big', maxInstances: 1000 }), bj = readGlb(big.bytes);
  assert.ok(big.stats.skippedInstanced >= 7200 && !bj.nodes.some(n => /^Holes_/.test(n.name)) && bj.nodes.some(n => n.name === 'Board'));
});

test('GLB baking avoids features PowerPoint may lack: unlit materials, blended name plates, per-part material copies', () => {
  const g = new THREE.Group(), tex = new THREE.Texture({ width: 2, height: 2 });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  const glow = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 0.5 }));
  g.add(plate, glow(), glow());
  const { group, stats } = bakeForGLB(g);
  const mats = new Set(group.children.map(m => m.material));
  const p = group.children.find(m => m.material.map).material;
  assert.ok(p.isMeshStandardMaterial && p.alphaTest === 0.5 && !p.transparent, 'name plate: standard material, alpha cut-out');
  assert.equal(mats.size, 2, 'identical-looking materials are shared');
  const red = group.children.find(m => !m.material.map).material;
  assert.equal(red.emissiveIntensity, 1); assert.ok(Math.abs(red.emissive.r - 0.5 * new THREE.Color(0xff0000).r) < 1e-6, 'glow folded into the emissive colour');
  assert.equal(stats.meshes, 3);
});
