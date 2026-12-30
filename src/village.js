// Optional layer. The village round the home base: a few low-poly buildings that become a small town as
// the base is upgraded. Bugs smash the ones they reach, and they stand again next round. Three kinds
// work: the barracks, the fire station and the clinic each send out free soldiers during a fight.
// The core reaches this only through `game.village?.…`, so a missing file costs the village and nothing else.
//
// A building owns no grid tile and is in no entity list: it never blocks routing, building, selection
// or sight, and no bug ever changes its mind because of one.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Grid } from './grid.js';

const TAU = Math.PI * 2;
export const VILLAGE = {
  start: 3, most: 16,                // buildings at research level 0, one more a level, and the end of it
  near: 3, far: 7.4,                 // tiles from the middle of the base
  reach: 0.8, beat: 0.3, hits: 4,    // a ground bug this close lands a hit every beat; this many bring it down
  rise: 1.1, fall: 1.25, burn: 6     // seconds: going up, coming down, on fire afterwards
};
/** Free soldiers. `first` seconds into the fight, then one every `every` while fewer than `alive` of its own stand. */
export const TRAINING = { first: 10, every: 45, alive: 2, troops: { barracks: 'marine', firehouse: 'scorcher', clinic: 'mender' } };
/** What stands at each step: the barracks from the start, the fire station at level 2, the clinic at 4. */
export const ORDER = ['house', 'barracks', 'tent', 'house', 'firehouse', 'tower', 'clinic', 'house', 'tent', 'barracks', 'house', 'firehouse', 'tower', 'clinic', 'house', 'house'];
/** Which of the two clusters each step joins, so the hamlet by the base fills up before the second one starts. */
const CLUSTER = [0, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0];
const SPARE = 10;                    // spots kept in hand for when some are built over

export const countFor = (level) => Math.min(VILLAGE.most, VILLAGE.start + Math.max(0, level));

/** The village's own numbers: never a stream the map or the game draws from. */
function dice(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x9e3779b9) >>> 0; let t = Math.imul(s ^ (s >>> 16), 0x21f0aaad); t = Math.imul(t ^ (t >>> 15), 0x735a2d97); return ((t ^ (t >>> 15)) >>> 0) / 4294967296; };
}

/**
 * Where the buildings go, best first: open floor near the base, against the canyon wall, off the bugs'
 * way in and off the ground where the squad forms up. Read from the bare map alone, so the same run
 * and round always give the same village, whatever stands on it.
 */
export function layOut(game) {
  const { layout, matchMap } = game, bare = new Grid(layout.cols, layout.rows), core = layout.core;
  bare.load(layout);
  const rnd = dice((game.mapSeed ^ Math.imul((matchMap ? 1 : game.level) + 41, 0x5bd1e995)) >>> 0);
  const mx = core.x + core.w / 2, mz = core.y + core.h / 2, field = bare.field(), lanes = [];
  for (const s of bare.spawns) {
    for (let at = bare.idx(s.x, s.y); at !== -1; at = field.next[at]) {
      const x = at % bare.COLS + 0.5, z = Math.floor(at / bare.COLS) + 0.5;
      if (Math.hypot(x - mx, z - mz) < VILLAGE.far + 4) lanes.push([x, z]);
    }
  }
  // the same question the game asks, put to the bare map: placed units must not move the village
  const squad = game.deployAnchor.call({ grid: bare, layout }) || { x: mx, y: mz };
  const flat = (x, z) => [[0, 0], [0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42]].every(([a, b]) => (game.heightAt?.(x + a, z + b) ?? 0) < 0.1);
  const tiles = [], R = Math.ceil(VILLAGE.far);
  for (let ty = core.y - R; ty <= core.y + core.h + R; ty++) for (let tx = core.x - R; tx <= core.x + core.w + R; tx++) {
    const x = tx + 0.5, z = ty + 0.5, d = Math.hypot(x - mx, z - mz), luck = rnd();
    if (d < VILLAGE.near || d > VILLAGE.far || !bare.buildable(tx, ty) || !flat(x, z)) continue;
    const lane = lanes.reduce((m, p) => Math.min(m, Math.hypot(p[0] - x, p[1] - z)), 9);
    const form = Math.hypot(squad.x + 0.5 - x, squad.y + 0.5 - z);
    let wall = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (bare.cost(tx + a, ty + b) === Infinity) wall++;
    if (lane < 1 || form < 1.5) continue;
    const hidden = z < mz && mz - z < 5 && Math.abs(x - mx) < 1.8;      // behind the base as the camera opens
    tiles.push({ tx, ty, x, z, spare: lane < 1.4 || form < 2.4, score: Math.min(wall, 3) * 0.45 + Math.min(lane, 3) * 0.5 - Math.abs(d - 4.6) * 0.3 + luck * 0.5 - (hidden ? 1.2 : 0) });
  }
  const spots = [], heart = [null, null];
  const pick = (group, gap, all) => {
    let best = null, top = -Infinity;
    for (const t of tiles) {
      if (t.used || (!all && t.spare) || spots.some(s => Math.hypot(s.x - t.x, s.z - t.z) < gap)) continue;
      const own = heart[group], other = heart[1 - group];
      let k = t.score - (own ? Math.hypot(t.x - own.x, t.z - own.z) * 0.9 : 0);
      if (!own && other) k += Math.min(7, Math.hypot(t.x - other.x, t.z - other.z)) * 0.4;
      if (spots.some(s => Math.hypot(s.x - t.x, s.z - t.z) < 1.3)) k -= 0.5;   // corner to corner before wall to wall
      if (k > top) { top = k; best = t; }
    }
    return best;
  };
  for (let i = 0; i < VILLAGE.most + SPARE; i++) {
    const group = CLUSTER[i % CLUSTER.length];
    // rather a crowded second cluster than a house on the squad's ground
    const t = pick(group, 0.85, false) || pick(group, 0.85, true);
    if (!t) break;
    t.used = true;
    heart[group] ||= t;
    // fronts mostly look at the default camera, so doors, windows and signs are seen
    spots.push({ tx: t.tx, ty: t.ty, x: t.x + (rnd() - 0.5) * 0.12, z: t.z + (rnd() - 0.5) * 0.12, yaw: (rnd() - 0.5) * 0.6, turn: rnd(), scale: 0.95 + rnd() * 0.12, tone: rnd() });
  }
  return spots;
}

