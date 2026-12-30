import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SCENERY_FILES } from './config.js';
import { WORLD_NOISE } from './worldlight.js';

/*
 * Optional scenery art: rock models for lane boulders and spires, and photo textures for the
 * ground, one set per environment (sources and licences in assets/CREDITS.md). Everything here is
 * a drop-in: a file that is missing or fails to load leaves plain colours or built-in rocks, so callers always write `sceneryBoulder(n) || buildBoulder(n)`.
 */

const loaded = { boulders: [], spires: [], ground: null, cliff: null, slope: null };

/** What loaded, for the console and tests. */
export function loadedScenery() {
  return {
    boulders: loaded.boulders.length, spires: loaded.spires.length,
    ground: !!loaded.ground, cliff: !!loaded.cliff, slope: !!loaded.slope
  };
}

async function exists(file) {
  try { return (await fetch(file, { method: 'HEAD', cache: 'no-cache' })).ok; } catch { return false; }
}

/** One geometry per file, in tiles: footprint centred on the origin, base on y = 0. */
function rockGeometry(gltf, { footprint, height, maxHeight }) {
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    parts.push(g);
  });
  if (!parts.length) return null;
  const geo = parts.length === 1 ? parts[0] : mergeGeometries(parts);
  geo.computeBoundingBox();
  const box = geo.boundingBox, size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
  geo.translate(-mid.x, -box.min.y, -mid.z);
  // spires are fitted by height, boulders by footprint and then flattened so they never hide a unit
  const k = height ? height / size.y : footprint / Math.max(size.x, size.z);
  const ky = maxHeight ? Math.min(k, maxHeight / size.y) : k;
  geo.scale(k, ky, k);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

const texLoader = new THREE.TextureLoader();
async function texture(file, tiles, color) {
  if (!(await exists(file))) return null;
  const tex = await texLoader.loadAsync(file);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (color) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData.tiles = tiles;
  return tex;
}

/*
 * One environment's six textures: a photo and a packed map (normal in red/green, roughness in
 * blue) for the canyon floor, the cliffs and the high ground. Each set is fetched the first time a
 * round needs it; a set that is missing or late leaves plain colours, and the surfaces pick it up
 * when it arrives, because every material reads the same uniform objects.
 */
const SLOTS = ['ground', 'cliff', 'top'];
const sets = new Map();
const surface = { biome: null };
for (const slot of SLOTS) {
  surface[slot] = { value: null };
  surface[slot + 'N'] = { value: null };
  surface[slot + 'Look'] = { value: new THREE.Vector4(1, 1, 1, 0.125) };   // tint, 1 / tiles
}
surface.cover = { value: 0.6 };
surface.ready = { value: 0 };

export function loadBiome(biome) {
  if (!sets.has(biome.id)) {
    sets.set(biome.id, Promise.all(SLOTS.flatMap((slot) => ['', '-n'].map((kind) =>
      texture(`assets/textures/${biome.id}-${slot}${kind}-v1.${kind ? 'jpg' : 'webp'}`, biome[slot].tiles, !kind)
        .catch((err) => { console.warn(`[scenery] could not load the ${biome.id} ${slot} texture.`, err); return null; }))))
      .then((list) => (list.every(Boolean) ? list : null)));
  }
  return sets.get(biome.id);
}

/** Dress every terrain, floor and rock material for this environment. */
export function useBiome(biome) {
  surface.biome = biome;
  surface.cover.value = biome.cover;
  surface.ready.value = 0;
  for (const slot of SLOTS) {
    const c = new THREE.Color(biome[slot].tint).multiplyScalar(biome[slot].gain || 1);
    surface[slot + 'Look'].value.set(c.r, c.g, c.b, 1 / biome[slot].tiles);
  }
  const put = (list) => {
    if (!list || surface.biome !== biome) return;
    list.forEach((tex, i) => { surface[SLOTS[i >> 1] + (i & 1 ? 'N' : '')].value = tex; });
    surface.ready.value = 1;
    loaded.ground = loaded.cliff = loaded.slope = list[0];
  };
  return loadBiome(biome).then(put);
}

/** Load whatever scenery files exist. Never rejects: a failure just keeps the built-in look. */
export async function loadScenery({ timeoutMs = 8000 } = {}) {
  const gltf = new GLTFLoader();
  const rocks = async (list, into, fit) => {
    const geos = await Promise.all(list.map(async (file) => {
      try { return (await exists(file)) ? rockGeometry(await gltf.loadAsync(file), fit) : null; }
      catch (err) { console.warn(`[scenery] could not load ${file}, keeping the built-in rock.`, err); return null; }
    }));
    into.push(...geos.filter(Boolean));
  };
  const jobs = Promise.all([
    rocks(SCENERY_FILES.boulders, loaded.boulders, { footprint: 1, maxHeight: 0.6 }),
    rocks(SCENERY_FILES.spires, loaded.spires, { height: 1.5 })
  ]);
  await Promise.race([jobs, new Promise((r) => setTimeout(r, timeoutMs))]);
  const got = loadedScenery();
  if (Object.values(got).some(Boolean)) console.info('[scenery] using', JSON.stringify(got));
  return got;
}

