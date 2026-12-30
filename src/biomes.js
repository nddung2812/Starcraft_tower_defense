/*
 * The six environments a battlefield can be. Looks only: nothing here changes a stat, a cost or a
 * route. `biomeFor()` picks one from the run's seed, never the same one twice in a row, so a daily
 * or a challenge link shows everyone the same places in the same order.
 *
 *  ground/cliff/top  `tiles` one repeat covers, a tint over the photo (0xffffff leaves it alone) and an
 *                    optional `gain` that brightens a photo too dark to fight on
 *  shape             how the rock rises (see SHAPES in terrain.js), and `peak` in tiles
 *  cover             how flat a face must be to carry the `top` texture (0 = everywhere, 1 = never)
 *  liquid            what fills the lakes; `glow` is light it gives off into the baked light map
 *  haze/bounce       air colour, and the floor colour thrown back up by the hemisphere light
 *  grade             colour grade: shadow tint, highlight tint, saturation, contrast (0 = untouched)
 *  weather           what drifts through the air
 */
export const BIOMES = {
  highland: {
    id: 'highland', name: 'Green highland',
    ground: { tiles: 8, tint: 0xf2ead8 }, cliff: { tiles: 6, tint: 0xd8d4c8 }, top: { tiles: 7, tint: 0xc4d49a },
    shape: 'rolling', peak: 5.6, cover: 0.62,
    liquid: { kind: 'water', shallow: 0x4f8f86, deep: 0x0d3340 },
    haze: 0x7f93a0, bounce: 0x6a5238, dust: 0x8a6c49,
    grade: { shadow: 0x0a1a22, light: 0x1c1408, sat: 0.02, contrast: 0.22 },
    weather: { kind: 'pollen', color: 0xe8e6b0, count: 90 },
    minimap: [[138, 116, 84], [58, 70, 40]], rock: 0xbdb6a6
  },
  redrock: {
    id: 'redrock', name: 'Red mesa',
    ground: { tiles: 8, tint: 0xffe2cc }, cliff: { tiles: 7, tint: 0xffe0c8 }, top: { tiles: 6, tint: 0xf0c8a4 },
    shape: 'mesa', peak: 5.4, cover: 0.72,
    liquid: { kind: 'water', shallow: 0x5e5236, deep: 0x1c2a28 },
    haze: 0xa8816a, bounce: 0x8a4526, dust: 0x9a5534,
    grade: { shadow: 0x100c1e, light: 0x241206, sat: 0.0, contrast: 0.26 },
    weather: { kind: 'dust', color: 0xd9a27a, count: 150 },
    minimap: [[156, 98, 66], [92, 48, 30]], rock: 0xd9a880
  },
  frost: {
    id: 'frost', name: 'Frozen pass',
    ground: { tiles: 9, tint: 0xc6cedb }, cliff: { tiles: 6, tint: 0x9aa4b4 }, top: { tiles: 7, tint: 0xeef4ff },
    shape: 'jagged', peak: 6.2, cover: 0.55,
    liquid: { kind: 'ice', shallow: 0xb8dcea, deep: 0x3f7f9c },
    haze: 0x9fb2c6, bounce: 0x7888a0, dust: 0xc8d2de,
    grade: { shadow: 0x081828, light: 0x04080e, sat: -0.08, contrast: 0.24 },
    weather: { kind: 'snow', color: 0xf4f8ff, count: 420 },
    minimap: [[146, 156, 172], [78, 90, 110]], rock: 0x9aa4b2
  },
  ember: {
    id: 'ember', name: 'Lava field',
    ground: { tiles: 8, tint: 0xb4aaa4, gain: 1.45 }, cliff: { tiles: 6, tint: 0xf4e6de, gain: 1.9 }, top: { tiles: 7, tint: 0x9c8c84, gain: 1.5 },
    shape: 'crag', peak: 5.2, cover: 0.8,
    liquid: { kind: 'lava', shallow: 0xff7a1a, deep: 0xff3a08, glow: [2.6, 0.72, 0.12] },
    haze: 0x5c4640, bounce: 0x4a3a34, dust: 0x4a4340,
    grade: { shadow: 0x140a10, light: 0x241004, sat: 0.04, contrast: 0.24 },
    weather: { kind: 'ember', color: 0xff8a3a, count: 170 },
    minimap: [[112, 104, 98], [44, 38, 38]], rock: 0x6a625e
  },
  blight: {
    id: 'blight', name: 'Infested mire',
    ground: { tiles: 8, tint: 0xd6c4d2, gain: 1.3 }, cliff: { tiles: 6, tint: 0xb8a4c0, gain: 1.25 }, top: { tiles: 6, tint: 0xa894a8, gain: 1.35 },
    shape: 'bulbous', peak: 5.0, cover: 0.6,
    liquid: { kind: 'bile', shallow: 0x9fc832, deep: 0x2c4a10, glow: [0.34, 0.62, 0.08] },
    haze: 0x6a6072, bounce: 0x4e4038, dust: 0x5a4a50,
    grade: { shadow: 0x12081c, light: 0x0c1404, sat: -0.02, contrast: 0.24 },
    weather: { kind: 'spore', color: 0xc8f07a, count: 140 },
    minimap: [[112, 98, 100], [58, 42, 66]], rock: 0x8a7a8c
  },
  dunes: {
    id: 'dunes', name: 'Crystal dunes',
    ground: { tiles: 8, tint: 0xfff0d8 }, cliff: { tiles: 6, tint: 0xf4e4cc }, top: { tiles: 5, tint: 0xf0cfa0 },
    shape: 'dune', peak: 4.4, cover: 0.5,
    liquid: { kind: 'water', shallow: 0x58c0b4, deep: 0x0c4a5c },
    haze: 0xb8a58a, bounce: 0x9a7a50, dust: 0xb8925e,
    grade: { shadow: 0x081420, light: 0x1c1204, sat: 0.0, contrast: 0.2 },
    weather: { kind: 'dust', color: 0xf0d8a8, count: 130 },
    minimap: [[172, 142, 100], [116, 92, 62]], rock: 0xe0c8a0
  }
};
export const BIOME_IDS = Object.keys(BIOMES);

function shuffled(seed) {
  const list = BIOME_IDS.slice();
  let s = (seed ^ 0x5bd1e995) >>> 0;
  for (let i = list.length - 1; i > 0; i--) {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) >>> 0;
    s = (s ^ (s >>> 12)) >>> 0;
    const j = s % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** The environment of a round. All six come up before any repeats, and never back to back. */
export function biomeFor(seed, level = 1) {
  const n = BIOME_IDS.length, laps = Math.floor((level - 1) / n);
  let order = null;
  for (let lap = 0; lap <= laps; lap++) {
    const next = shuffled((seed + Math.imul(lap, 0x9e3779b1)) >>> 0);
    if (order && next[0] === order[n - 1]) next.push(next.shift());
    order = next;
  }
  return BIOMES[order[(level - 1) % n]];
}
