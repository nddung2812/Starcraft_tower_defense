import * as THREE from 'three';
import { COLS, ROWS } from './config.js';
import { surfaced } from './scenery.js';
import { BIOMES } from './biomes.js';
import { WORLD_NOISE } from './worldlight.js';

/*
 * Mountains around the lanes, as a heightfield split into cullable sections. Walkable ground
 * stays flat at y = 0 (the floor plane shows through); rock rises into ridges the deeper
 * it sits, with value noise so no two ranges look alike. Only visible sections reach the GPU;
 * normals are computed across the full heightfield first to keep section edges seamless.
 */

export const WATER_LEVEL = 0.23;   // lake surface; rock lying below it is under water

function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x, y, seed) {
  return valueNoise(x / 9, y / 9, seed) * 0.6 + valueNoise(x / 4, y / 4, seed + 7) * 0.3 + valueNoise(x / 1.7, y / 1.7, seed + 13) * 0.1;
}

const ridged = (x, y, seed) => 1 - Math.abs(2 * valueNoise(x, y, seed) - 1);
const climb = (d, rise) => 1 - Math.exp(-d / rise);

/*
 * How the rock rises in each environment: `d` tiles into the rock, broad noise `n` (0-1), and the
 * place. The height is in tiles. The lane edge is flattened afterwards, so any shape is safe.
 */
const SHAPES = {
  rolling: (d, n, x, y, seed, peak) => peak * climb(d, 4.6) * (0.55 + 0.7 * n) + Math.min(1, d) * ((ridged(x / 3.1, y / 3.1, seed + 5) - 0.5) * 0.7 + (n - 0.5) * 0.4),
  // flat benches with sheer risers between them, like cut sandstone
  mesa: (d, n, x, y, seed, peak) => {
    const bench = 1.15, raw = peak * climb(d + (valueNoise(x / 2.3, y / 2.3, seed + 3) - 0.5) * 1.3, 3.4) * (0.6 + 0.62 * n) / bench;
    const k = Math.floor(raw), f = raw - k;
    return Math.max(0, (k + THREE.MathUtils.smoothstep(f, 0.5, 0.86)) * bench + f * 0.16);
  },
  jagged: (d, n, x, y, seed, peak) => peak * climb(d, 4.2) * (0.3 + 0.95 * ridged(x / 6, y / 6, seed + 5) ** 1.6 + 0.25 * n) + Math.min(1, d) * (ridged(x / 1.9, y / 1.9, seed + 9) - 0.5) * 0.8,
  crag: (d, n, x, y, seed, peak) => peak * climb(d, 3.4) * (0.4 + 0.5 * n + 0.45 * ridged(x / 4, y / 4, seed + 5) ** 3) + Math.min(1, d) * (valueNoise(x / 1.1, y / 1.1, seed + 9) > 0.55 ? 0.42 : 0),
  bulbous: (d, n, x, y, seed, peak) => peak * climb(d, 4) * (0.4 + 0.55 * Math.sqrt(valueNoise(x / 4.4, y / 4.4, seed + 5)) + 0.3 * n) + Math.min(1, d) * Math.sin(valueNoise(x / 2.2, y / 2.2, seed + 9) * Math.PI) * 0.45,
  // long crests across the wind: a slow windward side and a steep lee
  dune: (d, n, x, y, seed, peak) => {
    const w = ((x * 0.8 + y * 0.6) / 5.2 + valueNoise(x / 9, y / 9, seed + 5) * 1.7) % 1;
    const crest = w < 0.72 ? w / 0.72 : (1 - w) / 0.28;
    return peak * climb(d, 5) * (0.5 + 0.55 * n) + Math.min(1, d / 1.6) * crest * crest * (3 - 2 * crest) * 0.95;
  }
};
const CHUNK_TILES = 12;

/**
 * @param depth  per-cell distance into the rock (0 = walkable), from carveLevel
 * @returns { mesh, heightAt(x, z), flatRock: [[x, y]] } — flatRock are blocked cells the
 *          mountains could not rise over (one-tile ribs between lanes); they need a boulder.
 */
