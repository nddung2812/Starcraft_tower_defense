// Optional layer. What the home base becomes as its research climbs: a big new piece at every third
// level (tier = floor(level / 3)), a slightly larger building, and a proper moment when a level
// lands. Looks only: no stat, cost, timer or route is read from here. The core reaches it only
// through `game.baseTiers?.…`, so a missing file costs the dressing and nothing else.
//
// Everything hangs in one rig beside the core, not under it: the core is thrown away with its
// geometry every round, while these shapes are built once and only ever moved.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
export const TIER_EVERY = 3;
export const GROWTH = { level: 0.02 / 3, tier: 0.02, cap: 1.2 };
/** Seconds: when the light lands, when pieces start, the gap between them, how long one takes, the end. */
const SHOW = { strike: 0.34, first: 0.45, step: 0.11, piece: 0.5, grow: 1.1, end: 2.3 };
const POP = 0.55;                                    // an ordinary level: the growth and the flash
const TOPS = [1.9, 1.9, 1.9, 2.65, 2.8, 3.15];       // tallest solid part at each tier, before scaling (the ring asks for more: its far side stands behind the bar)
const BAR = { low: 2.35, gap: 0.32 };
const SHARDS = { first: 3, most: 20 };
/* The roof cannon sweeps a disc 1.75 wide between these heights; only thin light may cross it. */
export const CANNON_SWEEP = { radius: 1.76, low: 1.27, high: 1.74 };

const STEEL = 0x98a2ab, DARK = 0x3d464f, RED = 0xc22830, GOLD = 0xe8b23c, CYAN = 0x6fe0ff, AMBER = 0xffbf55, ICE = 0xd8f7ff;

export const tierOf = (level) => Math.floor(Math.max(0, level) / TIER_EVERY);
export const scaleOf = (level) => Math.min(GROWTH.cap, 1 + level * GROWTH.level + tierOf(level) * GROWTH.tier);

/* ------------------------------ shapes ------------------------------ */

const tint = new THREE.Color(), tintTo = new THREE.Color(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), mid = new THREE.Vector3();

/** Flat triangles from points, each turned to face away from `heart` and given its own tone. */
function facets(tris, heart, low, high = low, { dark = 0.62, vary = 0.1, glow = false } = {}) {
  const pos = [], col = [];
  let y0 = Infinity, y1 = -Infinity;
  for (const t of tris) for (const p of t) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  tris.forEach((t, i) => {
    a.set(...t[0]); b.set(...t[1]); c.set(...t[2]);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    if (n.lengthSq() < 1e-12) return;
    n.normalize();
    mid.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(heart);
    const list = n.dot(mid) < 0 ? [t[0], t[2], t[1]] : t, up = n.dot(mid) < 0 ? -n.y : n.y;
    // neighbouring facets differ a little, and what faces up is lighter: the shape reads without shadows
    const face = (1 - vary) + vary * 2 * ((i * 0.618) % 1) + (glow ? up * 0.18 : up * 0.1);
    for (const p of list) {
      const h = (p[1] - y0) / Math.max(1e-4, y1 - y0);
      tint.set(low).lerp(tintTo.set(high), h).multiplyScalar((dark + (1 - dark) * h) * face);
      pos.push(...p); col.push(tint.r, tint.g, tint.b);
    }
  });
  const g = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** A solid through several outlines with the same number of corners, capped at both ends. */
function loft(rings, low, high, opts) {
  const parts = [];
  const centre = (r) => r.reduce((s, p) => s.map((v, i) => v + p[i] / r.length), [0, 0, 0]);
  for (let k = 0; k < rings.length - 1; k++) {
    const p = rings[k], q = rings[k + 1], tris = [], n = p.length;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; tris.push([p[i], p[j], q[j]], [p[i], q[j], q[i]]); }
    for (const [end, r] of [[0, p], [rings.length - 2, q]]) if (k === end) for (let i = 1; i < n - 1; i++) tris.push([r[0], r[i], r[i + 1]]);
    const m = centre([centre(p), centre(q)]), mix = (at) => tint.set(low).lerp(tintTo.set(high ?? low), at / (rings.length - 1)).getHex();
    parts.push(facets(tris, new THREE.Vector3(...m), mix(k), mix(k + 1), rings.length > 2 ? { dark: 0.82, ...opts } : opts));
  }
  return parts.length > 1 ? mergeGeometries(parts) : parts[0];
}
/** A block standing on `y`, `x` outward and `z` across, with its corners cut and its top drawn in. */
const block = (x0, x1, w0, w1, y0, y1, low, high, { lean = 0, cut = 0.25, ...opts } = {}) => {
  const outline = (y, w, shift, k) => {
    const s = (x1 - x0) / 2 * k, m = (x0 + x1) / 2 + shift, ci = s * cut * 2, cw = w * cut * 2;
    return [[m - s, y, -w + cw], [m - s + ci, y, -w], [m + s - ci, y, -w], [m + s, y, -w + cw], [m + s, y, w - cw], [m + s - ci, y, w], [m - s + ci, y, w], [m - s, y, w - cw]];
  };
  return loft([outline(y0, w0, 0, 1), outline(y1, w1, lean, w1 / w0)], low, high, opts);
};
const turned = (g, angle) => g.rotateY(-angle);
const flat = (points, color) => {     // a lit patch lying on the ground
  const tris = [];
  for (let i = 1; i < points.length - 1; i++) tris.push([points[0], points[i], points[i + 1]]);
  return facets(tris, new THREE.Vector3(0, -9, 0), color, color, { dark: 1, vary: 0 });
};