/* ------------------------------ shapes ------------------------------ */

const CHAR = 0x191a1d, IRON = 0x39424b, STEEL = 0x8e99a3, PALE = 0xe4e2da, RED = 0xb92a2e, GOLD = 0xe8b23c, AMBER = 0xffa630, CYAN = 0x38c8f8, GREEN = 0x37e08a;
const lo = new THREE.Color(), hi = new THREE.Color(), pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), mid = new THREE.Vector3();

/** Flat triangles turned to face away from `heart`; each facet has its own tone. `glow` 1 is unlit. */
function facets(tris, heart, low, high, { dark = 0.7, vary = 0.07, glow = 0 } = {}) {
  const pos = [], col = [], lit = [];
  let y0 = Infinity, y1 = -Infinity;
  for (const t of tris) for (const p of t) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  tris.forEach((t, i) => {
    pa.set(...t[0]); pb.set(...t[1]); pc.set(...t[2]);
    const n = pb.clone().sub(pa).cross(pc.clone().sub(pa));
    if (n.lengthSq() < 1e-12) return;
    n.normalize();
    const away = n.dot(mid.copy(pa).add(pb).add(pc).multiplyScalar(1 / 3).sub(heart)) < 0, up = away ? -n.y : n.y;
    const face = 1 - vary + vary * 2 * ((Math.floor(i / 2) * 0.618) % 1) + up * (glow ? 0.12 : 0.1);
    for (const p of away ? [t[0], t[2], t[1]] : t) {
      const h = (p[1] - y0) / Math.max(1e-4, y1 - y0);
      lo.set(low).lerp(hi.set(high), h).multiplyScalar((dark + (1 - dark) * h) * face);
      pos.push(...p); col.push(lo.r, lo.g, lo.b); lit.push(glow);
    }
  });
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(col, 3)).setAttribute('glow', new THREE.Float32BufferAttribute(lit, 1));
  g.computeVertexNormals();
  return g;
}
/** A solid through two or more outlines with the same number of corners. `open` leaves out the end nobody sees. */
function loft(rings, low, high = low, { open = false, ...opts } = {}) {
  const tris = [], all = rings.flat(), heart = new THREE.Vector3();
  for (const p of all) heart.add(mid.set(...p));
  heart.divideScalar(all.length);
  for (let k = 0; k < rings.length - 1; k++) rings[k].forEach((p, i) => {
    const q = rings[k + 1], j = (i + 1) % q.length;
    tris.push([p, rings[k][j], q[j]], [p, q[j], q[i]]);
  });
  for (const r of open ? [rings.at(-1)] : [rings[0], rings.at(-1)]) for (let i = 1; i < r.length - 1; i++) tris.push([r[0], r[i], r[i + 1]]);
  return facets(tris, heart, low, high, opts);
}
/** A box standing on `y0`, its top drawn in by `taper`. */
const box = (x, z, w, d, y0, y1, low, high, { taper = 1, ...opts } = {}) => {
  const ring = (y, k) => [[x - w / 2 * k, y, z - d / 2 * k], [x + w / 2 * k, y, z - d / 2 * k], [x + w / 2 * k, y, z + d / 2 * k], [x - w / 2 * k, y, z + d / 2 * k]];
  return loft([ring(y0, 1), ring(y1, taper)], low, high, { open: true, ...opts });
};
const round = (n, r, y, x = 0, z = 0) => Array.from({ length: n }, (_, i) => [x + Math.cos((i + 0.5) / n * TAU) * r, y, z + Math.sin((i + 0.5) / n * TAU) * r]);
/** A flat lit pane: `at` is its middle, `u` and `v` half its width and height as vectors. */
const pane = (at, u, v, low, high = low) => {
  const p = (a, b) => at.map((c, i) => c + u[i] * a + v[i] * b);
  return facets([[p(-1, -1), p(1, -1), p(1, 1)], [p(-1, -1), p(1, 1), p(-1, 1)]], new THREE.Vector3(at[0] * 0.5, -0.2, at[2] * 0.5), low, high, { dark: 1, vary: 0, glow: 1 });
};
const window_ = (x, y, z, w = 0.055, h = 0.045, color = AMBER) => pane([x, y, z], [w, 0, 0], [0, h, 0], color, color === AMBER ? 0xffd070 : color);
const sideWindow = (x, y, z, w = 0.055, h = 0.045) => pane([x, y, z], [0, 0, w], [0, h, 0], AMBER, 0xffc860);
const weld = (...parts) => mergeGeometries(parts.flat());
const pad = (w, d) => box(0, 0, w, d, 0, 0.035, CHAR, 0x4a525a, { taper: 0.95 });
/** One thick slope of a roof, from the eaves up to the ridge, `s` the side it falls to. */
const slope = (s, half, eaves, ridge, run, low, high, thick = 0.045) => loft([-half, half].map(x => [[x, eaves, s * run], [x, ridge, 0], [x, ridge - thick, 0], [x, eaves - thick, s * run]]), low, high, { dark: 0.86, vary: 0.05 });