export function buildTerrain(depth, seed, cols = COLS, rows = ROWS, biome = BIOMES.highland) {
  const shape = SHAPES[biome.shape] || SHAPES.rolling, peak = biome.peak;
  const cellDepth = (x, y) => {
    const cx = Math.max(0, Math.min(cols - 1, x)), cy = Math.max(0, Math.min(rows - 1, y));
    const out = Math.max(Math.abs(x - cx), Math.abs(y - cy));
    return depth[cy * cols + cx] + out * 1.3;
  };

  // Lakes stay inside blocked terrain, preserving every combat lane and build cell.
  const lakes = [];
  for (let z = 4; z < rows - 4; z += 3) {
    for (let x = 4; x < cols - 4; x += 3) {
      const d = cellDepth(x, z);
      if (d < 3 || hash(x, z, seed + 43) < 0.45) continue;
      const radius = Math.min(4.5, d - 0.7);
      if (x < radius + 1 || z < radius + 1 || x + radius + 1 > cols || z + radius + 1 > rows) continue;
      if (lakes.some(l => Math.hypot(l.x - x, l.z - z) < l.radius + radius + 5)) continue;
      lakes.push({ x, z, radius, phase: hash(x, z, seed) * Math.PI * 2 });
    }
  }
  const lakeDistance = (x, z, l) => {
    const angle = Math.atan2(z - l.z, x - l.x);
    const shore = 1 + 0.09 * Math.sin(angle * 3 + l.phase) + 0.05 * Math.cos(angle * 5 - l.phase);
    return Math.hypot(x - l.x, (z - l.z) / 0.82) / (l.radius * shore);
  };
  // No shoreline reaches past 1.6 radii (1.35 × the widest shore), so most vertices can skip the trigonometry.
  const farFromLake = (x, z, l) => Math.abs(x - l.x) > l.radius * 1.6 || Math.abs(z - l.z) > l.radius * 1.6;

  const resolution = 3;
  const vx = cols * resolution + 1, vy = rows * resolution + 1;
  const cornerDepth = (cx, cy) => Math.min(cellDepth(cx - 1, cy - 1), cellDepth(cx, cy - 1), cellDepth(cx - 1, cy), cellDepth(cx, cy));
  // Round the foothills inward, keeping the full width of every walkable lane.
  // A shared corner field also keeps neighbouring render sections seamless.
  const roundedDepth = new Float32Array((cols + 1) * (rows + 1));
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) {
      let sum = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += cornerDepth(x + dx, y + dz) * (dx === 0 ? 2 : 1) * (dz === 0 ? 2 : 1);
        }
      }
      roundedDepth[y * (cols + 1) + x] = Math.min(cornerDepth(x, y), Math.max(0, sum / 16 - 0.3));
    }
  }
  const rounded = (x, y) => roundedDepth[Math.min(rows, y) * (cols + 1) + Math.min(cols, x)];
  /** Smooth depth into the rock at any point; past the map edge it keeps growing. */
  const depthAt = (x, y) => {
    const ix = Math.max(0, Math.min(cols, x)), iy = Math.max(0, Math.min(rows, y));
    const ax = Math.floor(ix), ay = Math.floor(iy), u = ix - ax, v = iy - ay;
    return rounded(ax, ay) * (1 - u) * (1 - v) + rounded(ax + 1, ay) * u * (1 - v)
      + rounded(ax, ay + 1) * (1 - u) * v + rounded(ax + 1, ay + 1) * u * v + Math.hypot(x - ix, y - iy) * 1.3;
  };
  // A lake gives way where a lane comes near: its bank stands about a tile inside the rock, so water
  // never lies on ground anyone walks.
  const shoreAt = (x, z, lake, d) => Math.max(lakeDistance(x, z, lake), 1.15 - (d - 0.75) * 0.6);
  const heightOf = (x, y, d) => {
    if (d <= 0) return 0;
    let h = shape(d, fbm(x, y, seed), x, y, seed, peak);
    h = Math.max(0.12 * Math.min(1, d), h) * THREE.MathUtils.smoothstep(d, 0, 0.8);
    for (const lake of lakes) {
      if (farFromLake(x, y, lake)) continue;
      const distance = shoreAt(x, y, lake, d);
      if (distance >= 1.35) continue;
      const t = THREE.MathUtils.smoothstep(distance, 0.62, 1.35);
      h = 0.04 + (h - 0.04) * t;
      // a low bank all the way round
      const bank = THREE.MathUtils.smoothstep(distance, 0.9, 1.06) * (1 - THREE.MathUtils.smoothstep(distance, 1.2, 1.35));
      h = Math.max(h, (WATER_LEVEL + 0.14) * bank * THREE.MathUtils.smoothstep(d, 0, 0.7));
    }
    return h;
  };
  const heights = new Float32Array(vx * vy);
  const pos = new Float32Array(vx * vy * 3);
  for (let j = 0; j < vy; j++) {
    for (let i = 0; i < vx; i++) {
      const x = i / resolution, y = j / resolution, k = j * vx + i;
      const h = heights[k] = heightOf(x, y, depthAt(x, y));
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = y;
    }
  }

  const index = [];
  const chunks = new Map();
  const flatRock = [];
  for (let j = 0; j < vy - 1; j++) {
    for (let i = 0; i < vx - 1; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      if (heights[a] + heights[b] + heights[c] + heights[d] < 1e-4) {
        // flat quad: open ground, or a rock rib squeezed between lanes
        const x = i / resolution, y = j / resolution;
        if (i % resolution === 0 && j % resolution === 0 && x < cols && y < rows && depth[y * cols + x] > 0) flatRock.push([x, y]);
        continue;
      }
      index.push(a, c, b, b, c, d);
      const key = `${Math.floor(i / (resolution * CHUNK_TILES))},${Math.floor(j / (resolution * CHUNK_TILES))}`;
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();

  // The photos carry the colour; vertices only tint them: paler heights, darker creases, wet shores.
  const col = new Float32Array(vx * vy * 3);
  for (let k = 0; k < vx * vy; k++) {
    const x = pos[k * 3], z = pos[k * 3 + 2];
    let t = 0.88 + 0.26 * Math.min(1, heights[k] / peak) + (valueNoise(x / 5, z / 5, seed + 81) - 0.5) * 0.24;
    t = 1 + (t - 1) * THREE.MathUtils.smoothstep(heights[k], 0, 0.4);     // meets the floor at the floor's own tone
    for (const lake of lakes) {
      if (farFromLake(x, z, lake)) continue;
      t *= 0.55 + 0.45 * THREE.MathUtils.smoothstep(shoreAt(x, z, lake, depthAt(x, z)), 0.95, 1.2);
    }
    col[k * 3] = t; col[k * 3 + 1] = t; col[k * 3 + 2] = t;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const material = surfaced(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }), 'terrain');
  const mesh = new THREE.Group();
  mesh.name = 'terrain';
  for (const [key, indices] of chunks) {
    const vertices = new Map();
    const localIndices = indices.map(i => {
      if (!vertices.has(i)) vertices.set(i, vertices.size);
      return vertices.get(i);
    });
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const source = geo.getAttribute(name);
      const values = new Float32Array(vertices.size * 3);
      for (const [from, to] of vertices) values.set(source.array.subarray(from * 3, from * 3 + 3), to * 3);
      geometry.setAttribute(name, new THREE.BufferAttribute(values, 3));
    }
    geometry.setIndex(localIndices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const section = new THREE.Mesh(geometry, material);
    section.name = `terrain-${key}`;
    section.receiveShadow = true;   // mountains shade through the light bake (worldlight.js), not the shadow map
    section.matrixAutoUpdate = false;
    mesh.add(section);
  }
  geo.dispose();
  if (!chunks.size) material.dispose();

  const beyond = buildBeyond({ cols, rows, resolution, heights, vx, depthAt, heightOf, seed });

  const heightAt = (x, z) => {
    const fi = x * resolution, fj = z * resolution;
    const i = Math.max(0, Math.min(vx - 2, Math.floor(fi))), j = Math.max(0, Math.min(vy - 2, Math.floor(fj)));
    const u = Math.min(1, Math.max(0, fi - i)), v = Math.min(1, Math.max(0, fj - j));
    const h00 = heights[j * vx + i], h10 = heights[j * vx + i + 1];
    const h01 = heights[(j + 1) * vx + i], h11 = heights[(j + 1) * vx + i + 1];
    return h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
  };

  const waterTime = { value: 0 };
  const liquid = lakes.length ? liquidMaterial(biome.liquid, waterTime) : null;
  for (const lake of lakes) {
    const outline = new THREE.Shape();
    for (let i = 0; i <= 64; i++) {
      const a = i / 64 * Math.PI * 2;
      let r = lake.radius * 1.12 * (1 + 0.09 * Math.sin(a * 3 + lake.phase) + 0.05 * Math.cos(a * 5 - lake.phase)), x, z;
      // pulled in to the bank wherever a lane is close
      for (let tries = 0; tries < 40; tries++, r *= 0.96) {
        x = lake.x + Math.cos(a) * r; z = lake.z + Math.sin(a) * r * 0.82;
        if (shoreAt(x, z, lake, depthAt(x, z)) <= 1.13) break;
      }
      if (i === 0) outline.moveTo(x, -z); else outline.lineTo(x, -z);
    }
    const water = new THREE.Mesh(new THREE.ShapeGeometry(outline), liquid);
    water.rotation.x = -Math.PI / 2;
    water.position.y = WATER_LEVEL;
    water.receiveShadow = true;
    water.name = 'lake-water';
    mesh.add(water);
  }
  return { mesh, beyond, heightAt, flatRock, lakes, peak, update: time => { waterTime.value = time; } };
}