/** A glow with no picture behind it: bright in the middle and nothing at its eight corners. */
function glowDisc(color, core = 0.9) {
  const g = new THREE.CircleGeometry(1, 8).toNonIndexed(), p = g.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) {
    const k = Math.hypot(p.getX(i), p.getY(i)) < 0.1 ? core : 0;
    tint.set(color).multiplyScalar(k); col.push(tint.r, tint.g, tint.b);
  }
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  return g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}
/** An open six-sided shaft of light; `stops` are [height, radius, brightness]. */
function shaft(stops, color) {
  const pos = [], col = [];
  for (let k = 0; k < stops.length - 1; k++) for (let i = 0; i < 6; i++) {
    const at = (s, j) => [Math.cos(j / 6 * TAU) * s[1], s[0], Math.sin(j / 6 * TAU) * s[1]], p = stops[k], q = stops[k + 1];
    const side = 0.65 + 0.35 * (i % 2);
    for (const [s, j] of [[p, i], [q, i], [q, i + 1], [p, i], [q, i + 1], [p, i + 1]]) {
      pos.push(...at(s, j)); tint.set(color).multiplyScalar(s[2] * side); col.push(tint.r, tint.g, tint.b);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}

/* Tier 1. A quarter of the apron (one short plate, one long pointed plate on the diagonal), and an
 * obelisk standing on that point. The gap at 1.2 is where the level 6 ground ring shines through. */
const arc = (r, angle, y) => [Math.cos(angle) * r, y, Math.sin(angle) * r];
function plate(half, inner, outer, point, y) {
  const under = [arc(inner, -half, 0), arc(outer, -half, 0), [point, 0, 0], arc(outer, half, 0), arc(inner, half, 0)];
  const top = [arc(inner + 0.03, -half * 0.9, y), arc(outer - 0.05, -half * 0.86, y), [point - 0.09, y, 0], arc(outer - 0.05, half * 0.86, y), arc(inner + 0.03, half * 0.9, y)];
  return loft([under, top], DARK, STEEL, { dark: 0.7, vary: 0.05 });
}
function chevron(r, spread, wide, y, color) {
  const l = arc(r - 0.1, -spread, y), h = arc(r - 0.1, spread, y);
  return mergeGeometries([[l, [r, y, 0], [r - wide, y, 0], [l[0] - wide * 0.8, y, l[2]]], [h, [r, y, 0], [r - wide, y, 0], [h[0] - wide * 0.8, y, h[2]]]].map(p => flat(p, color)));
}
const apronSteel = () => mergeGeometries([
  loft([[arc(0.95, -TAU / 8, 0), arc(1.4, -TAU / 8, 0), arc(1.5, 0, 0), arc(1.4, TAU / 8, 0), arc(0.95, TAU / 8, 0)], [arc(0.95, -TAU / 8, 0.018), arc(1.4, -TAU / 8, 0.018), arc(1.5, 0, 0.018), arc(1.4, TAU / 8, 0.018), arc(0.95, TAU / 8, 0.018)]], 0x262d34, 0x3a434c, { vary: 0.02 }),
  plate(0.33, 1.29, 1.62, 1.93, 0.05),
  turned(plate(0.38, 1.29, 1.46, 1.53, 0.035), TAU / 8)
]);
const apronLight = () => mergeGeometries([
  chevron(1.82, 0.12, 0.05, 0.054, CYAN), chevron(1.68, 0.17, 0.04, 0.054, CYAN),
  ...[-1, 1].map(s => flat([arc(1.28, s * 0.34, 0.03), arc(1.64, s * 0.34, 0.03), arc(1.6, s * 0.385, 0.03), arc(1.28, s * 0.39, 0.03)], CYAN)),
  turned(flat([arc(1.3, -0.2, 0.04), arc(1.335, -0.2, 0.04), arc(1.335, 0.2, 0.04), arc(1.3, 0.2, 0.04)], AMBER), TAU / 8)
]);
const OBELISK = 1.36;
const prong = (s) => {         // one arm of the fork: a blade that leans out round the crystal and back in
  const cut = (y, z, w, d, tilt = 0) => [[OBELISK - d, y - tilt, s * z], [OBELISK, y, s * (z - w)], [OBELISK + d, y + tilt, s * z], [OBELISK, y, s * (z + w)]];
  return loft([cut(0.34, 0.11, 0.06, 0.13), cut(0.72, 0.245, 0.06, 0.13), cut(1.2, 0.2, 0.01, 0.03, 0.05)], 0x5d6974, 0xf4f8fb, { vary: 0.2 });
};
const obeliskSteel = () => mergeGeometries([
  block(1.2, 1.54, 0.27, 0.2, 0, 0.12, 0x222a31, 0x46515b),
  block(1.24, 1.5, 0.17, 0.13, 0.12, 0.4, 0x515d68, 0xaeb9c2, { vary: 0.16 }),
  block(1.27, 1.47, 0.15, 0.12, 0.4, 0.46, GOLD, 0xffd873, { dark: 0.85 }),
  prong(1), prong(-1)
]);
const obeliskLight = () => mergeGeometries([
  loft([[[1.49, 0.13, 0], [1.5, 0.13, 0.06], [1.46, 0.39, 0.035], [1.455, 0.39, 0]], [[1.53, 0.13, 0], [1.505, 0.13, 0.055], [1.475, 0.39, 0.03], [1.485, 0.39, 0]]], CYAN, ICE, { dark: 0.95, vary: 0 }),
  loft([[[1.49, 0.13, 0], [1.5, 0.13, -0.06], [1.46, 0.39, -0.035], [1.455, 0.39, 0]], [[1.53, 0.13, 0], [1.505, 0.13, -0.055], [1.475, 0.39, -0.03], [1.485, 0.39, 0]]], CYAN, ICE, { dark: 0.95, vary: 0 }),
  loft([[[1.28, 0.5, 0], [1.36, 0.5, 0.07], [1.44, 0.5, 0], [1.36, 0.5, -0.07]], [[1.35, 0.72, 0], [1.36, 0.72, 0.008], [1.37, 0.72, 0], [1.36, 0.72, -0.008]]], 0x2fa8e8, ICE, { dark: 0.95, vary: 0.15 }),
  ...[-1, 1].map(s => loft([[0.42, 0.2, 0.012], [0.72, 0.31, 0.014], [1.12, 0.228, 0.006]].map(([y, z, w]) => [[OBELISK - 0.02, y, s * (z - w)], [OBELISK + 0.02, y, s * (z - w)], [OBELISK, y, s * (z + w)]]), CYAN, ICE, { dark: 1, vary: 0 }))
]);

/* Tier 2. A long six-sided crystal, and the thin light each one feeds into the drum. */
const crystal = () => {
  const hex = (r, y, twist = 0) => Array.from({ length: 6 }, (_, i) => [Math.cos(i / 6 * TAU + twist) * r, y, Math.sin(i / 6 * TAU + twist) * r]);
  return loft([hex(0.012, -0.24), hex(0.15, -0.04), hex(0.13, 0.06, 0.2), hex(0.012, 0.29)], 0x0d5fb0, 0x6fe2ff, { dark: 0.8, vary: 0.34, glow: true });
};
const feed = () => {
  const from = [OBELISK - 0.08, 0.96, 0], to = [0.56, 0.98, 0];
  return mergeGeometries([[0.007, 0.8], [0.028, 0.16]].map(([w, k]) => {
    const g = loft([[[from[0], from[1] - w, 0], [from[0], from[1] + w * 0.6, w], [from[0], from[1] + w * 0.6, -w]], [[to[0], to[1] - w, 0], [to[0], to[1] + w * 0.6, w], [to[0], to[1] + w * 0.6, -w]]], CYAN, CYAN, { dark: 1, vary: 0 });
    const col = g.attributes.color; for (let i = 0; i < col.array.length; i++) col.array[i] *= k;
    return g;
  }));
};

/* Tier 3. The crown ring: eight folded gold plates, and a thinner ring of light turning against it. */
const RING_Y = 1.98;
const ringPlate = () => {
  const cut = (angle, r, w, h) => [arc(r - w, angle, 0), arc(r, angle, -h), arc(r + w, angle, 0), arc(r + w * 0.25, angle, h)];
  return mergeGeometries([
    loft([cut(-0.35, 1.3, 0.03, 0.022), cut(-0.1, 1.31, 0.085, 0.05), cut(0.1, 1.31, 0.085, 0.05), cut(0.35, 1.3, 0.03, 0.022)], 0xc98a24, 0xffe08c, { dark: 0.8, vary: 0.14 }),
    loft([cut(-0.075, 1.39, 0.02, 0.03), cut(0, 1.42, 0.09, 0.035), cut(0.075, 1.39, 0.02, 0.03)], RED, 0xe8454a, { dark: 0.85 })
  ]);
};
/** The stones set where two gold plates meet. */
const ringGem = () => loft([[[1.22, 0, 0], [1.3, 0, 0.05], [1.38, 0, 0], [1.3, 0, -0.05]], [[1.29, 0.075, 0], [1.3, 0.075, 0.008], [1.31, 0.075, 0], [1.3, 0.075, -0.008]]], 0x1a8ade, 0xb4f2ff, { dark: 0.85, vary: 0.25, glow: true });
const ringLight = () => {
  const cut = (angle, r, w, h) => [arc(r - w, angle, 0), arc(r, angle, -h), arc(r + w, angle, 0), arc(r, angle, h)];
  return loft([cut(-0.22, 1.1, 0.008, 0.008), cut(-0.05, 1.1, 0.024, 0.024), cut(0.22, 1.1, 0.008, 0.008)], CYAN, ICE, { dark: 0.85, vary: 0.06 });
};

/* Tier 4. A swept sail, slim at the foot so a unit on the diagonal tile stays in view: out past the cannon's reach, then up and back in over the ring. */
const SAIL = [   // inner edge, outer edge, height, half thickness
  [1.47, 1.53, 0.1, 0.045], [1.53, 1.6, 0.84, 0.055], [1.79, 2.02, 1.25, 0.06], [1.8, 2.1, 1.72, 0.05], [1.68, 1.92, 2.2, 0.035], [1.5, 1.52, 2.76, 0.008]
];
const sailSteel = () => loft(SAIL.map(([i, o, y, t]) => [[i, y, 0], [i + (o - i) * 0.45, y + 0.03, t], [o, y - 0.03, 0], [i + (o - i) * 0.45, y + 0.03, -t]]), 0x5b6670, 0xeef3f7, { dark: 0.85, vary: 0.14 });
const sailLight = () => mergeGeometries([
  loft(SAIL.map(([, o, y, t]) => [[o - 0.012, y - 0.03, t * 0.4 + 0.004], [o + 0.034, y - 0.02, 0], [o - 0.012, y - 0.03, -t * 0.4 - 0.004]]), 0xff9a30, 0xffe9b0, { dark: 0.95, vary: 0 }),
  ...[-1, 1].map(s => loft([[1.9, 1.3, 0.066], [1.95, 1.62, 0.058], [1.84, 2.08, 0.045]].map(([x, y, z]) => [[x - 0.03, y, s * z], [x, y, s * (z + 0.012)], [x + 0.03, y, s * z]]), CYAN, ICE, { dark: 0.95, vary: 0 }))
]);

/* Tier 5. The star: six spikes on eight valleys, the lower one long. Its column and its shards. */
const STAR_Y = 2.62;
const star = () => {
  const v = 0.105, tips = [[[0, 0.5, 0], 1], [[0, -0.56, 0], 1], [[0.34, 0, 0], 0], [[-0.34, 0, 0], 0], [[0, 0, 0.34], 2], [[0, 0, -0.34], 2]], tris = [];
  for (const [tip, axis] of tips) {
    const s = Math.sign(tip[axis]), [u, w] = [0, 1, 2].filter(k => k !== axis);
    const valley = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([p, q]) => { const at = [0, 0, 0]; at[axis] = s * v; at[u] = p * v; at[w] = q * v; return at; });
    for (let i = 0; i < 4; i++) tris.push([valley[i], valley[(i + 1) % 4], tip]);
  }
  return facets(tris, new THREE.Vector3(), 0xc25f08, 0xffd45c, { dark: 0.85, vary: 0.42, glow: true });
};
const shard = () => {
  const tri = (r, y, twist) => Array.from({ length: 4 }, (_, i) => [Math.cos(i / 4 * TAU + twist) * r, y, Math.sin(i / 4 * TAU + twist) * r]);
  return loft([tri(0.006, -0.1, 0), tri(0.05, 0.02, 0.3), tri(0.006, 0.16, 0)], 0x1a86d8, 0x9deeff, { dark: 0.85, vary: 0.34, glow: true });
};

/* ----------------------------- materials ---------------------------- */

/* Clean plate, not the worn finish: its dust and scratches turn small folded pieces to bone, and
 * here the facets are the detail. */
const steel = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0.38, roughness: 0.42 });
/** Polished gold with a little warmth of its own, so its shaded side is never brown. */
const gilt = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0.55, roughness: 0.3, emissive: 0x4a2c04, emissiveIntensity: 0.6 });
const lit = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
// Added light takes no haze: the haze would paint the dark rim of every glow.
const air = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending });
const gem = lit();           // unlit, or the light on top of its own glow burns every facet out to white
const seams = lit(), edges = lit(), hoop = lit(), feeds = air(), halos = air(), starHalo = air(), column = air();

