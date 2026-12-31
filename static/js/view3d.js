/* SolderPlan 3D viewer.  Loaded on demand when "View in 3D" is clicked; the 2D editor never imports this file.
 *
 * buildScene() is pure geometry (no DOM, no WebGL) so it can be tested in Node; open() adds the renderer,
 * orbit controls and the small toolbar.  Units are millimetres; one hole = 2.54 mm.
 * Board top surface is y = 0, the board is 1.6 mm thick, hole (c, r) sits at x = c*2.54, z = r*2.54.
 */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

const P = 2.54;          // pitch
const T = 1.6;           // board thickness
const GOLD = 0xd9b44a, SILVER = 0xc9ced4, COPPER = 0xd6a243;

const mat = (color, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.55, metalness: 0.05 }, o));
const metal = (color = SILVER) => new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.85 });

function shadowed(m) { m.castShadow = true; m.receiveShadow = true; return m; }
function box(w, h, d, material) { return shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)); }
/** Cylinder along Y scaled to an ellipse (rx, rz). */
function cylY(rx, h, rz, material, seg = 28) { const m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, seg), material)); m.scale.set(rx, h, rz); return m; }
/** Cylinder along X: length, radii in y and z. */
function cylX(len, ry, rz, material, seg = 24) {
  const g = new THREE.CylinderGeometry(1, 1, 1, seg); g.rotateZ(Math.PI / 2);
  const m = shadowed(new THREE.Mesh(g, material)); m.scale.set(len, ry, rz); return m;
}
/** Cylinder along Z: radii in x and y, length. */
function cylZ(rx, ry, len, material, seg = 24) {
  const g = new THREE.CylinderGeometry(1, 1, 1, seg); g.rotateX(Math.PI / 2);
  const m = shadowed(new THREE.Mesh(g, material)); m.scale.set(rx, ry, len); return m;
}
const put = (m, x, y, z) => { m.position.set(x, y, z); return m; };

/** Thin round segment between two points. */
function rod(a, b, r, material) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.max(len, 1e-4), 12), material));
  m.position.copy(a).addScaledVector(d, 0.5);
  if (len > 1e-6) m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}
const ball = (p, r, material, sy = 1) => { const m = shadowed(new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), material)); m.position.copy(p); m.scale.y = sy; return m; };