/*
 * The land past the map edge: the same mountains carried on, coarser the further out, sinking into
 * the haze within 40 tiles. Scenery only. It is not part of the map's mesh, nothing is routed, built
 * or picked on it, and it keeps low so it never stands between the camera and the battle.
 */
function buildBeyond({ cols, rows, resolution, heights, vx, depthAt, heightOf, seed }) {
  const out = [0, 1, 2, 3, 4.5, 6, 8, 10.5, 13.5, 17, 21.5, 27, 34, 43, 54];
  const line = (n) => [...out.slice(1).reverse().map(v => -v), ...Array.from({ length: n + 1 }, (_, i) => i), ...out.slice(1).map(v => n + v)];
  const xs = line(cols), zs = line(rows), w = xs.length;
  const height = (x, z) => {
    const away = Math.hypot(Math.max(0, -x, x - cols), Math.max(0, -z, z - rows));
    const near = heightOf(x, z, depthAt(x, z)) * (1 - 0.55 * THREE.MathUtils.smoothstep(away, 0, 12));
    return near + THREE.MathUtils.smoothstep(away, 16, 50) * (2 + 9 * ridged(x / 23, z / 23, seed + 21) ** 2);
  };
  const pos = [], nor = [], col = [], index = [], n = new THREE.Vector3();
  const add = (x, z, y) => {
    const e = 0.4;
    n.set(height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)).normalize();
    pos.push(x, y ?? height(x, z), z); nor.push(n.x, n.y, n.z); col.push(0.95, 0.95, 0.95);
    return pos.length / 3 - 1;
  };
  const ids = new Map();
  const id = (i, j) => {
    const k = j * w + i;
    if (!ids.has(k)) {
      const x = xs[i], z = zs[j], onMap = x >= 0 && z >= 0 && x <= cols && z <= rows;
      ids.set(k, add(x, z, onMap ? heights[z * resolution * vx + x * resolution] : undefined));
    }
    return ids.get(k);
  };
  const inside = (i, j) => xs[i] >= 0 && zs[j] >= 0 && xs[i + 1] <= cols && zs[j + 1] <= rows;
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < w - 1; i++) {
    if (inside(i, j)) continue;
    const a = id(i, j), b = id(i + 1, j), c = id(i, j + 1), d = id(i + 1, j + 1);
    // Along the map edge the terrain has three points to a tile: take them all, so no gap opens.
    const x = xs[i], z = zs[j], alongX = x >= 0 && xs[i + 1] <= cols, alongZ = z >= 0 && zs[j + 1] <= rows;
    const seam = alongX && zs[j + 1] === 0 ? [c, d, a, b, x, 0, 1, 0] : alongX && z === rows ? [a, b, c, d, x, rows, 1, 0]
      : alongZ && xs[i + 1] === 0 ? [b, d, a, c, 0, z, 0, 1] : alongZ && x === cols ? [a, c, b, d, cols, z, 0, 1] : null;
    if (!seam) { index.push(a, c, b, b, c, d); continue; }
    const [p, q, far0, far1, sx, sz, dx, dz] = seam;
    const flip = (alongX && z === rows) || (alongZ && xs[i + 1] === 0);
    const tri = (l, m, r) => (flip ? index.push(l, r, m) : index.push(l, m, r));
    let last = p;
    for (let k = 1; k < resolution; k++) {
      const ex = sx + dx * k / resolution, ez = sz + dz * k / resolution;
      const next = add(ex, ez, heights[Math.round(ez * resolution) * vx + Math.round(ex * resolution)]);
      tri(far0, last, next); last = next;
    }
    tri(far0, last, q); tri(far0, q, far1);
  }
  // One mesh a side, so whatever lies behind the camera is not drawn.
  const group = new THREE.Group(), sides = [[], [], [], []];
  group.name = 'beyond-the-map';
  for (let t = 0; t < index.length; t += 3) {
    const x = (pos[index[t] * 3] + pos[index[t + 1] * 3] + pos[index[t + 2] * 3]) / 3 / cols - 0.5, z = (pos[index[t] * 3 + 2] + pos[index[t + 1] * 3 + 2] + pos[index[t + 2] * 3 + 2]) / 3 / rows - 0.5;
    sides[Math.abs(x) > Math.abs(z) ? (x > 0 ? 0 : 1) : (z > 0 ? 2 : 3)].push(index[t], index[t + 1], index[t + 2]);
  }
  const material = surfaced(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }), 'beyond');
  for (const list of sides) {
    const from = new Map(), local = list.map(v => { if (!from.has(v)) from.set(v, from.size); return from.get(v); });
    const geo = new THREE.BufferGeometry(), pick = (source) => { const a = new Float32Array(from.size * 3); for (const [v, to] of from) for (let c = 0; c < 3; c++) a[to * 3 + c] = source[v * 3 + c]; return new THREE.BufferAttribute(a, 3); };
    geo.setAttribute('position', pick(pos)); geo.setAttribute('normal', pick(nor)); geo.setAttribute('color', pick(col));
    geo.setIndex(local);
    const m = new THREE.Mesh(geo, material);
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  return group;
}