/* Every kind is two shapes: what stands (`body`) and what falls off it (`top`). `lid` is the height the
 * top rests at, `tip` how far it rolls over when it comes down. Roughly 0.8 wide, under 0.9 tall. */
const KINDS = {
  house: { lid: 0.3, tip: 0.5,
    body: () => weld(pad(0.74, 0.66),
      loft([-0.29, 0.29].map(x => [[x, 0.03, -0.24], [x, 0.3, -0.24], [x, 0.51, 0], [x, 0.3, 0.24], [x, 0.03, 0.24]]), 0x9c9484, PALE, { dark: 0.82 }),
      box(0, 0.25, 0.17, 0.05, 0.03, 0.23, IRON, IRON), window_(0, 0.12, 0.279, 0.05, 0.08, 0xff9a30),
      window_(-0.19, 0.18, 0.246), window_(0.19, 0.18, 0.246), sideWindow(0.296, 0.2, 0, 0.07), sideWindow(-0.296, 0.2, 0, 0.07)),
    top: () => weld(slope(1, 0.36, 0.25, 0.56, 0.34, 0x9c2f2c, 0xd8544a), slope(-1, 0.36, 0.25, 0.56, 0.34, 0x9c2f2c, 0xd8544a),
      box(0, 0, 0.74, 0.06, 0.535, 0.58, GOLD, 0xffd873, { dark: 0.9 }),
      box(0.2, -0.13, 0.11, 0.11, 0.4, 0.68, IRON, STEEL), pane([0.2, 0.684, -0.13], [0.035, 0, 0], [0, 0, 0.035], AMBER),
      pane([-0.16, 0.445, 0.165], [0.085, 0, 0], [0, 0.057, -0.063], 0x1f6fb0, 0x58c4f0)) },
  barracks: { lid: 0.3, tip: 0.45,
    body: () => weld(pad(0.88, 0.68),
      loft([-0.39, 0.39].map(x => [[x, 0.03, -0.26], [x, 0.2, -0.27], [x, 0.35, -0.13], [x, 0.35, 0.13], [x, 0.2, 0.27], [x, 0.03, 0.26]]), IRON, STEEL),
      box(0, 0.28, 0.22, 0.12, 0.03, 0.25, IRON, 0x6c7781), window_(0, 0.13, 0.342, 0.06, 0.08, CYAN),
      window_(-0.27, 0.14, 0.272, 0.05, 0.035), window_(0.27, 0.14, 0.272, 0.05, 0.035),
      box(0.36, 0.32, 0.13, 0.1, 0.03, 0.12, 0x5c6b3c, 0x8f9f5a)),
    top: () => {
      const hoop = (x, w, r, low, high) => loft([x - w, x + w].map(at => [[at, 0.17, 0.285 * r], [at, 0.38 * r, 0.14], [at, 0.38 * r, -0.14], [at, 0.17, -0.285 * r]]), low, high, { dark: 0.85 });
      // the board leans back to face the camera above; two chevrons, points up
      const lean = (u, v, out = 0) => [u, 0.4 + v * 0.62 + out * 0.78, 0.17 - v * 0.78 + out * 0.62];
      const bar = (s, v) => loft([0.012, 0.045].map(o => [lean(0, v, o), lean(0, v + 0.075, o), lean(s * 0.17, v - 0.045, o), lean(s * 0.17, v - 0.12, o)]), 0xff9500, 0xffc22a, { dark: 0.95, vary: 0.05, glow: 1 });
      return weld(hoop(0, 0.4, 1, 0x3f5262, 0x7d95a6), hoop(-0.385, 0.03, 1.07, RED, 0xe0484c), hoop(0.385, 0.03, 1.07, RED, 0xe0484c),
        loft([-0.03, 0.012].map(o => [lean(-0.23, -0.08, o), lean(0.23, -0.08, o), lean(0.23, 0.36, o), lean(-0.23, 0.36, o)]), 0x141c26, 0x2b3a4a),
        bar(1, 0.1), bar(-1, 0.1), bar(1, 0.24), bar(-1, 0.24));
    } },
  firehouse: { lid: 0.36, tip: 0.5,
    body: () => weld(pad(0.86, 0.7),
      box(0, 0, 0.7, 0.5, 0.03, 0.34, 0x8e1b20, 0xd8373a), box(0, 0, 0.725, 0.525, 0.25, 0.295, PALE, 0xffffff),
      box(-0.11, 0.25, 0.32, 0.04, 0.03, 0.23, 0x737d86, 0xd9dee2), box(-0.11, 0.272, 0.3, 0.015, 0.09, 0.105, IRON, IRON), box(-0.11, 0.272, 0.3, 0.015, 0.16, 0.175, IRON, IRON),
      window_(0.2, 0.14, 0.262, 0.05, 0.075, 0xff7a20), box(0.27, -0.17, 0.2, 0.2, 0.3, 0.74, 0x8e1b20, 0xd8373a), box(0.27, -0.17, 0.25, 0.25, 0.74, 0.82, GOLD, 0xffd873, { taper: 0.35 }),
      window_(0.27, 0.62, -0.066, 0.05, 0.05), sideWindow(0.373, 0.62, -0.17, 0.05, 0.05)),
    top: () => {
      const lick = (x, z, r, y0, h, sway, low, high) => loft([round(5, r * 0.45, y0, x, z), round(5, r, y0 + h * 0.3, x, z), round(5, r * 0.62, y0 + h * 0.62, x + sway * 0.5, z), round(5, 0.006, y0 + h, x + sway, z)], low, high, { dark: 1, vary: 0.13, glow: 1 });
      return weld(box(0, 0, 0.76, 0.56, 0.34, 0.39, 0x23292f, 0x4d5660), box(-0.1, 0.03, 0.34, 0.32, 0.39, 0.43, GOLD, 0xffd873, { taper: 0.8 }),
        lick(-0.1, 0, 0.15, 0.42, 0.44, 0.03, 0xff2c00, 0xff8a08), lick(-0.21, 0.04, 0.075, 0.42, 0.25, -0.05, 0xff2c00, 0xff7a00), lick(0.02, 0.05, 0.07, 0.42, 0.21, 0.05, 0xff2c00, 0xff7a00),
        lick(-0.1, 0.1, 0.085, 0.42, 0.26, 0.01, 0xffc21a, 0xffec80));
    } },
  clinic: { lid: 0.3, tip: 0.45,
    body: () => weld(pad(0.84, 0.72),
      loft([-0.34, 0.34].map(x => [[x, 0.03, -0.26], [x, 0.5, -0.26], [x, 0.24, 0.26], [x, 0.03, 0.26]]), 0xaab4b8, 0xffffff, { dark: 0.86 }),
      box(0, 0.262, 0.7, 0.02, 0.045, 0.085, 0x1f9e62, GREEN), box(0, 0.27, 0.2, 0.05, 0.03, 0.22, IRON, 0x5a656e), window_(0, 0.125, 0.3, 0.065, 0.075, GREEN),
      window_(-0.22, 0.16, 0.267), window_(0.22, 0.16, 0.267), sideWindow(0.346, 0.2, 0.06, 0.09), sideWindow(-0.346, 0.2, 0.06, 0.09)),
    top: () => {
      // the whole roof is one slope toward the camera, with the cross lying on it
      const on = (u, v, out) => [u, 0.4 + v * 0.45 + out * 0.89, -v * 0.89 + out * 0.45];
      const slab = (u, v, o0, o1, ...rest) => loft([o0, o1].map(o => [on(-u, -v, o), on(u, -v, o), on(u, v, o), on(-u, v, o)]), ...rest);
      return weld(slab(0.39, 0.33, -0.02, 0.03, 0xaeb9bd, 0xffffff, { dark: 0.88 }), slab(0.25, 0.25, 0.03, 0.04, 0x17382b, 0x1d4a38),
        slab(0.07, 0.215, 0.04, 0.085, 0x0fbf62, 0x35f08f, { dark: 0.95, vary: 0.05, glow: 1 }), slab(0.215, 0.07, 0.04, 0.0855, 0x0fbf62, 0x35f08f, { dark: 0.95, vary: 0.05, glow: 1 }));
    } },
  tent: { lid: 0.05, tip: 0.35,
    body: () => weld(box(0, 0, 0.76, 0.72, 0, 0.02, 0x4a3f2e, 0x6a5a40), box(0, 0, 0.36, 0.5, 0.02, 0.06, 0x23201c, 0x3a332a),
      box(0.27, 0.27, 0.17, 0.15, 0.02, 0.16, 0x7a5a2c, 0xb98d48), box(0.27, 0.27, 0.18, 0.05, 0.02, 0.166, GOLD, 0xffd873), box(0.31, 0.11, 0.12, 0.12, 0.02, 0.11, IRON, STEEL),
      loft([round(4, 0.045, 0.06, -0.02, 0.2), round(4, 0.05, 0.14, -0.02, 0.2), round(4, 0.01, 0.17, -0.02, 0.2)], AMBER, 0xfff0b8, { dark: 1, vary: 0.08, glow: 1 })),
    top: () => {
      const side = (s) => loft([[-0.31, 0], [0.31, 0.03]].map(([z, y]) => [[s * 0.33, 0.03, z], [s * 0.2, 0.24 + y * 0.5, z], [0, 0.46 + y, z], [0, 0.43 + y, z], [s * 0.18, 0.22, z], [s * 0.3, 0.03, z]]), 0x8a7a4e, 0xdcc88e, { dark: 0.85, vary: 0.06 });
      return weld(side(1), side(-1), loft([-0.29, -0.28].map(z => [[-0.3, 0.03, z], [0.3, 0.03, z], [0, 0.44, z]]), 0x6a5c3a, 0xa8955f), box(0, 0.31, 0.03, 0.03, 0.03, 0.62, IRON, STEEL),
        loft([0.3, 0.315].map(z => [[0.012, 0.62, z], [0.19, 0.56, z], [0.012, 0.49, z]]), RED, 0xf0565a, { dark: 0.95 }));
    } },
  tower: { lid: 0.5, tip: 1.35, rest: 0.24,
    body: () => weld(pad(0.6, 0.6),
      ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => loft([[0.23, 0.03], [0.15, 0.46]].map(([r, y]) => [[a * r - 0.022, y, b * r - 0.022], [a * r + 0.022, y, b * r - 0.022], [a * r + 0.022, y, b * r + 0.022], [a * r - 0.022, y, b * r + 0.022]]), IRON, STEEL)),
      box(0, 0.19, 0.4, 0.025, 0.22, 0.25, RED, RED), box(0, -0.19, 0.4, 0.025, 0.22, 0.25, RED, RED), box(0, 0, 0.13, 0.13, 0.03, 0.46, 0x4d5862, 0x6c7781),
      box(0.2, 0.22, 0.17, 0.13, 0.03, 0.15, 0x7a5a2c, 0xb98d48), window_(0.2, 0.095, 0.292, 0.05, 0.025, CYAN)),
    top: () => weld(loft([round(8, 0.22, 0.42), round(8, 0.29, 0.5), round(8, 0.29, 0.7)], 0x5f6b76, 0xd3dbe0), loft([round(8, 0.3, 0.54), round(8, 0.3, 0.6)], GOLD, 0xffd873, { dark: 0.9 }),
      loft([round(8, 0.23, 0.7), round(8, 0.03, 0.85)], 0x9c2f2c, 0xe0584e, { open: true, dark: 0.88 }), pane([0, 0.6, 0.285], [0.03, 0, 0], [0, 0.075, 0], 0x1f8fe0, 0x6fdcff)) }
};