/* ------------------------------- pieces ------------------------------ */

const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), e4 = new THREE.Euler(), p4 = new THREE.Vector3(), s4 = new THREE.Vector3(), tiny = 1e-4;
const put = (x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) => m4.compose(p4.set(x, y, z), q4.setFromEuler(e4.set(rx, ry, rz)), s4.set(Math.max(tiny, sx), Math.max(tiny, sy), Math.max(tiny, sz)));
const DIAG = (i) => TAU / 8 + i * TAU / 4;
const easeOut = (k) => 1 - (1 - k) ** 3;
const clamp = (k) => Math.min(1, Math.max(0, k));
const over = (k) => k >= 1 ? 1 : k <= 0 ? 0 : 1 + 2.9 * (k - 1) ** 3 + 1.9 * (k - 1) ** 2;   // past the mark, then back
const hover = (i, t) => 0.95 + Math.sin(t * 1.5 + i * 1.7) * 0.025;

/*
 * Every piece is one instanced draw. `pose(i, k, t, n, face)` puts instance `i` in place: `k` is how
 * far it has assembled (0 to 1, past 1 on the overshoot) and `t` the layer's clock. `turns` marks
 * the ones that never sit still. `wait` is where the piece stands in the queue of a ceremony.
 */
const PIECES = [
  { tier: 1, name: 'apron', shape: apronSteel, skin: steel, count: 4, wait: 0, shadow: false,
    pose: (i, k) => put(0, 0, 0, 0, -DIAG(i), 0, 0.55 + 0.45 * k, k, 0.55 + 0.45 * k) },
  { tier: 1, name: 'seams', shape: apronLight, skin: seams, count: 4, wait: 5,
    pose: (i, k) => put(0, 0, 0, 0, -DIAG(i), 0, 0.55 + 0.45 * k, k, 0.55 + 0.45 * k) },
  { tier: 1, name: 'obelisks', shape: obeliskSteel, skin: steel, count: 4, wait: 5, shadow: true,
    pose: (i, k) => put(0, 0, 0, 0, -DIAG(i), 0, 1, k, 1) },
  { tier: 1, name: 'slits', shape: obeliskLight, skin: seams, count: 4, wait: 5,
    pose: (i, k) => put(0, 0, 0, 0, -DIAG(i), 0, 1, k, 1) },
  { tier: 2, name: 'crystals', shape: crystal, skin: gem, count: 4, wait: 0, turns: true, shadow: true,
    pose: (i, k, t) => put(Math.cos(DIAG(i)) * OBELISK, hover(i, t) + (1 - Math.min(1, k)) * 2.2, Math.sin(DIAG(i)) * OBELISK, 0, t * 0.8 + i + (1 - k) * 7, 0, Math.min(1.25, k)) },
  { tier: 2, name: 'crystalGlow', shape: () => glowDisc(0x2f9ee0, 0.26), skin: halos, count: 4, wait: 2, turns: true, faces: true,
    pose: (i, k, t, n, face) => m4.compose(p4.set(Math.cos(DIAG(i)) * OBELISK, hover(i, t), Math.sin(DIAG(i)) * OBELISK), face, s4.setScalar(Math.max(tiny, k * (0.36 + Math.sin(t * 2.4 + i) * 0.04)))) },
  { tier: 2, name: 'feeds', shape: feed, skin: feeds, count: 4, wait: 6,
    pose: (i, k) => put(0, 0, 0, 0, -DIAG(i), 0, 1, k, k) },
  { tier: 3, name: 'ring', shape: ringPlate, skin: gilt, count: 8, wait: 0, turns: true, shadow: true,
    pose: (i, k, t) => { const at = i / 8 * TAU + t * 0.16, away = (1 - k) * 1.6; return put(Math.cos(at) * away, RING_Y + (1 - k) * 1.4, Math.sin(at) * away, 0, -at, (1 - k) * 1.2, Math.min(1, k * 1.6)); } },
  { tier: 3, name: 'ringGems', shape: ringGem, skin: gem, count: 8, wait: 8, step: 0.05, turns: true,
    pose: (i, k, t) => put(0, RING_Y, 0, 0, -((i + 0.5) / 8 * TAU + t * 0.16), 0, k) },
  { tier: 3, name: 'ringLight', shape: ringLight, skin: hoop, count: 12, wait: 5, step: 0.05, turns: true,
    pose: (i, k, t) => put(0, RING_Y + 0.02, 0, 0, t * 0.42 - i / 12 * TAU, 0, k) },
  { tier: 4, name: 'sails', shape: sailSteel, skin: steel, count: 4, wait: 0, step: 0.2, shadow: true,
    pose: (i, k) => sailPose(i, k) },
  { tier: 4, name: 'sailEdges', shape: sailLight, skin: edges, count: 4, wait: 0, step: 0.2,
    pose: (i, k) => sailPose(i, k) },
  { tier: 5, name: 'star', shape: star, skin: gem, count: 1, wait: 0, turns: true, shadow: true,
    pose: (i, k, t) => put(0, STAR_Y + Math.sin(t * 1.1) * 0.05 + (1 - k) * 3.5, 0, 0, t * 0.55 + (1 - k) * 9, 0, Math.min(1.2, k)) },
  { tier: 5, name: 'starGlow', shape: () => glowDisc(0xffa030, 0.3), skin: starHalo, count: 1, wait: 1, turns: true, faces: true,
    pose: (i, k, t, n, face) => m4.compose(p4.set(0, STAR_Y + Math.sin(t * 1.1) * 0.05, 0), face, s4.setScalar(Math.max(tiny, k * (0.95 + Math.sin(t * 2.1) * 0.07)))) },
  { tier: 5, name: 'column', shape: () => shaft([[STAR_Y + 0.35, 0.015, 0.7], [STAR_Y + 0.9, 0.07, 0.5], [4.6, 0.1, 0.25], [7, 0.16, 0]], 0xffd98a), skin: column, count: 1, wait: 3,
    pose: (i, k) => put(0, 0, 0, 0, 0, 0, k, 1, k) },
  { tier: 5, name: 'shards', shape: shard, skin: gem, count: SHARDS.most, wait: 4, step: 0.09, turns: true, grows: true,
    pose: (i, k, t, n) => { const at = i / n * TAU - t * 0.7, r = 0.66 + 0.1 * (i % 2) + (1 - k) * 1.5; return put(Math.cos(at) * r, STAR_Y + Math.sin(t * 1.3 + i * 2.1) * 0.1 + (i % 3 - 1) * 0.1, Math.sin(at) * r, 0.25, t * 1.6 + i, 0.2, Math.min(1.2, k)); } }
];
/** The sails open like a flower: folded flat outward to begin with, swinging up about their feet. */
function sailPose(i, k) {
  const at = DIAG(i), foot = 1.5, fold = (1 - k) * -1.35;
  put(foot, 0.05, 0, 0, 0, fold, Math.min(1, 0.3 + 0.7 * k), Math.max(0.01, k), 1);
  m4.multiply(new THREE.Matrix4().makeTranslation(-foot, -0.05, 0));
  return m4.premultiply(new THREE.Matrix4().makeRotationY(-at));
}

