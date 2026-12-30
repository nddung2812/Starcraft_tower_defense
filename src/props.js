import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './levels.js';
import { rockMaterial } from './scenery.js';
import { worn } from './wear.js';

/*
 * What grows, lies and stands on the map: low-poly shapes with visible facets, a few instanced draw
 * calls per map. Nothing here owns a tile. On open ground there is only ankle-high clutter along
 * the canyon walls, so it never reads as an obstacle; everything tall stands on the rock.
 */
const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const paint = new THREE.Color();
/** One coloured part; `shade` darkens the bottom so the shape reads from its light and dark alone. */
function part(geo, matrix, color, shade = 0.55) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv'); g.applyMatrix4(matrix);
  g.computeBoundingBox();
  const p = g.attributes.position, { min, max } = g.boundingBox, c = new Float32Array(p.count * 3);
  paint.set(color);
  for (let i = 0; i < p.count; i++) {
    const k = shade + (1 - shade) * (p.getY(i) - min.y) / Math.max(1e-4, max.y - min.y);
    c[i * 3] = paint.r * k; c[i * 3 + 1] = paint.g * k; c[i * 3 + 2] = paint.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const weld = (parts) => mergeGeometries(parts, false);
const cone = (r, h, n = 6) => new THREE.ConeGeometry(r, h, n).translate(0, h / 2, 0);
const stem = (r0, r1, h, n = 5) => new THREE.CylinderGeometry(r1, r0, h, n).translate(0, h / 2, 0);
const slab = (w, h, d) => new THREE.BoxGeometry(w, h, d);
/** A stone with flat facets: an icosahedron pushed about, sitting on its base. */
function stone(seed, squash = 0.7, detail = 1) {
  const r = mulberry32(seed), g = new THREE.IcosahedronGeometry(0.5, detail), p = g.attributes.position, cut = {};
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(3)).join();
    const k = cut[key] ??= 0.72 + r() * 0.5;
    p.setXYZ(i, p.getX(i) * k, Math.max(-0.2, p.getY(i) * k * squash), p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
const blades = (n, h, color, seed) => {
  const r = mulberry32(seed);
  return weld(Array.from({ length: n }, () => part(new THREE.ConeGeometry(0.022, h * (0.6 + r() * 0.6), 3).translate(0, h * 0.4, 0),
    M((r() - 0.5) * 0.2, 0, (r() - 0.5) * 0.2, (r() - 0.5) * 0.9, r() * 6, (r() - 0.5) * 0.9), color, 0.4)));
};
/*
 * Trees: flat facets on purpose, one tree under about 300 triangles. Each kind is a short list of
 * shapes, and scatter() picks one for every tree from where it stands, so a grove is never one tree
 * repeated.
 */
const between = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), k);
/** Triangles from one point to a closed rim around it; `up` faces them to the sky, else to the ground. */
function fan(y, rim, up = true) {
  const v = [];
  rim.forEach((a, i) => { const b = rim[(i + 1) % rim.length]; v.push(0, y, 0, ...(up ? b : a), ...(up ? a : b)); });
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}
const UP = new THREE.Vector3(0, 1, 0);
/** A tapering limb from `a` to `b`, sunk a little into whatever it grows from. */
function limb(a, b, r0, r1, color, n = 5, shade = 0.8) {
  const from = new THREE.Vector3(...a), along = new THREE.Vector3(...b).sub(from), h = along.length();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, along.normalize());
  return part(new THREE.CylinderGeometry(r1, r0, h + r0 * 0.4, n, 1, r1 < 0.012).translate(0, h / 2 - r0 * 0.2, 0), new THREE.Matrix4().compose(from, q, new THREE.Vector3(1, 1, 1)), color, shade);
}
/** Tiers of folded boughs, uneven and drooping, round a trunk. `snow` lies along the top of each bough, deeper toward the crown. */
function conifer({ seed, green, tip, bark = 0x5a4232, snow = 0, h = 1.75, r = 0.55, tiers = 6, bare = 0.3, boughs = 7 }) {
  const rnd = mulberry32(seed), sway = [(rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12];
  const parts = [limb([0, -0.12, 0], [sway[0] * 0.6, h * 0.8, sway[1] * 0.6], 0.085, 0.02, bark, 6, 0.6)];
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1), last = t === tiers - 1, n = boughs - Math.round(k * 2.4);
    const wide = r * (1 - k * 0.74) * (0.9 + rnd() * 0.2), droop = wide * (0.42 + rnd() * 0.2), rise = (h - bare) / tiers * (last ? 1.25 : 1.2);
    const y = bare + (h - bare - rise * 0.9) * k ** 0.92 + droop * 0.4, rim = [];
    for (let i = 0; i < n * 2; i++) {
      // even: the end of a bough, now and then a broken one; odd: the fold between two
      const a = (i + (rnd() - 0.5) * 0.7) * Math.PI / n, out = i % 2 ? wide * (0.56 + rnd() * 0.14) : wide * (rnd() < 0.12 ? 0.7 : 0.9 + rnd() * 0.28);
      rim.push([Math.cos(a) * out, i % 2 ? -droop * 0.25 : -droop * (0.8 + rnd() * 0.4), Math.sin(a) * out]);
    }
    const seat = M(sway[0] * k + (rnd() - 0.5) * 0.07, y, sway[1] * k + (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.16, t * 0.9 + rnd(), (rnd() - 0.5) * 0.16);
    const leaf = between(green, tip, Math.min(1, Math.max(0, k + (rnd() - 0.5) * 0.35)));
    parts.push(part(fan(rise, rim), seat, leaf, 1.45), part(fan(-droop * 0.1, rim, false), seat, between(leaf, 0x0a1210, 0.6), 0.8));
    if (snow) {
      const lie = rim.map(([x, py, z], i) => { const f = Math.min(0.96, snow * (i % 2 ? 0.35 + k * 0.4 + rnd() * 0.3 : 0.72 + k * 0.15 + rnd() * 0.24)); return [x * f, rise + (py - rise) * f + 0.018, z * f]; });
      parts.push(part(fan(rise + 0.03, lie), seat, 0xe6eef6, 0.88));
    }
  }
  return weld(parts);
}
/** A trunk that forks, and a canopy of squashed lumps, darker low and inside. `lumps`: [x, y, z, width, detail]. */
function broadleaf({ seed, green, tip, bark = 0x54443a, fork = 0.5, lumps }) {
  const rnd = mulberry32(seed), knee = [(rnd() - 0.5) * 0.1, fork * 0.5, (rnd() - 0.5) * 0.1], crotch = [(rnd() - 0.5) * 0.16, fork, (rnd() - 0.5) * 0.16];
  const high = Math.max(...lumps.map(l => l[1])), low = Math.min(...lumps.map(l => l[1]));
  return weld([limb([0, -0.14, 0], knee, 0.125, 0.078, bark, 6, 0.55), limb(knee, crotch, 0.078, 0.066, bark, 6, 0.8),
    ...lumps.slice(0, 3).map(([x, y, z]) => limb(crotch, [x * 0.8, y, z * 0.8], 0.055, 0.01, bark, 4, 0.7)),
    ...lumps.map(([x, y, z, w, detail], i) => part(stone(seed + i, 0.86, detail), M(x, y, z, (rnd() - 0.5) * 0.4, rnd() * 6, (rnd() - 0.5) * 0.4, w), between(green, tip, 0.8 * (y - low) / (high - low) + rnd() * 0.2), 0.5))]);
}
/** A dead tree: a bent trunk that forks and forks again. Most limbs taper out, some are snapped short. */
function snag({ seed, color, tip, h = 1.3, spread = 0.8 }) {
  const rnd = mulberry32(seed), parts = [], tilt = () => new THREE.Vector3((rnd() - 0.5) * 0.36, 0, (rnd() - 0.5) * 0.36);
  const grow = (from, dir, len, r, depth, side = false) => {
    const snapped = side && depth < 2 && rnd() < 0.3, to = from.clone().addScaledVector(dir, snapped ? len * 0.6 : len), end = r * (snapped ? 0.75 : depth ? 0.74 : 0.14);
    parts.push(limb(from.toArray(), to.toArray(), r, end, between(color, tip, Math.min(1, (from.y + to.y) / 2 / h)), depth > 2 ? 6 : depth ? 5 : 4, 0.82));
    if (!depth || snapped) return;
    const turn = rnd() * 6.28, forks = depth === 2 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      // the first fork carries on much the way its parent went; the others leave sideways
      const a = turn + i * 6.28 / forks + (rnd() - 0.5) * 0.8, w = spread * (i ? 1 + rnd() * 0.6 : 0.35);
      grow(to, dir.clone().add(new THREE.Vector3(Math.cos(a) * w, 0.05, Math.sin(a) * w)).normalize(), len * (0.72 + rnd() * 0.35), end * (i ? 0.78 : 0.98), depth === 3 && i ? 1 : depth - 1, i > 0);
    }
  };
  parts.push(limb([0, -0.16, 0], [0, 0.16, 0], 0.155, 0.1, between(color, tip, 0.1), 6, 0.7));
  grow(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0).add(tilt()).normalize(), h * 0.36, 0.115, 3);
  return weld(parts);
}
const PINES = [{ seed: 3 }, { seed: 14, h: 2, r: 0.46, tiers: 7, bare: 0.36 }, { seed: 25, h: 1.6, r: 0.6, tiers: 5, bare: 0.42, boughs: 8 }, { seed: 41, h: 1.35, r: 0.5, tiers: 5, bare: 0.2 }];
const pines = (look) => PINES.map(p => conifer({ ...p, ...look }));
const leafy = (look) => [
  { seed: 7, lumps: [[0.02, 1.12, 0.02, 0.86, 1], [0.36, 0.86, 0.12, 0.62, 0], [-0.34, 0.9, 0.14, 0.66, 1], [-0.02, 0.88, -0.32, 0.64, 0], [0.1, 0.8, 0.34, 0.5, 0]] },
  { seed: 19, fork: 0.42, lumps: [[-0.2, 0.98, 0.04, 0.8, 1], [0.34, 0.84, -0.06, 0.7, 1], [0.1, 0.74, 0.32, 0.56, 0], [0.14, 1.12, -0.12, 0.6, 0], [-0.42, 0.76, -0.16, 0.5, 0]] },
  { seed: 30, fork: 0.6, lumps: [[0, 1.4, 0, 0.68, 1], [0.18, 1.08, 0.16, 0.74, 1], [-0.24, 1.02, -0.06, 0.66, 0], [0.12, 1, -0.28, 0.54, 0], [-0.1, 0.84, 0.24, 0.48, 0]] }
].map(t => broadleaf({ ...t, ...look }));
const snags = (color, tip) => [{ seed: 2 }, { seed: 9, h: 1.55, spread: 0.6 }, { seed: 23, h: 1.1, spread: 1.1 }, { seed: 31, h: 1.4 }].map(t => snag({ ...t, color, tip }));
/** Conifers and broadleaf trees by turns, so any few neighbours in the list are a mixed wood. */
const woods = (needles, leaves) => { const wide = leafy(leaves); return pines(needles).flatMap((p, i) => (wide[i] ? [p, wide[i]] : [p])); };
/**
 * Which of `n` shapes stands at a spot: a hash of the place, so the scatter's own random stream is not
 * touched. One section of the map uses four neighbours from the list, which caps its draw calls.
 */