/*
 * What fills the lakes. Depth comes from the baked ground height (worldlight.js), so the shallows
 * run clear to the bank, foam gathers there, and deep water darkens. Ripples are real normals, so
 * the sky and the sun glint off them. Lava and bile light themselves; ice is a cracked, solid sheet.
 */
function liquidMaterial(spec, time) {
  const kind = spec.kind, solid = kind === 'lava' || kind === 'ice';
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0, roughness: kind === 'lava' ? 0.85 : kind === 'ice' ? 0.2 : 0.13,
    transparent: !solid, depthWrite: solid, emissive: 0xffffff
  });
  m.envMapIntensity = kind === 'water' ? 1.5 : 1;
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { liquidTime: time, liquidShallow: { value: new THREE.Color(spec.shallow) }, liquidDeep: { value: new THREE.Color(spec.deep) } });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
      uniform float liquidTime; uniform vec3 liquidShallow, liquidDeep;
      ${WORLD_NOISE}
      float liquidDepth; vec2 liquidAt; float liquidHeat;
      float liquidWave( vec2 p ) { return worldNoise( p * 1.7 + vec2( liquidTime * 0.35, liquidTime * 0.2 ) ) + worldNoise( p * 3.9 - vec2( liquidTime * 0.3, liquidTime * 0.45 ) ) * 0.5; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      liquidAt = worldPoint().xz;
      liquidDepth = max( 0.0, ${WATER_LEVEL.toFixed(2)} - texture2D( worldMaps[ 0 ], liquidAt * worldParams[ 0 ].xy ).b * worldParams[ 0 ].z );
      liquidHeat = 0.0;
      float deep = smoothstep( 0.02, 0.2, liquidDepth );
      ${{
        water: `diffuseColor.rgb = mix( liquidShallow, liquidDeep, deep ) * 0.75;
          float foam = smoothstep( 0.55, 0.8, worldNoise( liquidAt * 5.0 + liquidTime * 0.25 ) ) * ( 1.0 - smoothstep( 0.01, 0.075, liquidDepth ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.85, 0.9, 0.88 ), foam * 0.5 );
          diffuseColor.a = clamp( smoothstep( 0.0, 0.05, liquidDepth ) * mix( 0.5, 0.93, deep ) + foam * 0.3, 0.0, 1.0 );`,
        bile: `float scum = smoothstep( 0.45, 0.7, worldNoise( liquidAt * 1.6 + liquidTime * 0.05 ) );
          diffuseColor.rgb = mix( liquidDeep, liquidShallow, scum * 0.55 + ( 1.0 - deep ) * 0.45 );
          liquidHeat = 0.16 * ( 1.0 - scum ) + 0.25 * smoothstep( 0.78, 0.86, worldNoise( liquidAt * 6.0 + vec2( 0.0, liquidTime * 0.4 ) ) );
          diffuseColor.a = smoothstep( 0.0, 0.05, liquidDepth ) * 0.95;`,
        ice: `float crack = 1.0 - smoothstep( 0.0, 0.035, abs( worldNoise( liquidAt * 0.9 ) - 0.5 ) );
          crack = max( crack, 0.7 * ( 1.0 - smoothstep( 0.0, 0.04, abs( worldNoise( liquidAt * 2.3 + 9.0 ) - 0.5 ) ) ) );
          float drifted = smoothstep( 0.52, 0.75, worldNoise( liquidAt * 0.7 + 4.0 ) + ( 1.0 - deep ) * 0.4 );
          diffuseColor.rgb = mix( mix( liquidDeep, liquidShallow, 0.25 + crack * 0.6 ), vec3( 0.42, 0.46, 0.53 ), max( drifted, 1.0 - smoothstep( 0.02, 0.1, liquidDepth ) ) );`,
        lava: `vec2 flow = liquidAt + vec2( worldNoise( liquidAt * 0.8 + liquidTime * 0.05 ), worldNoise( liquidAt * 0.8 - liquidTime * 0.04 ) ) * 1.4;
          float seam = abs( worldNoise( flow * 1.5 + liquidTime * 0.03 ) - 0.5 ) * 2.0;
          float crust = smoothstep( 0.06, 0.3, seam ) * smoothstep( 0.15, 0.5, worldNoise( flow * 0.6 ) + 0.25 );
          // it cools against the bank: solid black crust, one bright seam just off the shore
          crust = max( crust, 1.0 - smoothstep( 0.03, 0.11, liquidDepth + ( worldNoise( liquidAt * 3.1 ) - 0.5 ) * 0.06 ) );
          diffuseColor.rgb = mix( vec3( 0.25, 0.05, 0.01 ), vec3( 0.035, 0.03, 0.03 ) * ( 0.7 + worldNoise( flow * 7.0 ) ), crust );
          liquidHeat = ( 1.0 - crust ) * ( 1.5 + sin( liquidTime * 0.7 + flow.x ) * 0.25 ) + 0.05;`
      }[kind]}`)
      .replace('#include <normal_fragment_maps>', kind === 'ice' ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
      { float e = 0.09, h0 = liquidWave( liquidAt );
        vec3 ripple = vec3( h0 - liquidWave( liquidAt + vec2( e, 0.0 ) ), 0.0, h0 - liquidWave( liquidAt + vec2( 0.0, e ) ) ) * ${kind === 'lava' ? '0.4' : '0.55'};
        normal = normalize( normal + ( viewMatrix * vec4( ripple, 0.0 ) ).xyz ); }`)
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance = ${kind === 'lava' ? 'mix( liquidDeep, liquidShallow, clamp( liquidHeat - 0.6, 0.0, 1.0 ) )' : 'liquidShallow'} * liquidHeat;`);
  };
  m.customProgramCacheKey = () => 'liquid-' + kind;
  return m;
}