function textPlane(text, wmm, hmm, color = '#e8eef5') {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.max(32, Math.round(512 * hmm / wmm));
  const g = c.getContext('2d');
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = c.height * 0.8; g.font = `600 ${size}px sans-serif`;
  while (g.measureText(text).width > c.width * 0.95 && size > 8) { size -= 2; g.font = `600 ${size}px sans-serif`; }
  g.fillText(text, c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(wmm, hmm), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

/* ------------------------------------------------------------------ parts */
const BUILD = {};

function lead(g, x, z, topY, material = metal()) {                 // wire through the board up to topY
  g.add(put(box(0.6, topY + 3.4, 0.6, material), x, (topY - 3.4) / 2, z));
}

BUILD.resistor = (g, c) => {
  const { sp, lp, def, pr, api } = c, s = lp[lp.length - 1].x * P, Lmm = sp.L * P, Wmm = sp.W * P, y = Math.max(sp.H, 1) / 2 + 0.6;
  const cx = sp.cx * P;
  g.add(put(cylX(Lmm, sp.H / 2, Wmm / 2, mat(def.bodyColor || '#d9c28f', { roughness: 0.8 })), cx, y, 0));
  if (!def.noBands) {
    const b = api.resistorBands(api.parseOhms(pr.value), pr.tol);
    if (b) [0.15, 0.3, 0.45, 0.78].forEach((f, i) => g.add(put(cylX(Lmm * 0.07, sp.H / 2 * 1.03, Wmm / 2 * 1.03, mat(b[i])), cx - Lmm / 2 + Lmm * f, y, 0)));
  }
  lp.forEach(p => { lead(g, p.x * P, 0, y); });
  g.add(put(cylX(Math.max(cx - Lmm / 2, 0.1), 0.3, 0.3, metal()), (cx - Lmm / 2) / 2, y, 0));
  g.add(put(cylX(Math.max(s - (cx + Lmm / 2), 0.1), 0.3, 0.3, metal()), (s + cx + Lmm / 2) / 2, y, 0));
};
BUILD.diode = (g, c) => {
  const { sp, lp, def } = c, s = lp[lp.length - 1].x * P, Lmm = sp.L * P, y = sp.H / 2 + 0.6, cx = sp.cx * P;
  g.add(put(cylX(Lmm, sp.H / 2, sp.W * P / 2, mat(def.bodyColor || '#222428')), cx, y, 0));
  g.add(put(cylX(Lmm * 0.18, sp.H / 2 * 1.04, sp.W * P / 2 * 1.04, mat('#d6d9de')), cx + Lmm / 2 - Lmm * 0.12, y, 0));
  lp.forEach(p => lead(g, p.x * P, 0, y));
  g.add(put(cylX(Math.max(cx - Lmm / 2, 0.1), 0.3, 0.3, metal()), (cx - Lmm / 2) / 2, y, 0));
  g.add(put(cylX(Math.max(s - (cx + Lmm / 2), 0.1), 0.3, 0.3, metal()), (s + cx + Lmm / 2) / 2, y, 0));
};
const dome = (g, c, color, op = 0.88) => {
  const { sp, api } = c, cx = sp.cx * P, rx = sp.L * P / 2, rz = sp.W * P / 2, y0 = 2.2;
  const m = mat(color, { transparent: true, opacity: op, roughness: 0.25, emissive: color, emissiveIntensity: 0.12 });
  g.add(put(cylY(rx, sp.H * 0.45, rz, m), cx, y0 + sp.H * 0.225, 0));
  const d = shadowed(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), m));
  d.scale.set(rx, sp.H * 0.55, rz); d.position.set(cx, y0 + sp.H * 0.45, 0); g.add(d);
  g.add(put(cylY(rx * 1.12, 0.5, rz * 1.12, m), cx, y0 + 0.25, 0));
  c.lp.forEach(p => lead(g, p.x * P, 0, y0));
};
BUILD.led = (g, c) => dome(g, c, c.api.LED_COLORS[c.pr.color] || '#ff4a4a');
BUILD.rgbled = (g, c) => dome(g, c, '#f3f3ee', 0.8);
BUILD.disc = (g, c) => {
  const { sp, lp, def } = c, cx = sp.cx * P, y = sp.H / 2 + 2;
  g.add(put(cylZ(sp.L * P / 2, sp.H / 2, 2.4, mat(def.color || '#d79b3d')), cx, y, 0));
  lp.forEach(p => lead(g, p.x * P, 0, y - sp.H / 2 + 0.5));
};
BUILD.film = (g, c) => {
  const { sp, lp, def } = c;
  g.add(put(box(sp.L * P, sp.H, sp.W * P, mat(def.color || '#e0a436')), sp.cx * P, sp.H / 2 + 0.8, 0));
  lp.forEach(p => lead(g, p.x * P, 0, 1.2));
};
BUILD.electro = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P, rx = sp.L * P / 2, rz = sp.W * P / 2, y = sp.H / 2 + 0.6;
  g.add(put(cylY(rx, sp.H, rz, mat('#1f2a44')), cx, y, 0));
  const stripe = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16, 1, false, Math.PI / 2 - 0.55, 1.1), mat('#c8d0dc')));
  stripe.scale.set(rx * 1.01, sp.H * 0.98, rz * 1.01); stripe.position.set(cx, y, 0); g.add(stripe);
  g.add(put(cylY(rx * 0.9, 0.2, rz * 0.9, metal('#9aa3ad')), cx, sp.H + 0.7, 0));
  lp.forEach(p => lead(g, p.x * P, 0, 0.8));
};
BUILD.to92 = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P, L = sp.L * P, zf = (sp.cy + sp.W / 2) * P;
  const half = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1, false, Math.PI / 2, Math.PI), mat('#202327')));
  half.scale.set(L / 2, sp.H, Math.min(L / 2, sp.W * P * 0.95)); half.position.set(cx, sp.H / 2 + 1, zf); g.add(half);
  lp.forEach(p => lead(g, p.x * P, 0, 1.2));
};
BUILD.to220 = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P, L = sp.L * P, th = Math.max(sp.W * P * 0.6, 1.5), H = sp.H;
  g.add(put(box(L, H, th, mat('#1d1f23')), cx, H / 2 + 1, -th / 2 - 0.5));
  const tab = box(L, H + 4, 1.3, metal('#bfc4ca')); g.add(put(tab, cx, (H + 4) / 2 + 1, -th - 1.15));
  g.add(put(cylZ(1.7, 1.7, 1.5, mat('#2a2f36')), cx, H + 1.6, -th - 1.15));
  lp.forEach(p => lead(g, p.x * P, 0, 1.5));
};
BUILD.dip = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P, y = sp.H / 2 + 0.8, half = lp.length / 2;
  g.add(put(box(sp.L * P, sp.H, sp.W * P, mat('#25272b')), cx, y, sp.cy * P));
  g.add(put(cylY(0.8, 0.1, 0.8, mat('#111')), cx, sp.H + 0.85, (sp.cy - sp.W / 2 + 0.45) * P));
  g.add(put(cylY(0.5, 0.1, 0.5, mat('#6b6f76')), cx - sp.L * P / 2 + 1.1, sp.H + 0.85, (sp.cy - sp.W / 2 + 0.9) * P));
  lp.forEach(p => { lead(g, p.x * P, p.y * P, 1.0); g.add(put(box(0.5, 0.4, 1.4, metal()), p.x * P + (p.x > 0 ? -0.9 : 0.9), 0.8, p.y * P)); });
};
BUILD.header_m = (g, c) => {
  const kx = c.sp.L / c.sp.base.L, kz = c.sp.W / c.sp.base.W, h = c.sp.H;
  c.lp.forEach(p => {
    g.add(put(box(P * kx, h, P * kz, mat('#1b1c1f')), p.x * P, h / 2, p.y * P));
    g.add(put(box(0.64, 14.4, 0.64, metal(GOLD)), p.x * P, 3.8, p.y * P));      // pin from 3.4 mm below the board to 11 mm above
  });
};
BUILD.header_f = (g, c) => {
  const kx = c.sp.L / c.sp.base.L, kz = c.sp.W / c.sp.base.W, h = c.sp.H;
  c.lp.forEach(p => {
    g.add(put(box(P * kx, h, P * kz, mat('#1b1c1f')), p.x * P, h / 2, p.y * P));
    g.add(put(box(1.4, 0.1, 1.4, mat('#030304')), p.x * P, h + 0.05, p.y * P));
    lead(g, p.x * P, p.y * P, 1);
  });
};
BUILD.terminal = (g, c) => {
  const { sp, lp } = c, p = +c.pr.pitch || 2;
  g.add(put(box(sp.L * P, sp.H, sp.W * P, mat('#2e6bb5')), sp.cx * P, sp.H / 2 + 0.5, sp.cy * P));
  lp.forEach(q => {
    g.add(put(cylY(P * p * 0.28, 1.2, P * p * 0.28, metal('#cfd4da')), q.x * P, sp.H + 1.1, (sp.cy - sp.W * 0.17) * P));
    lead(g, q.x * P, 0, 1);
  });
};
BUILD.button = (g, c) => {
  const { sp, lp, api } = c, cx = sp.cx * P, cz = sp.cy * P, baseH = sp.H * 0.45, capH = sp.H * 0.55;
  g.add(put(box(sp.L * P, baseH, sp.W * P, mat('#4b4f55')), cx, baseH / 2 + 0.6, cz));
  g.add(put(cylY(Math.min(sp.L, sp.W) * P * 0.34, capH, Math.min(sp.L, sp.W) * P * 0.34, mat(api.BUTTON_COLORS[c.pr.color] || '#2b2d31', { roughness: 0.35 })), cx, baseH + 0.6 + capH / 2, cz));
  lp.forEach(p => lead(g, p.x * P, p.y * P, 0.8));
};
BUILD.pot = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P, cz = sp.cy * P;
  g.add(put(cylY(sp.L * P / 2, sp.H * 0.6, sp.W * P / 2, mat('#35679a')), cx, sp.H * 0.3 + 0.6, cz));
  g.add(put(cylY(sp.L * P * 0.28, sp.H * 0.5, sp.W * P * 0.28, metal('#cfd5db')), cx, sp.H * 0.6 + 0.6 + sp.H * 0.25, cz));
  lp.forEach(p => lead(g, p.x * P, 0, 1));
};
BUILD.buzzer = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P;
  g.add(put(cylY(sp.L * P / 2, sp.H, sp.W * P / 2, mat('#1c1d20')), cx, sp.H / 2 + 0.6, 0));
  g.add(put(cylY(1, 0.1, 1, mat('#050506')), cx, sp.H + 0.7, 0));
  lp.forEach(p => lead(g, p.x * P, 0, 1));
};
BUILD.crystal = (g, c) => {
  const { sp, lp } = c;
  g.add(put(cylX(sp.L * P, sp.H / 2, sp.W * P / 2, metal('#cfd3d7')), sp.cx * P, sp.H / 2 + 0.6, 0));
  lp.forEach(p => lead(g, p.x * P, 0, 1));
};
BUILD.slide = (g, c) => {
  const { sp, lp } = c, cx = sp.cx * P;
  g.add(put(box(sp.L * P, sp.H * 0.6, sp.W * P, mat('#4a4e55')), cx, sp.H * 0.3 + 0.6, 0));
  g.add(put(box(sp.L * P * 0.28, sp.H * 0.5, sp.W * P * 0.5, mat('#dfe3e8')), cx, sp.H * 0.6 + 0.6 + sp.H * 0.25, 0));
  lp.forEach(p => lead(g, p.x * P, 0, 1));
};
BUILD.link = (g, c) => {
  const { lp } = c, a = new THREE.Vector3(lp[0].x * P, 1.4, 0), b = new THREE.Vector3(lp[lp.length - 1].x * P, 1.4, 0);
  g.add(rod(a, b, 0.4, metal('#aab4c0'))); lp.forEach(p => lead(g, p.x * P, 0, 1.4));
};
BUILD.module = (g, c) => {
  const { sp, lp, def, pr, api } = c;
  const o = api.partOutline(def, lp, pr) || { x: -1, y: -1, w: 2, h: 2 };
  const plugged = !!pr.plugged, el = def.ghost ? 11 : (plugged ? 8.8 : 2.5);
  const cx = (o.x + o.w / 2) * P, cz = (o.y + o.h / 2) * P, W = o.w * P, D = o.h * P;
  g.add(put(box(W, 1.6, D, mat(def.color || '#445', def.ghost ? { transparent: true, opacity: 0.6 } : { roughness: 0.5 })), cx, el + 0.8, cz));
  const tall = D >= W;
  // main chip / shield can, set toward the middle of the board
  const chipW = W * 0.46, chipD = D * (tall ? 0.34 : 0.4), ch = Math.max(sp.H - 1.6, 0.4);
  if (!def.ghost) g.add(put(box(chipW, ch, chipD, mat(def.gen === 'dual' ? '#aeb4bc' : '#1a1c20', { metalness: def.gen === 'dual' ? 0.7 : 0.1 })), cx, el + 1.6 + ch / 2, cz + (tall ? D * 0.1 : D * 0.12)));
  else g.add(put(box(W * 0.9, 8, D * 0.9, mat('#1d6b43', { transparent: true, opacity: 0.25 })), cx, el + 1.6 + 4, cz));
  if (def.usb) {
    const side = def.usb, uw = 8, ud = 5.5, uh = 3.2;
    const pos = { top: [cx, cz - D / 2 + ud / 2 - 0.5], bottom: [cx, cz + D / 2 - ud / 2 + 0.5], left: [cx - W / 2 + ud / 2 - 0.5, cz], right: [cx + W / 2 - ud / 2 + 0.5, cz] }[side];
    const horiz = side === 'left' || side === 'right';
    g.add(put(box(horiz ? ud : uw, uh, horiz ? uw : ud, metal('#aeb4bc')), pos[0], el + 1.6 + uh / 2, pos[1]));
  }
  const label = textPlane(def.name.replace(/\s*\(.*$/, ''), Math.min(W * 0.92, 60), Math.max(1.6, Math.min(4, D * 0.2)));
  if (label && !def.ghost) { label.position.set(cx, el + 1.62, cz - D * 0.3); g.add(label); }
  lp.forEach(p => {
    const x = p.x * P, z = p.y * P;
    if (plugged) g.add(put(box(0.64, 7.6, 0.64, metal(GOLD)), x, el + 1.6 - 3.8, z));            // pin sits in the socket
    else g.add(put(box(0.64, el + 1.6 + 2.4 + 3.4, 0.64, metal(GOLD)), x, (el + 1.6 + 2.4 - 3.4) / 2, z));
    g.add(put(cylY(0.85, 0.12, 0.85, metal(GOLD)), x, el + 1.66, z));
    if (!plugged && !def.ghost) g.add(put(box(P, el, P, mat('#1b1c1f')), x, el / 2, z));
  });
};

/* ------------------------------------------------------------------ scene */
export function buildScene(T3, ctx) {
  const { P: proj, DEFS, api } = ctx;
  const B = proj.board, cols = B.cols, rows = B.rows;
  const root = new THREE.Group();
  const style = api.BOARD_STYLES[B.color] || api.BOARD_STYLES.green;
  const W = (cols - 1) * P, H = (rows - 1) * P;

  // board slab
  const slab = box(W + 1.8 * P, T, H + 1.8 * P, mat(style.board, { roughness: 0.75 }));
  slab.name = 'Board'; slab.position.set(W / 2, -T / 2, H / 2); root.add(slab);

  // holes (both faces), pads on perf, copper strips on the underside of strip boards
  const holeGeo = new THREE.CircleGeometry(0.55, 14), holeMat = new THREE.MeshBasicMaterial({ color: 0x0b0d10 });
  const n = cols * rows, topHoles = new THREE.InstancedMesh(holeGeo, holeMat, n), botHoles = new THREE.InstancedMesh(holeGeo, holeMat, n);
  const m4 = new THREE.Matrix4(), flip = new THREE.Matrix4();
  let i = 0;
  const padGeo = new THREE.RingGeometry(0.56, 1.15, 18), padMat = new THREE.MeshStandardMaterial({ color: style.copper, roughness: 0.35, metalness: 0.6 });
  const pads = B.type === 'perf' ? [new THREE.InstancedMesh(padGeo, padMat, n), new THREE.InstancedMesh(padGeo, padMat, n)] : null;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
    m4.makeRotationX(-Math.PI / 2).setPosition(c * P, 0.03, r * P); topHoles.setMatrixAt(i, m4);
    flip.makeRotationX(Math.PI / 2).setPosition(c * P, -T - 0.03, r * P); botHoles.setMatrixAt(i, flip);
    if (pads) { pads[0].setMatrixAt(i, m4.clone().setPosition(c * P, 0.02, r * P)); pads[1].setMatrixAt(i, flip.clone().setPosition(c * P, -T - 0.02, r * P)); }
  }
  topHoles.name = 'Holes_top'; botHoles.name = 'Holes_bottom';
  root.add(topHoles, botHoles); if (pads) { pads[0].name = 'Pads_top'; pads[1].name = 'Pads_bottom'; pads.forEach(p => root.add(p)); }
  if (B.type !== 'perf') {
    const cm = new THREE.MeshStandardMaterial({ color: style.copper, roughness: 0.35, metalness: 0.6 }), cut = new Set(B.cuts || []);
    const strip = (x, z, w, d) => { const m = put(box(w, 0.08, d, cm), x, -T - 0.04, z); m.name = 'Copper_strip'; root.add(m); };
    if (B.type === 'vero_h') for (let r = 0; r < rows; r++) strip(W / 2, r * P, W + 1.6 * P, 1.8);
    else if (B.type === 'vero_v') for (let c = 0; c < cols; c++) strip(c * P, H / 2, 1.8, H + 1.6 * P);
    else for (let r = 0; r < rows; r++) for (let c0 = 0; c0 < cols; c0 += 3) { const c1 = Math.min(c0 + 2, cols - 1); strip((c0 + c1) / 2 * P, r * P, (c1 - c0) * P + 2, 2.1); }
    cut.forEach(k => { const [c, r] = k.split(',').map(Number); const m = put(cylY(1.5, 0.12, 1.5, new THREE.MeshStandardMaterial({ color: style.board })), c * P, -T - 0.07, r * P); m.name = 'Strip_cut'; root.add(m); });
  }

  // parts
  const solderMat = new THREE.MeshStandardMaterial({ color: 0xdfe3e7, roughness: 0.25, metalness: 0.9 });
  proj.parts.forEach(part => {
    const def = DEFS[part.def]; if (!def) return;
    const pr = api.propsOf(part, def), lp = api.localPins(part, def), sp = api.bodySpec(def, lp, pr);
    const g = new THREE.Group(); g.name = `${part.ref || 'part' + part.id}_${def.name}`;
    (BUILD[def.kind] || BUILD.module)(g, { part, def, pr, lp, sp, api });
    const back = part.side === 'bottom';
    g.position.set(part.x * P, back ? -T : 0, part.y * P);
    g.rotation.y = -(part.rot || 0) * Math.PI / 2;
    if (back) g.scale.set(-1, -1, 1);
    root.add(g);
    if (!pr.plugged) {
      const jg = new THREE.Group(); jg.name = `Joints_${part.ref || 'part' + part.id}`; root.add(jg);
      api.worldPins(part).forEach(pn => {
        if (pn.c < 0 || pn.r < 0 || pn.c >= cols || pn.r >= rows) return;
        jg.add(ball(new THREE.Vector3(pn.c * P, back ? 0.05 : -T - 0.05, pn.r * P), 1.15, solderMat, 0.55));
      });
    }
  });

  // wires and solder traces
  const insulation = col => mat(api.WIRE_COLORS[col] || col || '#e5393c', { roughness: 0.5 });
  const copperWire = metal('#d6a243');
  proj.wires.forEach((w, idx) => {
    const path = api.wirePath(w);
    if (path.some(([c, r]) => c < 0 || r < 0 || c >= cols || r >= rows)) return;
    const wg = new THREE.Group(); wg.name = w.kind === 'solder' ? `SolderTrace_${w.id}` : `Wire_${w.id}_${w.color || 'wire'}`; root.add(wg);
    if (w.kind === 'solder') {
      const y = -T - 0.35;
      for (let k = 0; k < path.length - 1; k++) {
        const pts = api.lineHoles(path[k][0], path[k][1], path[k + 1][0], path[k + 1][1]);
        pts.forEach(([c, r]) => wg.add(ball(new THREE.Vector3(c * P, y, r * P), 1.25, solderMat, 0.6)));
        wg.add(rod(new THREE.Vector3(path[k][0] * P, y, path[k][1] * P), new THREE.Vector3(path[k + 1][0] * P, y, path[k + 1][1] * P), 0.8, solderMat));
      }
      return;
    }
    const back = w.side !== 'top', lift = 1.6 + (idx % 5) * 0.6, y = back ? -T - lift : lift, sgn = back ? -1 : 1;
    const vec = ([c, r]) => new THREE.Vector3(c * P, y, r * P);
    const ins = insulation(w.color);
    for (let k = 0; k < path.length - 1; k++) wg.add(rod(vec(path[k]), vec(path[k + 1]), 0.75, ins));
    path.forEach(p => wg.add(ball(vec(p), 0.75, ins)));
    [path[0], path[path.length - 1]].forEach(([c, r]) => {                      // bare ends through the holes
      const top = new THREE.Vector3(c * P, y, r * P), tip = new THREE.Vector3(c * P, back ? 3.2 : -T - 3.2, r * P);
      wg.add(rod(top, tip, 0.35, copperWire));
      // The joint: a full blob on the face the bare end pokes through to, plus a small fillet where the wire enters,
      // so a soldered wire is recognisable from either face.
      const farY = back ? 0.05 : -T - 0.05, nearY = back ? -T - 0.05 : 0.05;
      wg.add(ball(new THREE.Vector3(c * P, farY, r * P), 1.2, solderMat, 0.58));
      wg.add(ball(new THREE.Vector3(c * P, nearY, r * P), 0.95, solderMat, 0.5));
    });
  });

  root.updateMatrixWorld(true);
  return { root, bounds: { W, H, cx: W / 2, cz: H / 2 } };
}