const hash = (x, z) => { const h = Math.imul(Math.round(x * 64) ^ Math.imul(Math.round(z * 64), 0x9e3779b1), 0x2c1b3c6d); return (h ^ (h >>> 15)) >>> 0; };
const pick = (x, z, n) => (hash(Math.floor(x / SECTION), Math.floor(z / SECTION)) % n + hash(x, z) % Math.min(4, n)) % n;
const shards = (color, seed, n = 6, h = 1) => {
  const r = mulberry32(seed);
  return weld(Array.from({ length: n }, (_, i) => {
    const s = h * (i ? 0.35 + r() * 0.45 : 1), lean = i ? 0.25 + r() * 0.45 : 0.08;
    return part(new THREE.CylinderGeometry(0.02, 0.13 * s + 0.03, s, 6).translate(0, s * 0.45, 0), M(0, 0, 0, 0, i * 2.4 + r(), lean), color, 0.45);
  }));
};
const rib = (h, color) => {
  const curve = new THREE.CatmullRomCurve3([[0, -0.2, 0.62], [0, h * 0.55, 0.74], [0, h * 0.95, 0.42], [0, h * 1.05, 0.05]].map(p => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, 9, 0.055, 5), p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const t = uv.getX(i), c = curve.getPoint(Math.min(1, t)), k = 1.35 - t * 1.1;
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  g.computeVertexNormals();
  return part(g, new THREE.Matrix4(), color, 0.6);
};
const ribcage = (color) => {
  const parts = [];
  for (let i = 0; i < 6; i++) for (const s of [1, -1]) {
    const k = 1 - Math.abs(i - 2) * 0.13;
    parts.push(rib(1.5, color).applyMatrix4(M(i * 0.52 - 1.3, 0, 0, 0, s > 0 ? 0 : Math.PI, 0, k)));
    if (s > 0) parts.push(part(stone(i + 3, 0.8, 0), M(i * 0.52 - 1.3, 1.5 * k, 0, 0, 0, 0, 0.34), color));
  }
  return weld(parts);
};
/* Landmarks: one or two a map, big enough to steer by. */
const STEEL = 0x6c7072, DARK = 0x2c3338, RUST = 0x7a4a30, STRIPE = 0xb98a2c;
const wreck = () => weld([
  part(new THREE.CylinderGeometry(0.62, 0.78, 2.6, 8), M(0, 0.42, 0, 0, 0, 1.36), STEEL, 0.4),
  part(cone(0.62, 0.9, 8), M(1.25, 0.72, 0, 0, 0, -1.78), DARK),
  part(slab(1.0, 0.09, 1.9), M(-0.3, 0.72, 1.15, 0.35, 0.25, 0.1), STEEL),
  part(slab(0.8, 0.09, 1.1), M(-0.8, 0.2, -1.2, -0.5, -0.4, 0), RUST),
  part(slab(0.7, 0.8, 0.09), M(-1.25, 1.1, 0, 0, 0, 0.25), STRIPE),
  part(new THREE.CylinderGeometry(0.24, 0.3, 0.7, 7), M(-1.5, 0.5, 0.38, 0, 0, 1.4), DARK),
  part(new THREE.CylinderGeometry(0.24, 0.3, 0.7, 7), M(-1.5, 0.5, -0.38, 0, 0, 1.4), DARK),
  ...[0, 1, 2, 3].map(i => part(new THREE.TorusGeometry(0.7, 0.045, 4, 9), M(-0.9 + i * 0.52, 0.5 + i * 0.05, 0, 0, Math.PI / 2, 0.2), i % 2 ? RUST : DARK, 0.8))
]);
const mast = () => {
  const parts = [part(slab(1.1, 0.22, 1.1), M(0, 0.05, 0), DARK)];
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) parts.push(part(stem(0.045, 0.03, 3.2, 4), M(x * 0.38, 0, z * 0.38, -z * 0.1, 0, x * 0.1), STEEL));
  for (let i = 0; i < 4; i++) for (const a of [0, 1, 2, 3]) parts.push(part(slab(0.62 - i * 0.14, 0.035, 0.035), M(Math.sin(a * Math.PI / 2) * (0.31 - i * 0.07), 0.55 + i * 0.72, Math.cos(a * Math.PI / 2) * (0.31 - i * 0.07), 0, a * Math.PI / 2, i % 2 ? 0.5 : -0.5), RUST, 0.8));
  parts.push(part(new THREE.SphereGeometry(0.55, 9, 5, 0, Math.PI * 2, 0, 1.1).scale(1, 0.6, 1), M(0.25, 3.05, 0, 0, 0, -2.2), STEEL, 0.5));
  return weld(parts);
};
const arch = (seed) => {
  const parts = [], r = mulberry32(seed);
  for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI; parts.push(part(stone(seed + i, 0.95, 1), M(Math.cos(a) * 1.5, Math.sin(a) * 1.75 + 0.1, (r() - 0.5) * 0.2, r(), r() * 6, r(), 1.15 + Math.abs(Math.cos(a)) * 0.55), 0xffffff, 0.9)); }
  return weld(parts);
};
const stack = (seed) => { const r = mulberry32(seed); let y = 0; return weld([1.15, 0.95, 0.78, 0.9, 0.62].map((s, i) => { const g = part(stone(seed + i, 0.75, 1), M((r() - 0.5) * 0.12, y + s * 0.25, (r() - 0.5) * 0.12, 0, r() * 6, 0, s), 0xffffff, 0.9); y += s * 0.52; return g; })); };
const pods = (seed) => { const r = mulberry32(seed); return Array.from({ length: 5 }, (_, i) => ({ x: Math.cos(i * 1.4) * 0.22 * (i ? 1 : 0), z: Math.sin(i * 1.4) * 0.22 * (i ? 1 : 0), h: i ? 0.35 + r() * 0.5 : 1.15, r: i ? 0.1 + r() * 0.05 : 0.2 })); };
const stalks = (seed) => weld(pods(seed).map(p => part(stem(0.05, 0.025, p.h, 5), M(p.x, 0, p.z), 0x5a3a56)));
const bulbs = (seed) => weld(pods(seed).map(p => part(new THREE.IcosahedronGeometry(p.r, 1).scale(1, 1.25, 1), M(p.x, p.h + p.r * 0.6, p.z), 0xffffff, 0.45)));