/** What is left: broken wall stumps, a beam, a heap, and a few embers. */
function rubbleShape() {
  const r = dice(29), parts = [loft([round(7, 0.34, 0), round(7, 0.27, 0.05), round(7, 0.1, 0.1)], 0x23211f, 0x544d45, { open: true, vary: 0.16 })];
  for (let i = 0; i < 6; i++) {
    const at = i / 6 * TAU + r(), d = 0.16 + r() * 0.17, w = 0.1 + r() * 0.13, lump = box(0, 0, w, 0.05 + r() * 0.08, 0, 0.09 + r() * 0.14, 0x3b3835, i % 2 ? 0x8b8579 : 0x5d666e, { vary: 0.12, taper: 0.8 });
    parts.push(lump.rotateZ((r() - 0.5) * 1.1).rotateY(r() * TAU).translate(Math.cos(at) * d, 0, Math.sin(at) * d));
  }
  parts.push(box(0, 0, 0.62, 0.045, 0, 0.04, IRON, STEEL).rotateZ(0.32).rotateY(0.7).translate(0.02, 0.12, 0.05));
  for (let i = 0; i < 5; i++) { const at = i * 2.5, d = 0.1 + i * 0.04; parts.push(loft([round(3, 0.03, 0.06, Math.cos(at) * d, Math.sin(at) * d), round(3, 0.008, 0.115, Math.cos(at) * d, Math.sin(at) * d)], 0xff4a10, 0xffa030, { open: true, dark: 1, vary: 0.1, glow: 1 })); }
  return weld(parts);
}
const scrapShape = () => box(0, 0, 0.2, 0.12, -0.016, 0.016, 0xb8b8b8, 0xffffff, { open: false, vary: 0.14, taper: 0.86 });