/** Camera position for the component side ('top') or the solder side ('under'). Both are a gentle tilt rather than dead
 *  vertical so the parts read as 3D; 'under' is the mirror image, matching the 2D solder-side view. */
export function cameraFor(side, size, cx, cz) {
  const k = side === 'top' ? 1 : -1;
  return { x: cx, y: k * size * 1.85, z: cz + k * size * 0.5 };
}


/* ------------------------------------------------------------------ OBJ export (a Wavefront OBJ/MTL writer; not on the toolbar, kept for scripting) */
const safeName = (s, fallback = 'solderplan') => (String(s || '').trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '') || fallback);

/**
 * Convert a scene graph to Wavefront OBJ + MTL text.
 *  - every mesh becomes an `o` object named after its part, wire or board element (R1_Resistor, Wire_3_red, Board…)
 *  - every material becomes an MTL entry carrying its colour (sRGB), opacity, metalness, roughness and emissive colour
 *  - label planes that use a canvas texture are written out as PNG files with UVs
 * Units are millimetres, Y is up (same as the 3D view); `offset` shifts the model, e.g. to centre the board on the origin.
 */
export function exportOBJ(rootObj, opts = {}) {
  const base = safeName(opts.name), off = opts.offset || [0, 0, 0], maxInstances = opts.maxInstances ?? 8000;
  rootObj.updateMatrixWorld(true);
  const v = [], vt = [], vn = [], body = [];
  let vo = 0, vto = 0, vno = 0;
  const stats = { objects: 0, vertices: 0, faces: 0, materials: 0, textures: 0, skippedInstanced: 0 };
  const mtlIndex = new Map(), mtlList = [], texIndex = new Map(), textures = [], usedNames = new Map();
  const col = new THREE.Color(), rgb = { r: 0, g: 0, b: 0 }, f4 = n => String(Math.round(n * 10000) / 10000), f3 = n => (Math.round(n * 1000) / 1000).toFixed(3);

  const textureFile = map => {
    if (!map || !map.image || typeof map.image.toDataURL !== 'function') return null;
    if (texIndex.has(map.uuid)) return texIndex.get(map.uuid);
    const url = map.image.toDataURL('image/png'), b64 = url.slice(url.indexOf(',') + 1);
    const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const data = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const name = `${base}_label_${textures.length + 1}.png`; textures.push({ name, data }); texIndex.set(map.uuid, name); stats.textures++; return name;
  };
  const materialName = m => {
    const mm = Array.isArray(m) ? m[0] : m;
    col.copy(mm.color || col.setRGB(1, 1, 1)); col.getRGB(rgb, THREE.SRGBColorSpace);
    const kd = [rgb.r, rgb.g, rgb.b];
    let ke = [0, 0, 0];
    if (mm.emissive && mm.emissiveIntensity > 0) { col.copy(mm.emissive).getRGB(rgb, THREE.SRGBColorSpace); ke = [rgb.r * mm.emissiveIntensity, rgb.g * mm.emissiveIntensity, rgb.b * mm.emissiveIntensity].map(x => Math.min(1, x)); }
    const tex = textureFile(mm.map);
    const metal = mm.metalness ?? 0, rough = mm.roughness ?? 1, op = mm.transparent || mm.opacity < 1 ? mm.opacity : 1;
    const key = [kd.map(f3), ke.map(f3), f3(metal), f3(rough), f3(op), tex].join('|');
    if (!mtlIndex.has(key)) {
      const hex = kd.map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
      const name = `mat_${hex}_${mtlList.length + 1}`;
      const ks = kd.map(c => Math.max(0, Math.min(1, 0.04 + (c - 0.04) * metal)));          // dielectric 4% specular, metals take the base colour
      mtlList.push([`newmtl ${name}`, 'Ka 1.0000 1.0000 1.0000', `Kd ${kd.map(f4).join(' ')}`, `Ks ${ks.map(f4).join(' ')}`, `Ke ${ke.map(f4).join(' ')}`,
        `Ns ${f4(Math.round(Math.pow(1 - Math.min(1, rough), 2) * 900 + 10))}`, `d ${f4(op)}`, 'illum 2', `Pr ${f4(rough)}`, `Pm ${f4(metal)}`].concat(tex ? [`map_Kd ${tex}`].concat(mm.transparent ? [`map_d ${tex}`] : []) : []));   // map_d: let the label's transparent background show the board
      mtlIndex.set(key, name);
    }
    return mtlIndex.get(key);
  };
  const objName = mesh => {
    let n = mesh.name, p = mesh.parent;
    while (!n && p) { n = p.name; p = p.parent; }
    n = safeName(n, 'object');
    if (mesh.name && mesh.parent && mesh.parent.name && mesh.parent !== rootObj) n = safeName(mesh.parent.name) + '.' + n;   // keep a part's pieces together
    const k = usedNames.get(n) || 0; usedNames.set(n, k + 1);
    return k ? `${n}.${String(k).padStart(3, '0')}` : n;
  };

  const world = new THREE.Matrix4(), inst = new THREE.Matrix4(), nrm = new THREE.Matrix3(), p3 = new THREE.Vector3(), n3 = new THREE.Vector3();
  rootObj.traverse(mesh => {
    if (!mesh.isMesh || mesh.visible === false || !mesh.geometry || !mesh.geometry.attributes.position) return;
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    if (mesh.isInstancedMesh && count > maxInstances) { stats.skippedInstanced += count; return; }
    const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, idx = g.index;
    const mname = materialName(mesh.material), m0 = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const useUv = !!(uv && m0.map && texIndex.has(m0.map.uuid));
    body.push(`o ${objName(mesh)}`, `usemtl ${mname}`, 's off');
    stats.objects++;
    const triCount = (idx ? idx.count : pos.count) / 3;
    for (let k = 0; k < count; k++) {
      world.copy(mesh.matrixWorld); if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, inst); world.multiply(inst); }
      nrm.getNormalMatrix(world);
      const flip = world.determinant() < 0;
      for (let i = 0; i < pos.count; i++) {
        p3.fromBufferAttribute(pos, i).applyMatrix4(world);
        v.push(`v ${f4(p3.x + off[0])} ${f4(p3.y + off[1])} ${f4(p3.z + off[2])}`);
        if (nor) { n3.fromBufferAttribute(nor, i).applyMatrix3(nrm).normalize(); vn.push(`vn ${f4(n3.x)} ${f4(n3.y)} ${f4(n3.z)}`); }
        if (useUv) vt.push(`vt ${f4(uv.getX(i))} ${f4(uv.getY(i))}`);
      }
      for (let t = 0; t < triCount; t++) {
        let a = idx ? idx.getX(t * 3) : t * 3, b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        if (flip) { const tmp = b; b = c; c = tmp; }
        const ref = i => `${vo + i + 1}${useUv ? '/' + (vto + i + 1) : ''}${nor ? (useUv ? '/' : '//') + (vno + i + 1) : ''}`;
        body.push(`f ${ref(a)} ${ref(b)} ${ref(c)}`); stats.faces++;
      }
      vo += pos.count; if (nor) vno += pos.count; if (useUv) vto += pos.count; stats.vertices += pos.count;
    }
  });
  stats.materials = mtlList.length;
  const obj = ['# SolderPlan 3D export', '# units: millimetres (1 unit = 1 mm), Y is up, board centred on X/Z with its top surface at Y = 0',
    `# ${stats.objects} objects, ${stats.vertices} vertices, ${stats.faces} triangles, ${stats.materials} materials`, `mtllib ${base}.mtl`, ...v, ...vt, ...vn, ...body].join('\n') + '\n';
  const mtl = ['# SolderPlan materials (colours are sRGB)', ...mtlList.map(m => m.join('\n') + '\n')].join('\n');
  return { obj, mtl, textures, base, stats };
}