/*
 * What each environment is dressed with. `on`: 'edge' is open floor beside a wall, 'rock' the high
 * ground. `per` is how many for each 100 tiles of that kind; `size` a range. `clump` gathers them
 * into groves. `glow` lights them from within; `stone` gives them the environment's own rock.
 */
const DRESS = {
  highland: [
    { make: () => woods({ green: 0x26391f, tip: 0x4d6530 }, { green: 0x2f421e, tip: 0x647634 }), on: 'rock', per: 11, size: [0.8, 1.5], clump: 0.5 },
    { make: () => blades(9, 0.24, 0x7d8f45, 3), on: 'edge', per: 42, size: [0.7, 1.3], clump: 0.35 },
    { make: () => blades(9, 0.32, 0x62783a, 4), on: 'rock', per: 26, size: [0.8, 1.6], clump: 0.35 }],
  redrock: [
    { make: () => stack(5), on: 'rock', per: 1.6, size: [0.7, 1.5], stone: true },
    { make: () => snags(0x5c4836, 0xa08a6e), on: 'rock', per: 2.6, size: [0.6, 1.1] },
    { make: () => blades(11, 0.2, 0xa88a52, 6), on: 'edge', per: 20, size: [0.7, 1.3], clump: 0.45 },
    { make: () => blades(11, 0.26, 0x8f7a48, 7), on: 'rock', per: 15, size: [0.8, 1.4], clump: 0.4 }],
  frost: [
    { make: () => pines({ green: 0x2c423f, tip: 0x486059, snow: 1 }), on: 'rock', per: 7, size: [0.8, 1.5], clump: 0.55 },
    { make: () => shards(0xb4dcf0, 4, 6, 1), on: 'rock', per: 2.4, size: [0.6, 1.5], gloss: 0.12 },
    { make: () => shards(0xc4e4f4, 9, 4, 0.22), on: 'edge', per: 7, size: [0.7, 1.2], gloss: 0.12 }],
  ember: [
    { make: () => shards(0x2a2628, 5, 7, 1.1), on: 'rock', per: 4.5, size: [0.6, 1.5], gloss: 0.22 },
    { make: () => snags(0x1a1614, 0x726a64), on: 'rock', per: 3, size: [0.7, 1.2] },
    { make: () => shards(0xff6a1c, 21, 4, 0.2), on: 'rock', per: 3, size: [0.6, 1.2], glow: 1.6 }],
  blight: [
    { make: () => stalks(6), on: 'rock', per: 5, size: [0.7, 1.5], clump: 0.5, id: 'pod' },
    { make: () => bulbs(6), on: 'rock', per: 5, size: [0.7, 1.5], clump: 0.5, id: 'pod', tint: 0x9ed838, glow: 0.55 },
    { make: () => rib(1.25, 0xc4b496), on: 'rock', per: 3, size: [0.6, 1.3] },
    { make: () => blades(7, 0.3, 0x6a4468, 5), on: 'edge', per: 26, size: [0.6, 1.2], clump: 0.4 }],
  dunes: [
    { make: () => shards(0x4fd0c8, 7, 7, 1.15), on: 'rock', per: 3, size: [0.6, 1.6], gloss: 0.1, glow: 0.12 },
    { make: () => blades(10, 0.26, 0xb09a5a, 5), on: 'edge', per: 20, size: [0.7, 1.3], clump: 0.45 },
    { make: () => blades(10, 0.32, 0xa08c50, 6), on: 'rock', per: 14, size: [0.8, 1.5], clump: 0.42 },
    { make: () => rib(1.1, 0xe0d2b4), on: 'rock', per: 1.6, size: [0.6, 1.4] }]
};
const MARKS = {
  highland: [mast, wreck], redrock: [() => arch(3), wreck], frost: [wreck, mast],
  ember: [() => arch(8), wreck], blight: [() => ribcage(0xcabb9c), wreck], dunes: [() => ribcage(0xe6d8ba), () => arch(12)]
};