/* Clean plate, with the lit parts of the same shape left out of the light: one draw call for both. */
const skin = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0.12, roughness: 0.62, side: THREE.DoubleSide });
skin.onBeforeCompile = (s) => {
  s.vertexShader = 'attribute float glow; varying float vGlow;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGlow = glow;');
  s.fragmentShader = 'varying float vGlow;\n' + s.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight = mix( outgoingLight, vColor * 0.95, step( 0.5, vGlow ) );\n#include <opaque_fragment>');
};
skin.customProgramCacheKey = () => 'village';

/** Soft shadow under each building in Eco, which has no shadow maps; the same disc is the scorch under a ruin. */
const shade = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: { eco: { value: 1 } },
  vertexShader: 'attribute vec2 dark; uniform float eco; varying vec2 at; varying float k; void main() { at = position.xz; k = mix( dark.y, dark.x, eco ); gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }',
  fragmentShader: 'varying vec2 at; varying float k; void main() { gl_FragColor = vec4( 0.015, 0.018, 0.03, k * smoothstep( 1.0, 0.25, length( at ) ) ); }'
});

const SCRAPS = 5;
const ROOF = { house: 0xc4443c, barracks: 0x6d8494, firehouse: 0xc02f33, clinic: 0xd8dedd, tent: 0xbfae78, tower: 0xa8b2ba };
let kit = null;
/** One set of shapes for every village there will ever be: never dispose them. */
const shapes = () => kit ||= { rubble: rubbleShape(), scrap: scrapShape(), ...Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { body: v.body(), top: v.top() }])) };

/* ------------------------------ village ----------------------------- */

const m4 = new THREE.Matrix4(), tilt = new THREE.Matrix4(), step4 = new THREE.Matrix4(), axis = new THREE.Vector3(), q4 = new THREE.Quaternion(), e4 = new THREE.Euler(), v4 = new THREE.Vector3(), s4 = new THREE.Vector3(), paint = new THREE.Color();
const clamp = (k) => Math.min(1, Math.max(0, k));
const over = (k) => k >= 1 ? 1 : k <= 0 ? 0 : 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
const smooth = (k) => { k = clamp(k); return k * k * (3 - 2 * k); };