/* A tiny ZIP writer (no compression) so the .obj, .mtl and label textures download as one file. */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export function makeZip(files, date = new Date()) {
  const enc = new TextEncoder(), parts = [], central = [];
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const stored = f.comp || data, method = f.comp ? 8 : 0;                       // f.comp: data already deflated (raw)
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true); lh.setUint32(18, stored.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, stored);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, stored.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + stored.length;
  }
  const cdSize = central.reduce((n, a) => n + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let o = 0; for (const a of all) { out.set(a, o); o += a.length; }
  return out;
}


/* ------------------------------------------------------------------ GLB export (one file, colours embedded) */
/**
 * Flatten the scene into plain meshes that every glTF reader understands, including PowerPoint:
 *   - all transforms are baked into the vertices, so there is no node hierarchy or negative scaling to trip over
 *   - instanced hole and pad discs are expanded into ordinary meshes (no EXT_mesh_gpu_instancing)
 *   - "basic" (unlit) materials become ordinary PBR materials (no KHR_materials_unlit)
 *   - name-plate textures use alpha-cutout instead of blending, so they never turn into black boxes
 * The result is converted to metres (glTF's unit) and centred on its bounding box, so PowerPoint rotates it about its middle.
 */
export function bakeForGLB(rootObj, opts = {}) {
  const scale = opts.scale ?? 0.001, maxInstances = opts.maxInstances ?? 8000;
  rootObj.updateMatrixWorld(true);
  const stats = { meshes: 0, triangles: 0, vertices: 0, materials: 0, skippedInstanced: 0 }, items = [];
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const swap = new Map(), used = new Set(), byKey = new Map();
  const standard = m => {
    if (!m.isMeshBasicMaterial) return m;
    if (swap.has(m)) return swap.get(m);
    const s = new THREE.MeshStandardMaterial({ color: m.color.clone(), map: m.map || null, roughness: 1, metalness: 0 });
    if (m.map) s.alphaTest = 0.5;                                          // cut-out, not blended
    else if (m.transparent) { s.transparent = true; s.opacity = m.opacity; }
    swap.set(m, s); return s;
  };
  /** One shared material per distinct look (every part builds its own copies), with the glow folded into the emissive colour
   *  so no KHR_materials_emissive_strength extension is needed. */
  const shared = m0 => {
    const m = standard(m0), key = [m.color.getHex(), m.emissive.getHex(), m.emissiveIntensity, m.metalness, m.roughness, m.opacity, m.transparent, m.alphaTest, m.map ? m.map.uuid : ''].join('|');
    if (!byKey.has(key)) { const c = m.clone(); c.emissive.multiplyScalar(c.emissiveIntensity); c.emissiveIntensity = 1; c.name = ''; byKey.set(key, c); }
    return byKey.get(key);
  };
  const world = new THREE.Matrix4(), inst = new THREE.Matrix4(), nrm = new THREE.Matrix3(), p3 = new THREE.Vector3(), n3 = new THREE.Vector3(), tmp = new THREE.Color(), rgb = {};
  const nameOf = mesh => { let n = mesh.name, p = mesh.parent; while (!n && p) { n = p.name; p = p.parent; } return safeName(n, 'object'); };
  rootObj.traverse(mesh => {
    if (!mesh.isMesh || mesh.visible === false || !mesh.geometry || !mesh.geometry.attributes.position) return;
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    if (mesh.isInstancedMesh && count > maxInstances) { stats.skippedInstanced += count; return; }
    const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, idx = g.index;
    const material = shared(Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);
    const triCount = (idx ? idx.count : pos.count) / 3, nv = pos.count * count;
    const P = new Float32Array(nv * 3), N = nor ? new Float32Array(nv * 3) : null, UV = uv && material.map ? new Float32Array(nv * 2) : null, I = new Uint32Array(triCount * 3 * count);
    for (let k = 0; k < count; k++) {
      world.copy(mesh.matrixWorld); if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, inst); world.multiply(inst); }
      nrm.getNormalMatrix(world); const flip = world.determinant() < 0, vo = k * pos.count;
      for (let i = 0; i < pos.count; i++) {
        p3.fromBufferAttribute(pos, i).applyMatrix4(world);
        P[(vo + i) * 3] = p3.x; P[(vo + i) * 3 + 1] = p3.y; P[(vo + i) * 3 + 2] = p3.z;
        for (let a = 0; a < 3; a++) { if (p3.getComponent(a) < mn[a]) mn[a] = p3.getComponent(a); if (p3.getComponent(a) > mx[a]) mx[a] = p3.getComponent(a); }
        if (N) { n3.fromBufferAttribute(nor, i).applyMatrix3(nrm).normalize(); N[(vo + i) * 3] = n3.x; N[(vo + i) * 3 + 1] = n3.y; N[(vo + i) * 3 + 2] = n3.z; }
        if (UV) { UV[(vo + i) * 2] = uv.getX(i); UV[(vo + i) * 2 + 1] = uv.getY(i); }
      }
      for (let t = 0; t < triCount; t++) {
        let a = idx ? idx.getX(t * 3) : t * 3, b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        if (flip) { const x = b; b = c; c = x; }
        const o = (k * triCount + t) * 3; I[o] = vo + a; I[o + 1] = vo + b; I[o + 2] = vo + c;
      }
    }
    items.push({ name: nameOf(mesh), material, P, N, UV, I, nv });
    stats.meshes++; stats.triangles += triCount * count; stats.vertices += nv;
  });
  const cen = [0, 1, 2].map(a => (mn[a] + mx[a]) / 2), group = new THREE.Group(); group.name = 'SolderPlan';
  const usedNames = new Map(), mats = new Set();
  for (const it of items) {
    for (let i = 0; i < it.P.length; i += 3) for (let a = 0; a < 3; a++) it.P[i + a] = (it.P[i + a] - cen[a]) * scale;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(it.P, 3));
    if (it.N) geo.setAttribute('normal', new THREE.BufferAttribute(it.N, 3));
    if (it.UV) geo.setAttribute('uv', new THREE.BufferAttribute(it.UV, 2));
    geo.setIndex(new THREE.BufferAttribute(it.nv < 65536 ? new Uint16Array(it.I) : it.I, 1));
    if (!it.material.name) { it.material.color.getRGB(rgb, THREE.SRGBColorSpace); const hex = [rgb.r, rgb.g, rgb.b].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join(''); let nm = 'color_' + hex, k = 2; while (used.has(nm)) nm = `color_${hex}_${k++}`; used.add(nm); it.material.name = nm; }
    mats.add(it.material);
    const mesh = new THREE.Mesh(geo, it.material), n = usedNames.get(it.name) || 0; usedNames.set(it.name, n + 1);
    mesh.name = n ? `${it.name}.${String(n).padStart(3, '0')}` : it.name; group.add(mesh);
  }
  stats.materials = mats.size; stats.size = mx.map((v, a) => (v - mn[a]) * scale);
  return { group, stats };
}