const materials = new Map();
function material({ glow = 0, gloss = 0.88, tint = 0xffffff, metal = 0 }) {
  const key = [glow, gloss, tint, metal].join();
  if (!materials.has(key)) {
    const m = new THREE.MeshStandardMaterial({ color: tint, vertexColors: true, flatShading: true, roughness: gloss, metalness: metal });
    if (glow) m.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ${glow.toFixed(2)};`);
    };
    m.customProgramCacheKey = () => 'prop' + glow;
    if (metal) worn(m, 'armor');
    materials.set(key, m);
  }
  return materials.get(key);
}

const SECTION = 24;          // tiles a side: few enough draw calls, small enough to cull
/** @returns {{ group, solid: [[x, y]], occluders }} the dressing for one map, reproducible from its seed. */
export function buildProps({ layout, terrain, biome, seed }) {
  const { cols, rows, depth, core, spawns } = layout, group = new THREE.Group();
  group.name = 'dressing';
  const rnd = mulberry32(seed ^ 0x51f15e), solid = [], occluders = [];
  const d = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? 9 : depth[y * cols + x]);
  const wet = (x, z, pad = 1.25) => terrain.lakes.some(l => Math.hypot(x - l.x, z - l.z) < l.radius * pad);
  const clear = (x, y) => Math.hypot(x - core.x - 1, y - core.y - 1) > 4 && spawns.every(s => Math.hypot(x - s.x, y - s.y) > 4);
  const spots = { edge: [], rock: [] };
  for (let y = 2; y < rows - 2; y++) for (let x = 2; x < cols - 2; x++) {
    const here = d(x, y);
    if (here === 0 && clear(x, y)) {
      // which way the nearest wall lies: clutter hugs it and leaves the middle of the lane bare
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (d(x + dx, y + dy) > 0) { spots.edge.push([x, y, dx, dy]); break; }
    } else if (here >= 1.4 && !wet(x + 0.5, y + 0.5)) spots.rock.push([x, y, 0, 0]);
  }

  // Landmarks first, so the groves can keep off them.
  const marks = [], builders = MARKS[biome.id] || [];
  const stands = [...(layout.islands || []).filter(i => i.cells >= 7).map(i => [i.x, i.y, 0.62]),
    ...spots.rock.filter(([x, y]) => d(x, y) >= 2.6 && d(x, y) <= 6 && !(layout.peaks || []).some(p => Math.hypot(p[0] - x, p[1] - y) < 5)).sort(() => rnd() - 0.5).slice(0, 40).map(([x, y]) => [x + 0.5, y + 0.5, 1])];
  const want = Math.max(2, Math.round(cols / 28));
  for (const [x, z, k] of stands) {
    if (marks.length >= want) break;
    if (wet(x, z, 1.5) || x < 4 || z < 4 || x > cols - 4 || z > rows - 4 || marks.some(m => Math.hypot(m[0] - x, m[1] - z) < cols / 5)) continue;
    const make = builders[marks.length % builders.length];
    const geo = make(), isStone = String(make).includes('arch(');
    const mesh = new THREE.Mesh(geo, isStone ? rockMaterial() : material({ gloss: make === wreck || make === mast ? 0.5 : 0.8, metal: make === wreck || make === mast ? 0.55 : 0 }));
    const s = k * (1.05 + rnd() * 0.35);
    const y = Math.min(...[[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].map(([a, b]) => terrain.heightAt(x + a * s, z + b * s)));
    mesh.position.set(x, y - 0.05, z); mesh.rotation.y = rnd() * 6.28; mesh.scale.setScalar(s);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'landmark';
    group.add(mesh); marks.push([x, z]);
    occluders.push({ x, z, r: 1.5 * s, h: 1.7 * s });
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const cx = Math.floor(x) + a, cy = Math.floor(z) + b; if (d(cx, cy) > 0) solid.push([cx, cy]); }
  }

  const grove = (x, y, salt) => Math.sin(x * 0.33 + salt) * Math.cos(y * 0.29 - salt * 1.7) * 0.5 + 0.5;
  const at = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const scatter = (item, shapes, mat, index) => {
    const geos = [].concat(shapes);
    const r = mulberry32((seed ^ Math.imul((item.id ? 77 : index) + 5, 0x9e3779b1)) >>> 0), list = [];
    const pool = spots[item.on], count = Math.min(1500, Math.round(pool.length * item.per / 100));
    for (let tries = 0; tries < count * 4 && list.length < count && pool.length; tries++) {
      const [x, y, dx, dy] = pool[Math.floor(r() * pool.length)];
      const a = r(), b = r(), s = item.size[0] + (item.size[1] - item.size[0]) * r(), turn = r() * 6.28, lean = (r() - 0.5) * 0.16;
      if (item.clump && grove(x, y, item.id ? 9 : index + (seed % 50)) < item.clump) continue;
      // along a wall: within the third of the tile that touches it
      const px = x + (dx ? (dx > 0 ? 0.68 + a * 0.3 : 0.02 + a * 0.3) : a), pz = y + (dy ? (dy > 0 ? 0.68 + b * 0.3 : 0.02 + b * 0.3) : b);
      if (marks.some(m => Math.hypot(m[0] - px, m[1] - pz) < 2)) continue;
      const h = terrain.heightAt(px, pz);
      if (item.on === 'rock' && Math.abs(terrain.heightAt(px + 0.3, pz) - terrain.heightAt(px - 0.3, pz)) + Math.abs(terrain.heightAt(px, pz + 0.3) - terrain.heightAt(px, pz - 0.3)) > 1.1) continue;
      list.push(at.clone().compose(new THREE.Vector3(px, h - 0.04 * s, pz), q.setFromEuler(e.set(lean, turn, lean)), new THREE.Vector3(s, s, s)));
    }
    if (!list.length) return;
    // One mesh per section of the map and shape, so whatever is off screen is not drawn.
    const parts = new Map(), pos = new THREE.Vector3();
    for (const m of list) { pos.setFromMatrixPosition(m); const k = [Math.floor(pos.x / SECTION), Math.floor(pos.z / SECTION), pick(pos.x, pos.z, geos.length)].join(); if (!parts.has(k)) parts.set(k, []); parts.get(k).push(m); }
    for (const [k, some] of parts) {
      const mesh = new THREE.InstancedMesh(geos[k.split(',')[2]], mat, some.length);
      some.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.castShadow = item.on === 'rock';
      mesh.name = geos.length > 1 ? 'tree' : 'prop';
      group.add(mesh);
    }
  };
  (DRESS[biome.id] || []).forEach((item, i) => scatter(item, item.make(), item.stone ? rockMaterial() : material(item), i));
  // loose stones everywhere: gravel along the walls, bigger pieces up on the rock
  for (const [i, on, per, size] of [[31, 'edge', 55, [0.07, 0.24]], [32, 'edge', 30, [0.05, 0.16]], [33, 'rock', 14, [0.2, 0.75]]]) scatter({ on, per, size }, stone(i, 0.7, on === 'rock' ? 1 : 0), rockMaterial(), i);
  return { group, solid, occluders };
}