export class Village {
  constructor(game) {
    this.game = game;
    this.core = null;
    this.level = 0;
    this.time = 0;
    this.ticked = false;       // false until the first tick after a village is laid out
    this.spots = [];
    this.buildings = [];
    const parts = shapes(), sphere = this.sphere = new THREE.Sphere(new THREE.Vector3(), 12);
    this.rig = new THREE.Group();
    this.rig.name = 'village';
    const add = (name, shape, count, material = skin) => {
      const mesh = new THREE.InstancedMesh(shape, material, count);
      mesh.name = name; mesh.count = 0; mesh.visible = false; mesh.boundingSphere = sphere;
      mesh.castShadow = mesh.receiveShadow = material === skin;
      if (material === skin) mesh.setColorAt(0, paint.set(0xffffff));   // made now, so the first scorch needs no new shader
      this.rig.add(mesh);
      return mesh;
    };
    this.meshes = {};
    for (const kind of Object.keys(KINDS)) {
      const n = ORDER.filter(k => k === kind).length;
      this.meshes[kind] = { body: add(kind, parts[kind].body, n), top: add(kind + 'Top', parts[kind].top, n) };
    }
    this.rubble = add('rubble', parts.rubble, VILLAGE.most);
    this.scrap = add('scrap', parts.scrap, VILLAGE.most * SCRAPS);
    const disc = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(VILLAGE.most * 2), 2);
    disc.setAttribute('dark', this.dark);
    this.shadow = add('villageShadow', disc, VILLAGE.most, shade);
    this.shadow.renderOrder = -1;
    this.shadow.onBeforeRender = () => { shade.uniforms.eco.value = game.stage.quality === 'high' ? 0 : 1; };
    game.world.add(this.rig);
    game.on('baseUpgraded', () => this.grow());
    game.on('change', () => this.sync());
    this.sync();
  }

  get still() { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
  get standing() { return this.buildings.filter(b => b.state === 'up'); }

  /** Follow the game without a show: a new round, a loaded save, a new run, or a squad placed before the first tick. */
  sync() {
    const { game } = this, core = game.core;
    if (!core || core.dead) return;                    // a fallen base leaves its village as it was
    if (core !== this.core) { this.core = core; this.spots = layOut(game); this.settle(); }
    else if (game.baseLevel !== this.level || (!this.ticked && this.standing.some(b => this.taken(b)))) this.settle();
  }

  /** The whole village for this level, finished and undamaged, on whatever ground is free. */
  settle() {
    this.level = this.game.baseLevel;
    this.ticked = false;
    this.buildings = [];
    this.sphere.center.set(this.core.x, 0, this.core.z);
    while (this.buildings.length < countFor(this.level) && this.raise(VILLAGE.rise));
    this.draw();
  }

  taken(at) { return !!this.game.grid.occupant(at.tx, at.ty); }

  /** Put up the next building in the order on the best free spot. False when there is no room left. */
  raise(age = 0) {
    const spot = this.spots.find(s => !this.buildings.some(b => b.spot === s) && !this.taken(s));
    if (!spot) return false;
    const kind = ORDER[this.buildings.length % ORDER.length];
    // working buildings keep their sign toward the default camera; some houses stand end-on
    const yaw = kind === 'house' && spot.turn < 0.35 ? spot.yaw + Math.PI / 2 : TRAINING.troops[kind] ? spot.yaw * 0.45 : spot.yaw;
    this.buildings.push({ kind, spot, tx: spot.tx, ty: spot.ty, x: spot.x, z: spot.z, yaw, scale: spot.scale, tone: 0.92 + spot.tone * 0.14,
      state: 'up', hits: 0, beat: 0, dir: 0, jolt: 0, t: age, smoke: 0, scraps: [], troop: TRAINING.troops[kind] || null, troops: [], wait: TRAINING.first });
    return true;
  }

  /** A research level lands: one more building. A match has no rounds, so there it also repairs one ruin. */
  grow() {
    const { game } = this;
    if (!game.core || game.core.dead) return;
    if (game.core !== this.core) { this.sync(); return; }
    this.level = game.baseLevel;
    const age = this.still ? VILLAGE.rise : 0;
    if (game.match) {
      const ruin = this.buildings.find(b => b.state === 'ruin' && !this.taken(b));
      if (ruin) Object.assign(ruin, { state: 'up', hits: 0, t: age, jolt: 0, scraps: [], wait: TRAINING.first });
    }
    while (this.buildings.length < countFor(this.level) && this.raise(age));
    this.draw();
  }

  /* ---- coming down ---- */

  /** The army needs the tile: folded up and gone, with a little dust. */
  clear(b) {
    b.state = 'gone';
    b.scraps = [];
    this.dust(b, 6, 0.5);
  }

  hit(b, bug) {
    const { fx } = this.game;
    b.hits++;
    b.dir = Math.atan2(b.z - bug.z, b.x - bug.x);
    if (b.hits >= VILLAGE.hits) { this.collapse(b); return; }
    b.jolt = 1;
    fx.sparks({ x: b.x - Math.cos(b.dir) * 0.3, y: 0.3, z: b.z - Math.sin(b.dir) * 0.3 }, b.dir + Math.PI, 5, [1, 0.8, 0.45], 3.5, 2);
    this.dust(b, 2, 0.4);
  }

  collapse(b) {
    const { game } = this, { fx } = game, at = { x: b.x, y: 0.3, z: b.z }, rnd = dice(b.tx * 7919 + b.ty * 104729 + b.hits);
    b.state = 'ruin';
    b.t = this.still ? VILLAGE.fall : 0;
    b.smoke = 0;
    b.scraps = Array.from({ length: SCRAPS }, () => {
      const a = b.dir + (rnd() - 0.5) * 4, v = 0.9 + rnd() * 1.5;
      return { x: b.x + (rnd() - 0.5) * 0.3, y: 0.3 + rnd() * 0.25, z: b.z + (rnd() - 0.5) * 0.3, vx: Math.cos(a) * v, vy: 2.2 + rnd() * 2, vz: Math.sin(a) * v, rx: rnd() * 6, ry: rnd() * 6, spin: (rnd() - 0.5) * 16, size: 0.7 + rnd() * 0.8 };
    });
    if (this.still) for (let i = 0; i < 40; i++) this.tumble(b, 0.05);
    fx.chunks(at, 6, ROOF[b.kind]);
    fx.chunks(at, 5, 0x4a4540);
    fx.sparks(at, b.dir, 14, [1, 0.7, 0.3], 5, 6.28);
    fx.ring(at, 1.5, 0xffa050);
    this.dust(b, 14, 1);
    game.sfx.cannonHit(at);
    if (!this.still) game.stage.kick(0.7);
  }

  /** A ground-hugging cloud: rolls out from the walls and hangs for a moment. */
  dust(b, n, power) {
    const c = [0.4, 0.36, 0.31];
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + Math.random(), v = (0.8 + Math.random() * 1.3) * power, k = 0.75 + Math.random() * 0.4;
      this.game.fx.spawn(b.x + Math.cos(a) * 0.25, 0.1 + Math.random() * 0.3, b.z + Math.sin(a) * 0.25, Math.cos(a) * v, 0.35 + Math.random() * 0.8 * power, Math.sin(a) * v,
        0.7 + Math.random() * 0.7, 0.28 + Math.random() * 0.22, c.map(v => v * k), { dark: true, drag: 2.2, grow: 0.65, peak: 0.62 * (0.6 + power * 0.4), turb: 1.5 });
    }
  }

  tumble(b, dt) {
    for (const s of b.scraps) {
      if (s.rest) continue;
      s.vy -= 15 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.rx += s.spin * dt; s.ry += s.spin * 0.6 * dt;
      if (s.y > 0.03) continue;
      s.y = 0.03; s.vy *= -0.3; s.vx *= 0.5; s.vz *= 0.5; s.spin *= 0.4;
      if (Math.abs(s.vy) < 0.35) { s.rest = true; s.rx = Math.round(s.rx / Math.PI) * Math.PI + 0.12; }
    }
  }

  /* ---- soldiers ---- */

  /** Its own soldiers still in the fight, counting one a Maw is holding. */
  mustered(b) {
    const { gunners, zerglings } = this.game;
    return b.troops = b.troops.filter(u => !u.dead && (gunners.includes(u) || zerglings.some(z => z.meal === u)));
  }

  train(b, dt) {
    const { game } = this;
    if (!game.isUnlocked(b.troop) || this.mustered(b).length >= TRAINING.alive) return;
    b.wait -= dt;
    if (b.wait > 1e-9 || game.atUnitLimit(b.troop)) return;
    const door = this.doorstep(b);
    if (!door) return;                               // no room outside: the soldier waits indoors
    b.wait = TRAINING.every;
    // The same free soldier the base sends: costs nothing, pays nothing back, and Redeploy leaves it out.
    const unit = game.fieldGunner(b.troop, door[0], door[1], 0);
    unit.free = true;
    game.minefield?.recall(unit);                    // a Medic bought by the player lays mines; a free one does not
    b.troops.push(unit);
    b.jolt = 0.5;
    const x = b.x + Math.sin(b.yaw) * 0.36, z = b.z + Math.cos(b.yaw) * 0.36;
    for (let i = 0; i < 6; i++) game.fx.spawn(x, 0.15 + Math.random() * 0.2, z, (Math.random() - 0.5) * 1.4 + Math.sin(b.yaw), 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 1.4 + Math.cos(b.yaw),
      0.5 + Math.random() * 0.4, 0.2 + Math.random() * 0.12, [0.62, 0.62, 0.6], { dark: true, drag: 2, grow: 0.5, peak: 0.45 });
    game.emit('change');
  }

  /** The nearest free tile, the one in front of the door first, never one a building stands on. */
  doorstep(b) {
    let best = null, near = Infinity;
    for (let ty = b.ty - 5; ty <= b.ty + 5; ty++) for (let tx = b.tx - 5; tx <= b.tx + 5; tx++) {
      const d = Math.hypot(tx + 0.5 - b.x - Math.sin(b.yaw) * 0.4, ty + 0.5 - b.z - Math.cos(b.yaw) * 0.4);
      if (d >= near || this.buildings.some(o => o.state === 'up' && o.tx === tx && o.ty === ty) || !this.game.canBuildAt(tx, ty)) continue;
      near = d; best = [tx, ty];
    }
    return best;
  }

  /* ---- every tick ---- */

  update(dt) {
    this.sync();
    if (!this.core) return;
    const { game } = this, fight = game.state === 'wave' || game.state === 'raid';
    this.ticked = true;
    this.time += dt;
    let moving = false;
    for (const b of this.buildings) {
      if (b.state === 'gone') continue;
      if (this.taken(b) || game.crates.some(c => !c.dead && c.tx === b.tx && c.ty === b.ty && c.obj.position.y < 1)) { this.clear(b); moving = true; continue; }
      const from = b.t;
      b.t += dt;
      if (b.state === 'ruin') {
        moving ||= from < VILLAGE.fall || b.scraps.some(s => !s.rest);
        this.tumble(b, dt);
        this.smoulder(b, dt);
        continue;
      }
      if (from < VILLAGE.rise) { moving = true; if (from < 0.62 && b.t >= 0.62) this.dust(b, 7, 0.6); }
      if (b.jolt > 0) { b.jolt = Math.max(0, b.jolt - dt * 3.5); moving = true; }
      if (b.hits) this.smoulder(b, dt);
      if (this.raided(b, dt)) { moving = true; if (b.state !== 'up') continue; }
      if (fight && b.troop && b.t >= VILLAGE.rise) this.train(b, dt);
    }
    if (moving || this.sunX !== game.stage.sunOffset.x || this.sunZ !== game.stage.sunOffset.z) this.draw();
  }

  /** Is a bug close enough to swing at it? The bug never knows. */
  raided(b, dt) {
    const { game } = this;
    b.beat -= dt;
    if (b.beat > 0 || !game.zerglings.length || game.plasma?.covers(b)) return false;
    const bug = game.zerglings.find(z => !z.dead && !z.flying && Math.hypot(z.x - b.x, z.z - b.z) <= VILLAGE.reach + Math.max(0, (z.scale || 1) - 1) * 0.3);
    if (!bug) return false;
    b.beat = VILLAGE.beat;
    this.hit(b, bug);
    return true;
  }

  /** Smoke from a damaged roof; fire, then smoke, from a ruin. */
  smoulder(b, dt) {
    const ruin = b.state === 'ruin', { fx } = this.game;
    if (ruin && b.t > VILLAGE.burn + 5) return;
    b.smoke -= dt;
    if (b.smoke > 0) return;
    b.smoke = ruin ? 0.09 : 0.2;
    const fire = ruin && b.t < VILLAGE.burn, y = ruin ? 0.15 : 0.5, a = Math.random() * TAU, r = Math.random() * 0.2;
    if (fire) fx.burning(b.x + Math.cos(a) * r, y, b.z + Math.sin(a) * r, 1.25 * Math.min(1, (VILLAGE.burn - b.t) / 2 + 0.35), 3);
    if (ruin && Math.random() < 0.5) return;
    const shade = 0.07 + Math.random() * 0.07;
    fx.spawn(b.x + Math.cos(a) * r, y + 0.1, b.z + Math.sin(a) * r, 0.15, 0.8 + Math.random() * 0.5, 0.05, 1.1 + Math.random() * 0.7, 0.22 + Math.random() * 0.12, [shade * 1.1, shade, shade], { dark: true, drag: 0.5, gravity: 0.3, grow: 0.3, peak: 0.5, turb: 1.5 });
  }

  /* ---- drawing ---- */

  draw() {
    const counts = {};
    const put = (mesh, matrix, tone) => {
      const i = counts[mesh.name] = (counts[mesh.name] ?? -1) + 1;
      mesh.setMatrixAt(i, matrix);
      if (tone) mesh.setColorAt(i, tone);
    };
    const sun = this.game.stage.sunOffset, flat = Math.hypot(sun.x, sun.z) || 1, ux = -sun.x / flat, uz = -sun.z / flat, run = Math.min(1.6, flat / sun.y);
    this.sunX = sun.x; this.sunZ = sun.z;
    const shadow = (b, r, long, eco, high) => {
      const reach = r + long * run * 0.5, off = long * run * 0.45;
      m4.set(ux * reach, 0, -uz * r, b.x + ux * off, 0, 1, 0, 0.022, uz * reach, 0, ux * r, b.z + uz * off, 0, 0, 0, 1);
      put(this.shadow, m4);
      this.dark.setXY(counts.villageShadow, eco, high);
    };
    for (const b of this.buildings) {
      if (b.state === 'gone') continue;
      const { body, top } = this.meshes[b.kind], { lid, tip, rest = 0.1 } = KINDS[b.kind], s = b.scale;
      // leaning is always away from whatever hit it, whichever way the building faces
      const lean = (angle) => tilt.makeRotationAxis(axis.set(Math.sin(b.dir), 0, -Math.cos(b.dir)), -angle);
      const place = (x, y, z, angle, sx, sy) => m4.makeTranslation(x, y, z).multiply(lean(angle)).multiply(step4.compose(v4.set(0, 0, 0), q4.setFromEuler(e4.set(0, b.yaw, 0)), s4.set(sx, sy, sx)));
      if (b.state === 'up') {
        const k = clamp(b.t / VILLAGE.rise), wall = Math.max(1e-3, over(clamp(k / 0.55))), roof = clamp((k - 0.4) / 0.35);
        const worn = b.hits / VILLAGE.hits, angle = worn * 0.17 + Math.sin(this.time * 46) * b.jolt * 0.06, tone = b.tone * (1 - worn * 0.6);
        paint.setRGB(tone, tone, tone);
        put(body, place(b.x, 0, b.z, angle, s * (0.6 + 0.4 * wall), s * wall), paint);
        if (roof > 0) put(top, place(b.x, (1 - roof * roof) * 1.3, b.z, angle * 1.5, s, s), paint);
        shadow(b, 0.62 * wall, 0.6 * wall, 0.58, 0);
        continue;
      }
      const k = clamp(b.t / VILLAGE.fall), down = smooth(k / 0.6), cx = Math.cos(b.dir), cz = Math.sin(b.dir);
      if (k < 0.75) {       // the walls buckle, lean and go into the ground under the dust
        const tone = b.tone * (0.58 - k * 0.4);
        put(body, place(b.x + cx * down * 0.08, -down * 0.12, b.z + cz * down * 0.08, down * 0.55, s * (1 + down * 0.12), s * Math.max(0.06, 1 - down)), paint.setRGB(tone, tone * 0.95, tone * 0.9));
      }
      {                     // the roof hops, slides off and lies where it lands
        const hop = Math.sin(clamp(k / 0.62) * Math.PI) * 0.22, slide = smooth(k / 0.7), land = clamp(k / 0.62) ** 2, tone = 0.6 - 0.43 * smooth(k), size = s * (1 - 0.14 * slide);
        place(b.x + cx * slide * 0.2, hop + lid * s * (1 - land) + rest * land, b.z + cz * slide * 0.2, slide * tip, size, size);
        put(top, m4.multiply(step4.makeTranslation(0, -lid, 0)), paint.setRGB(tone, tone * 0.93, tone * 0.88));
      }
      const heap = smooth((k - 0.2) / 0.5);
      if (heap > 0) put(this.rubble, m4.compose(v4.set(b.x, 0, b.z), q4.setFromEuler(e4.set(0, b.yaw + b.tx, 0)), s4.set(s * (0.7 + 0.35 * heap), s * heap, s * (0.7 + 0.35 * heap))), paint.setRGB(1, 1, 1));
      for (const p of b.scraps) put(this.scrap, m4.compose(v4.set(p.x, p.y, p.z), q4.setFromEuler(e4.set(p.rx, p.ry, 0, 'YXZ')), s4.setScalar(p.size)), paint.set(ROOF[b.kind]).multiplyScalar(0.5));
      shadow(b, 0.62 + 0.25 * heap, 0.6 * (1 - heap), 0.58 + 0.2 * heap, 0.75 * heap);
    }
    e4.order = 'XYZ';
    for (const mesh of this.rig.children) {
      mesh.count = (counts[mesh.name] ?? -1) + 1;
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.dark.needsUpdate = true;
  }
}

export function installVillage(game) {
  game.village = new Village(game);
  return game.village;
}