const built = new Map();
const shapeOf = (piece) => { if (!built.has(piece.name)) built.set(piece.name, piece.shape()); return built.get(piece.name); };
const BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 4.5);

/* The show itself: light out of the sky, and a wide shock ring with eight corners. */
const strikeShape = shaft([[0, 1.5, 0.9], [0.5, 0.75, 0.75], [4, 0.5, 0.55], [16, 0.7, 0]], 0xffe2a0);
const strikeCore = shaft([[0, 0.5, 1], [4, 0.2, 0.9], [16, 0.25, 0]], 0xffffff);
const shockShape = (() => {      // a hard bright rim with a faint skirt trailing inward
  const pos = [], col = [], bands = [[0.66, 0, 0.9, 0.2], [0.9, 0.2, 0.955, 1], [0.955, 1, 1, 0.5]];
  for (const [r0, k0, r1, k1] of bands) for (let i = 0; i < 8; i++) for (const [out, d] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
    const at = (i + d) / 8 * TAU + TAU / 16, r = out ? r1 : r0, k = (out ? k1 : k0) * (i % 2 ? 1 : 0.7);
    pos.push(Math.cos(at) * r, 0, Math.sin(at) * r); col.push(k, k, k);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
})();

export class BaseTiers {
  constructor(game) {
    this.game = game;
    this.core = null;
    this.level = 0;
    this.tier = 0;
    this.scale = 1;
    this.time = 0;
    this.show = null;          // the ceremony, or the pop of an ordinary level, while it runs
    this.rig = new THREE.Group();
    this.rig.name = 'baseTiers';
    this.rig.visible = false;
    this.meshes = PIECES.map((piece) => {
      const mesh = new THREE.InstancedMesh(shapeOf(piece), piece.skin, piece.count);
      mesh.name = piece.name;
      mesh.visible = false;
      mesh.castShadow = !!piece.shadow;
      mesh.receiveShadow = piece.skin === steel || piece.skin === gilt;
      mesh.boundingSphere = BOUNDS;
      mesh.userData.piece = piece;
      if (piece.skin.transparent) mesh.renderOrder = 3;
      this.rig.add(mesh);
      return mesh;
    });
    game.world.add(this.rig);
    game.on('baseUpgraded', (level) => this.celebrate(level));
    game.on('change', () => this.sync());
    this.sync();
  }

  /** Names of the pieces on the base right now. */
  get features() { return this.meshes.filter(m => m.visible).map(m => m.name); }
  get still() { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }

  /** Follow the base without a show: a new round, a loaded save, a new run, or a base that is gone. */
  sync() {
    const { game } = this, core = game.core;
    if (!core || core.dead) { this.endShow(); this.core = null; this.rig.visible = false; return; }
    if (core === this.core && game.baseLevel === this.level) return;
    this.endShow();
    this.core = core;
    this.dress(game.baseLevel);
    this.resize(scaleOf(this.level));
    this.pose();
  }

  dress(level) {
    this.level = level;
    this.tier = tierOf(level);
    this.rig.visible = this.tier > 0;
    this.rig.position.set(this.core.x, 0, this.core.z);
    for (const mesh of this.meshes) {
      const { piece } = mesh.userData;
      mesh.visible = piece.tier <= this.tier;
      if (piece.grows) mesh.count = Math.min(piece.count, SHARDS.first + Math.max(0, this.tier - piece.tier));
      mesh.userData.settled = false;
    }
    // Clear of the tallest part at full size, so the bar never waits for the growth.
    this.core.bar.group.position.y = Math.max(BAR.low, TOPS[Math.min(this.tier, TOPS.length - 1)] * scaleOf(level) + BAR.gap);
  }

  resize(scale) {
    this.scale = scale;
    this.core.model.scale.setScalar(scale);
    this.core.scan.scale.setScalar(scale);
    this.rig.scale.setScalar(scale);
  }

  /** A level lands. Every third one is a ceremony. */
  celebrate(level) {
    const { game } = this;
    if (!game.core || game.core.dead) return;
    if (game.core !== this.core) this.sync();
    this.endShow();
    const from = this.scale, tier = level % TIER_EVERY === 0;
    this.dress(level);
    if (this.still) { this.resize(scaleOf(level)); this.pose(); return; }
    this.show = { t: 0, from, to: scaleOf(level), tier: tier ? this.tier : 0, struck: false, light: this.core.light.intensity, extras: [] };
    if (tier) {
      const add = (shape, color, y = 0) => {
        const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color, vertexColors: true, toneMapped: false, fog: false, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending }));
        mesh.position.set(this.core.x, y, this.core.z);
        mesh.renderOrder = 4;
        mesh.visible = false;
        game.world.add(mesh);
        this.show.extras.push(mesh);
      };
      add(strikeShape, 0xffffff); add(strikeCore, 0xffffff);
      add(shockShape, 0xffd27a, 0.09); add(shockShape, 0x7fe3ff, 0.1);
    } else this.land(0.6);
    this.pose();
  }

  /** The hit: sparks off the ground all the way round, light, and a knock on the camera. */
  land(power) {
    const { game, core } = this, n = Math.round(26 * power) + 8;
    for (let i = 0; i < n; i++) {
      const at = i / n * TAU + Math.random() * 0.3, out = 1 + Math.random() * 2 * power, up = 4 + Math.random() * 4.5 * power, warm = i % 3;
      game.fx.spawn(core.x + Math.cos(at) * 1.05, 0.25, core.z + Math.sin(at) * 1.05, Math.cos(at) * out, up, Math.sin(at) * out,
        0.75 + Math.random() * 0.6, warm ? 0.13 + Math.random() * 0.1 : 0.7, warm ? [1, 1, 1] : [0.45, 0.85, 1], { drag: 1.1, gravity: -9, ramp: !!warm, peak: 0.95, cool: 0.6 });
    }
    game.fx.ring({ x: core.x, z: core.z }, 4 + power * 2, 0xffe0a0);
    game.stage.kick(0.8 + power * 1.6);
  }

  endShow() {
    const { show } = this;
    if (!show) return;
    this.show = null;
    for (const mesh of show.extras) { this.game.world.remove(mesh); mesh.material.dispose(); }   // the shapes are shared
    if (this.core) { this.core.light.intensity = show.light; this.resize(show.to); }
    for (const mesh of this.meshes) mesh.userData.settled = false;
  }

  runShow(dt) {
    const { show, game, core } = this;
    show.t += dt;
    const t = show.t, begin = show.tier ? SHOW.strike : 0;
    if (show.tier && !show.struck && t >= SHOW.strike) {
      show.struck = true;
      this.land(1.5);
      game.sfx.unlock();
    }
    const flash = t < begin ? 0 : Math.exp(-(t - begin) * 3.2);
    core.light.intensity = show.light + flash * (show.tier ? 60 : 26);
    this.resize(show.from + (show.to - show.from) * easeOut(clamp((t - begin) / (show.tier ? SHOW.grow : POP))));
    if (show.tier) {
      const [sky, heart, gold, blue] = show.extras;
      // the light drops from the sky, holds for a breath, then thins away
      const fall = clamp(t / SHOW.strike), gone = clamp((t - SHOW.strike - 0.15) / 0.95), thin = 1 - 0.75 * easeOut(gone);
      for (const mesh of [sky, heart]) {
        mesh.visible = gone < 1;
        mesh.position.y = (1 - fall * fall) * 15;
        mesh.scale.set(thin * (0.4 + 0.6 * fall), 1, thin * (0.4 + 0.6 * fall));
        mesh.material.opacity = (1 - gone) * (mesh === heart ? 1 : 0.75);
        mesh.rotation.y = t * 0.8;
      }
      [[gold, 0, 5.4], [blue, 0.16, 3.9]].forEach(([mesh, late, reach], i) => {
        const k = clamp((t - SHOW.strike - late) / 0.95);
        mesh.visible = k > 0 && k < 1;
        mesh.scale.setScalar(0.8 + easeOut(k) * reach);
        mesh.rotation.y = (i ? -1 : 1) * k * 0.5;
        mesh.material.opacity = (1 - k) ** 1.4;
      });
    }
    if (t >= (show.tier ? SHOW.end : 1.4)) this.endShow();
  }

  /** How far instance `i` of a piece has assembled. */
  grown(piece, i) {
    const { show } = this;
    if (!show?.tier) return 1;
    const fresh = piece.tier === show.tier || (piece.grows && show.tier > piece.tier && i === this.meshes.find(m => m.userData.piece === piece).count - 1);
    if (!fresh) return 1;
    const turn = piece.grows && show.tier > piece.tier ? 0 : piece.wait * SHOW.step + i * (piece.step ?? SHOW.step);
    return over(clamp((show.t - SHOW.first - turn) / SHOW.piece));
  }

  pose() {
    if (!this.rig.visible) return;
    const face = this.game.camera.quaternion;
    for (const mesh of this.meshes) {
      const { piece, settled } = mesh.userData;
      if (!mesh.visible || (settled && !piece.turns)) continue;
      for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, piece.pose(i, this.grown(piece, i), this.time, mesh.count, face));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.userData.settled = !this.show;
    }
    const slow = 0.5 + 0.5 * Math.sin(this.time * 1.9);
    seams.color.setScalar(0.78 + slow * 0.3);
    edges.color.setScalar(0.88 + slow * 0.16);
    feeds.color.setScalar(0.55 + 0.45 * Math.abs(Math.sin(this.time * 3.1)));
    column.color.setScalar(0.62 + slow * 0.2);
  }

  update(dt) {
    this.sync();
    if (!this.core) return;
    this.time += dt;
    if (this.show) this.runShow(dt);
    this.pose();
  }
}

export function installBaseTiers(game) {
  game.baseTiers = new BaseTiers(game);
  return game.baseTiers;
}