/** Build one .glb file (binary glTF 2.0) holding the whole board, colours and name-plate textures included. */
export async function exportGLB(rootObj, opts = {}) {
  const { GLTFExporter } = await import('../vendor/three/GLTFExporter.js');      // loaded only when you export
  const { group, stats } = bakeForGLB(rootObj, opts);
  const buf = await new GLTFExporter().parseAsync(group, { binary: true, onlyVisible: true });
  const bytes = new Uint8Array(buf);
  return { bytes, base: safeName(opts.name), stats: { ...stats, bytes: bytes.length } };
}

/** Raw DEFLATE using the browser's built-in CompressionStream; resolves to null where it is unavailable (the zip is then stored uncompressed). */
async function deflateRaw(u8) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate-raw'), w = cs.writable.getWriter();
    w.write(u8); w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  } catch (e) { return null; }
}

/** Everything the toolbar button needs: the zip bytes plus a summary. */
export async function buildObjZip(rootObj, opts = {}) {
  const r = exportOBJ(rootObj, opts), enc = new TextEncoder();
  const readme = `SolderPlan 3D export\n\nFiles\n  ${r.base}.obj   geometry (Wavefront OBJ)\n  ${r.base}.mtl   materials, with the original colours\n${r.textures.map(t => `  ${t.name}   label texture used by the .mtl\n`).join('')}\nKeep the .obj, .mtl and any .png files in the same folder when you import.\n\nUnits: millimetres (1 unit = 1 mm). Y is up. The board is centred on X and Z, with its top face at Y = 0.\nIn Blender: File > Import > Wavefront (.obj), and set the scale to 0.001 if you want real-world metres.\nColours are sRGB. Opacity (LEDs), metalness and roughness are written as d, Pm and Pr.\n${r.stats.skippedInstanced ? `\nNote: ${r.stats.skippedInstanced} hole and pad discs were left out to keep the file a sensible size on this large board.\n` : ''}`;
  const files = [{ name: `${r.base}.obj`, data: enc.encode(r.obj) }, { name: `${r.base}.mtl`, data: enc.encode(r.mtl) }, ...r.textures, { name: 'README.txt', data: enc.encode(readme) }];
  for (const f of files) { const c = await deflateRaw(f.data); if (c && c.length < f.data.length) f.comp = c; }
  return { bytes: makeZip(files), base: r.base, stats: r.stats };
}