/*
 * The surface shader, shared by the floor, the mountains and loose rock. Photos are laid out in
 * world space (from above on flat faces, from the sides on steep ones), bent by their normal maps
 * and given their own roughness, then broken up with procedural noise: a second, larger and turned
 * copy hides the tiling, broad patches vary the tone, and the high-ground layer creeps down the
 * cliffs along ragged edges. `kind` is floor, terrain, rock or beyond (the land outside the map).
 */
const SURFACE_PARS = /* glsl */`
  uniform sampler2D ground, groundN, cliff, cliffN, top, topN;
  uniform vec4 groundLook, cliffLook, topLook;
  uniform float cover, ready;
  varying vec3 surfPos; varying vec3 surfNrm;
  vec3 surfBend; float surfRough;
  ${WORLD_NOISE}
  // trodden, paler dirt where the lane is open; loose, darker scree under the walls
  float surfTrodden() {
    float walls = 1.0 - texture2D( worldMaps[ 0 ], surfPos.xz * worldParams[ 0 ].xy ).r;
    return mix( 1.08, 0.78, smoothstep( 0.05, 0.42, walls + ( worldNoise( surfPos.xz * 1.3 ) - 0.5 ) * 0.2 ) );
  }
  mat2 surfTurn = mat2( 0.8, 0.6, -0.6, 0.8 );
  // flat layers: uv runs +x and -z, like the maps were photographed
  void surfFlat( sampler2D tex, sampler2D nrm, float scale, vec3 p, out vec3 rgb, out vec3 bend, out float rough ) {
    vec2 uv = vec2( p.x, -p.z ) * scale;
    float swap = smoothstep( 0.38, 0.62, worldNoise( p.xz * 0.23 ) );
    vec3 n = texture2D( nrm, uv ).rgb;
    rgb = mix( texture2D( tex, uv ).rgb, texture2D( tex, surfTurn * uv * 0.61 + 0.37 ).rgb, swap );
    vec3 far = texture2D( nrm, surfTurn * uv * 0.61 + 0.37 ).rgb;
    vec2 a = n.xy * 2.0 - 1.0, b = ( far.xy * 2.0 - 1.0 ) * surfTurn;
    a = mix( a, b, swap );
    bend = vec3( a.x, 0.0, -a.y );
    rough = mix( n.z, far.z, swap );
  }
  void surfSide( sampler2D tex, sampler2D nrm, float scale, vec3 p, vec3 w, out vec3 rgb, out vec3 bend, out float rough ) {
    vec2 u1 = p.zy * scale, u2 = p.xy * scale;
    float t = w.x / max( 1e-4, w.x + w.z );
    vec3 n1 = texture2D( nrm, u1 ).rgb, n2 = texture2D( nrm, u2 ).rgb;
    rgb = mix( texture2D( tex, u2 ).rgb, texture2D( tex, u1 ).rgb, t );
    bend = mix( vec3( n2.x * 2.0 - 1.0, n2.y * 2.0 - 1.0, 0.0 ), vec3( 0.0, n1.y * 2.0 - 1.0, n1.x * 2.0 - 1.0 ), t );
    rough = mix( n2.z, n1.z, t );
  }
`;
const SURFACE_BODY = {
  floor: `surfFlat( ground, groundN, groundLook.w, surfPos, surfRgb, surfBend, surfRough );
    surfRgb *= groundLook.rgb * surfTrodden();
    surfBend *= 1.15;`,
  terrain: `vec3 w = pow( abs( surfN ), vec3( 4.0 ) ); w /= w.x + w.y + w.z;
    vec3 b1, b2, b3, c2, c3; float r1, r2, r3;
    surfSide( cliff, cliffN, cliffLook.w, surfPos, w, surfRgb, b1, r1 );
    surfFlat( top, topN, topLook.w, surfPos, c2, b2, r2 );
    surfFlat( ground, groundN, groundLook.w, surfPos, c3, b3, r3 );
    float ragged = ( worldNoise( surfPos.xz * 1.1 ) - 0.5 ) * 0.22 + ( worldNoise( surfPos.xz * 4.3 ) - 0.5 ) * 0.12;
    float flatness = smoothstep( cover - 0.09, cover + 0.09, surfN.y + ragged );
    // the foot of every slope is the canyon floor itself, running up between the rocks; at the very
    // bottom it has to match the floor exactly, or the edge of the tiles shows
    float foot = 1.0 - smoothstep( 0.05, 0.5, surfPos.y + ragged * 1.2 * smoothstep( 0.02, 0.3, surfPos.y ) );
    surfRgb = mix( surfRgb * cliffLook.rgb, c2 * topLook.rgb, flatness );
    surfRgb = mix( surfRgb, c3 * groundLook.rgb * surfTrodden(), foot );
    surfBend = mix( mix( b1 * 1.3, b2, flatness ), b3 * 1.15, foot );
    surfRough = mix( mix( r1, r2, flatness ), r3, foot );`,
  rock: `vec3 w = pow( abs( surfN ), vec3( 4.0 ) ); w /= w.x + w.y + w.z;
    vec3 b2, c2; float r2;
    surfSide( cliff, cliffN, cliffLook.w * 1.7, surfPos, w, surfRgb, surfBend, surfRough );
    surfFlat( top, topN, topLook.w * 1.5, surfPos, c2, b2, r2 );
    float cap = smoothstep( cover + 0.05, cover + 0.3, surfN.y + ( worldNoise( surfPos.xz * 3.1 ) - 0.5 ) * 0.4 );
    surfRgb = mix( surfRgb * cliffLook.rgb, c2 * topLook.rgb, cap * 0.85 );
    surfBend = mix( surfBend, b2, cap ); surfRough = mix( surfRough, r2, cap );
    // soil banked against the base
    surfRgb = mix( surfRgb, texture2D( ground, vec2( surfPos.x, -surfPos.z ) * groundLook.w ).rgb * groundLook.rgb * 0.8, 1.0 - smoothstep( 0.0, 0.22, surfPos.y ) );`
};
SURFACE_BODY.beyond = SURFACE_BODY.terrain;
export function surfaced(material, kind) {
  material.onBeforeCompile = (shader) => {
    for (const slot of SLOTS) for (const part of ['', 'N', 'Look']) shader.uniforms[slot + part] = surface[slot + part];
    shader.uniforms.cover = surface.cover; shader.uniforms.ready = surface.ready;
    shader.vertexShader = 'varying vec3 surfPos;\nvarying vec3 surfNrm;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 surfAt = vec4( transformed, 1.0 ); vec3 surfDir = objectNormal;
      #ifdef USE_INSTANCING
        surfAt = instanceMatrix * surfAt; surfDir = mat3( instanceMatrix ) * surfDir;
      #endif
      surfPos = ( modelMatrix * surfAt ).xyz; surfNrm = mat3( modelMatrix ) * surfDir;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n' + SURFACE_PARS)
      .replace('#include <color_fragment>', `#include <color_fragment>
      surfBend = vec3( 0.0 ); surfRough = 1.0;
      if ( ready > 0.5 ) {
        vec3 surfRgb = vec3( 1.0 );
        ${kind === 'rock' ? 'vec3 surfN = normalize( cross( dFdx( surfPos ), dFdy( surfPos ) ) );' : 'vec3 surfN = normalize( surfNrm );'}
        ${SURFACE_BODY[kind]}
        float patchy = worldNoise( surfPos.xz * 0.075 + 3.0 ) * 0.6 + worldNoise( surfPos.xz * 0.31 ) * 0.4;
        surfRgb *= 0.74 + patchy * 0.52;
        diffuseColor.rgb *= surfRgb;
      } else diffuseColor.rgb *= worldParams[ 5 ].rgb;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( roughness * mix( 0.55, 1.05, surfRough ), 0.2, 1.0 );')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      normal = normalize( normal + ( viewMatrix * vec4( surfBend, 0.0 ) ).xyz * 0.95 );`)
      .replace('#include <tonemapping_fragment>', kind !== 'beyond' ? '#include <tonemapping_fragment>' : `{
        // land outside the map: the same rock, sinking into the haze
        vec2 over = max( - surfPos.xz, surfPos.xz - 1.0 / worldParams[ 0 ].xy );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 0.12 + 0.88 * smoothstep( 0.0, 40.0, length( max( over, 0.0 ) ) ) );
      }
      #include <tonemapping_fragment>`);
  };
  material.customProgramCacheKey = () => 'surface-' + kind;
  return material;
}

const rockMat = surfaced(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, flatShading: true }), 'rock');
/** Loose rock: visible flat facets, with the environment's own stone on them. */
export function rockMaterial() { return rockMat; }

function rock(list, seed) {
  if (!list.length) return null;
  const m = new THREE.Mesh(list[Math.abs(seed) % list.length], rockMat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** A lane boulder about one tile across, or null when no rock files loaded. */
export function sceneryBoulder(seed) { return rock(loaded.boulders, seed); }

/** A tall rock for the high ground, about 1.5 tiles before the caller scales it, or null. */
export function scenerySpire(seed) { return rock(loaded.spires, seed); }