/* --------------------------------------------------------------- renderer */
export function open(container, ctx, hooks = {}) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
  catch (e) { throw new Error('WebGL is not available in this browser'); }
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.innerHTML = ''; container.hidden = false; container.appendChild(renderer.domElement);

  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x121820);
  const { root, bounds } = buildScene(THREE, ctx);
  scene.add(root);
  const size = Math.max(bounds.W, bounds.H, 30), cx = bounds.cx, cz = bounds.cz;

  scene.add(new THREE.HemisphereLight(0xdfe9f7, 0x3a4350, 0.85));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(cx - size * 0.5, size * 1.1, cz + size * 0.7); sun.target.position.set(cx, 0, cz);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004;
  const sc = sun.shadow.camera; sc.left = -size; sc.right = size; sc.top = size; sc.bottom = -size; sc.near = 1; sc.far = size * 4;
  scene.add(sun, sun.target);
  const under = new THREE.DirectionalLight(0xcfdcf0, 0.9); under.position.set(cx + size * 0.3, -size * 1.2, cz + size * 0.4); scene.add(under);   // so the solder side is not murky
  const fill = new THREE.DirectionalLight(0x9fb6d8, 0.5); fill.position.set(cx + size, size * 0.4, cz - size * 0.6); scene.add(fill);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size * 6, size * 6), new THREE.ShadowMaterial({ opacity: 0.35 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, -T - 14, cz); ground.receiveShadow = true; scene.add(ground);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, size * 20);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(cx, -2, cz); controls.enableDamping = true; controls.maxDistance = size * 5; controls.minDistance = 8;
  let side = 'top';
  const flipBtn = document.createElement('button');
  const applySide = () => {
    const p = cameraFor(side, size, cx, cz);
    camera.position.set(p.x, p.y, p.z); controls.target.set(cx, -2, cz); controls.update();
    flipBtn.textContent = side === 'top' ? 'Show underside' : 'Show top';
  };
  applySide();

  const bar = document.createElement('div'); bar.className = 'v3-bar';
  flipBtn.dataset.v = 'flip';
  const shotBtn = document.createElement('button'); shotBtn.dataset.v = 'shot'; shotBtn.textContent = 'Save image';
  const objBtn = document.createElement('button'); objBtn.dataset.v = 'glb'; objBtn.textContent = 'Export 3D model'; objBtn.title = 'Download the board as one .glb file with its colours embedded. Works with PowerPoint (Insert > 3D Models), Word, Blender and 3D viewers.';
  const exitBtn = document.createElement('button'); exitBtn.dataset.v = 'exit'; exitBtn.textContent = 'Back to 2D'; exitBtn.className = 'primary';
  bar.append(flipBtn, shotBtn, objBtn, exitBtn);
  const hint = document.createElement('div'); hint.className = 'v3-hint'; hint.textContent = 'Drag to orbit · wheel to zoom · right-drag to pan';
  container.append(bar, hint);
  bar.addEventListener('click', e => {
    const v = e.target.dataset && e.target.dataset.v; if (!v) return;
    if (v === 'exit') hooks.onExit && hooks.onExit();
    else if (v === 'shot') { renderer.render(scene, camera); renderer.domElement.toBlob(b => hooks.onShot && hooks.onShot(b), 'image/png'); }
    else if (v === 'glb') {
      objBtn.disabled = true; objBtn.textContent = 'Exporting…';
      exportGLB(root, { name: (ctx.P && ctx.P.name) || 'solderplan' })
        .then(r => hooks.onGlb && hooks.onGlb(new Blob([r.bytes], { type: 'model/gltf-binary' }), r.stats, r.base))
        .catch(err => hooks.onGlbError && hooks.onGlbError(err))
        .finally(() => { objBtn.disabled = false; objBtn.textContent = 'Export 3D model'; });
    }
    else if (v === 'flip') { side = side === 'top' ? 'under' : 'top'; applySide(); }
  });

  const resize = () => {
    const w = container.clientWidth || 800, h = container.clientHeight || 600;
    renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize); ro.observe(container); resize();

  let raf = 0, alive = true;
  const loop = () => { if (!alive) return; raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
  loop();

  return {
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); }); });
      renderer.dispose(); renderer.forceContextLoss && renderer.forceContextLoss();
      container.innerHTML = ''; container.hidden = true;
    },
  };
}
