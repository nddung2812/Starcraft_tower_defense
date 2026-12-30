// How the hero's suit and kit are finished. The suit file has flat colours and no texture coordinates, so everything
// here is worked out from each point's place on the body at rest, which stays put however the hero moves:
//   - real material types: polished gold, dark ceramic plate, cloth, lacquer, a glass visor
//   - a normal map (scratches and dents, or a weave), laid on from three sides
//   - bevels: the light rolls over every hard edge, and paint wears through to metal there
//   - grime in the noise, and dust that climbs from the boots
//   - a rim light that is strongest from above and behind
// Only the hero uses these, so their cost does not grow with the army. Bounced light, fog and the colour grade are
// the battlefield's own and reach these materials like any other.
import * as THREE from 'three';

const SIZE = 256;

/** A tileable normal map: red and green hold the slope, blue a soft blotchy noise for grime and wear. */
function surfaceMap(height, slope) {
  const h = new Float32Array(SIZE * SIZE), data = new Uint8Array(SIZE * SIZE * 4);
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lattice = n => { const v = Array.from({ length: n * n }, rnd); return (x, y) => {
    const u = x / SIZE * n, w = y / SIZE * n, i = Math.floor(u), j = Math.floor(w), s = t => t * t * (3 - 2 * t), fx = s(u - i), fy = s(w - j);
    const at = (a, b) => v[(b % n) * n + a % n];
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
  }; };
  const a = lattice(5), b = lattice(13), c = lattice(37);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) h[y * SIZE + x] = height(x, y, b, c);
  if (slope.scratches) for (let k = 0; k < slope.scratches; k++) {
    let x = rnd() * SIZE, y = rnd() * SIZE;
    const dir = rnd() * Math.PI * 2, deep = 0.15 + rnd() * 0.5;
    for (let i = 12 + rnd() * 60; i > 0; i--) { h[(Math.floor(y) & 255) * SIZE + (Math.floor(x) & 255)] -= deep; x += Math.cos(dir); y += Math.sin(dir); }
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const at = (i, j) => h[((y + j) & 255) * SIZE + ((x + i) & 255)], o = (y * SIZE + x) * 4;
    data[o] = 127.5 + 127 * Math.max(-1, Math.min(1, (at(1, 0) - at(-1, 0)) * slope.power));
    data[o + 1] = 127.5 + 127 * Math.max(-1, Math.min(1, (at(0, 1) - at(0, -1)) * slope.power));
    data[o + 2] = 255 * (a(x, y) * 0.5 + b(x, y) * 0.32 + c(x, y) * 0.18);
    data[o + 3] = 255;
  }
  const map = new THREE.DataTexture(data, SIZE, SIZE);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}
let maps = null;
const surfaces = () => maps ||= {
  metal: surfaceMap((x, y, b, c) => b(x, y) * 1.6 + c(x, y) * 0.5, { power: 0.9, scratches: 150 }),
  cloth: surfaceMap((x, y) => Math.abs(Math.sin(x * Math.PI / 8)) * ((x >> 3) + (y >> 3) & 1 ? 1 : 0.35) + Math.abs(Math.sin(y * Math.PI / 8)) * ((x >> 3) + (y >> 3) & 1 ? 0.35 : 1), { power: 0.8 })
};

export const LOOK_TIME = { value: 0 };

/**
 * A finished material. `detail` is how many times the map repeats over one unit of the body, `bump` how deep it looks,
 * `wear` how far edges are rubbed to `bare` metal, `grime` how blotchy, `edges` whether the geometry went through edged().
 */
export function finish({ color, metalness, roughness, surface = 'metal', detail = 2.2, bump = 0.5, wear = 0, bare = 0xd8dee6, grime = 0.4, dust = 0.5, rim = 0.6,
  edges = false, sway = false, emissive = 0, glow = 1, side = THREE.FrontSide }) {
  const m = new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity: glow, side });
  // The battlefield's own dust colour, when the light layer that carries it is there.
  const worldly = THREE.ShaderChunk.fog_pars_fragment.includes('worldParams');
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      lookMap: { value: surfaces()[surface] }, lookBare: { value: new THREE.Color(bare) }, lookRim: { value: new THREE.Color(0x9ad4ff).multiplyScalar(rim) },
      lookA: { value: new THREE.Vector4(detail, bump, wear, grime) }, lookB: { value: new THREE.Vector2(dust, 0) }, lookTime: LOOK_TIME
    });
    shader.vertexShader = `varying vec3 vLook, vLookN; varying float vLookY; uniform float lookTime;
      ${edges ? 'attribute vec3 rim3, soft; varying vec3 vRim3, vSoft;' : ''}
      ` + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${edges ? 'vLook = position * modelScale; vRim3 = rim3;' : 'vLook = position;'} vLookN = normal;
        ${sway ? 'float hang = clamp( - position.y, 0.0, 1.2 ); transformed.x += sin( lookTime * 2.6 + position.y * 5.0 + position.z * 4.0 ) * 0.035 * hang; transformed.z += sin( lookTime * 1.9 + position.y * 4.0 ) * 0.02 * hang;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vLookY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;`);
    if (edges) shader.vertexShader = 'uniform float modelScale;\n' + shader.vertexShader.replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
        vec3 softly = soft;
        #ifdef USE_SKINNING
          softly = ( skinMatrix * vec4( softly, 0.0 ) ).xyz;
        #endif
        vSoft = normalMatrix * softly;`);
    if (edges) shader.uniforms.modelScale = { value: m.userData.scale || 1 };
    shader.fragmentShader = `varying vec3 vLook, vLookN; varying float vLookY; uniform sampler2D lookMap; uniform vec3 lookBare, lookRim; uniform vec4 lookA; uniform vec2 lookB;
      ${edges ? 'varying vec3 vRim3, vSoft;' : ''}
      ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 lookW = pow( abs( normalize( vLookN ) ), vec3( 4.0 ) ); lookW /= lookW.x + lookW.y + lookW.z;
        vec3 lp = vLook * lookA.x, lq = vLook * lookA.x * 0.31 + 0.37;
        vec3 lx = texture2D( lookMap, lp.zy ).xyz, ly = texture2D( lookMap, lp.xz ).xyz, lz = texture2D( lookMap, lp.xy ).xyz;
        float blotch = dot( lookW, vec3( texture2D( lookMap, lq.zy ).z, texture2D( lookMap, lq.xz ).z, texture2D( lookMap, lq.xy ).z ) );
        float fine = dot( lookW, vec3( lx.z, ly.z, lz.z ) );
        float grime = smoothstep( 0.45, 0.75, blotch * 0.6 + fine * 0.4 ) * lookA.w;
        diffuseColor.rgb *= 1.0 - 0.5 * grime;
        ${edges ? `float edgeAt = min( vRim3.x, min( vRim3.y, vRim3.z ) );
        float bevel = 1.0 - smoothstep( 0.0, max( 0.011, fwidth( edgeAt ) ), edgeAt );
        float worn = lookA.z * smoothstep( 0.56, 0.7, fine * 0.6 + blotch * 0.55 - edgeAt * 14.0 ) * ( 1.0 - smoothstep( 0.0, 0.014, edgeAt ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, lookBare, worn );` : 'float worn = 0.0;'}
        float dusty = lookB.x * ( 1.0 - smoothstep( 0.04, 0.62, vLookY + ( blotch - 0.5 ) * 0.5 ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, ${worldly ? '\n#ifdef USE_FOG\n worldParams[ 5 ].rgb * 0.6\n#else\n vec3( 0.22, 0.15, 0.09 )\n#endif\n' : 'vec3( 0.22, 0.15, 0.09 )'}, dusty );`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp( mix( mix( roughnessFactor * ( 0.75 + fine * 0.5 ) + grime * 0.3, 0.3, worn ), 0.95, dusty ), 0.05, 1.0 );`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix( mix( metalnessFactor, 1.0, worn ), 0.0, dusty );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${edges ? 'normal = normalize( mix( normal, normalize( vSoft ) * faceDirection, bevel * 0.85 ) );' : ''}
        {
          // The slope in the body's own space, carried to the screen by how that space moves across it.
          vec3 g = lookW.x * vec3( 0.0, lx.yx - 0.5 ) + lookW.y * vec3( ly.x - 0.5, 0.0, ly.y - 0.5 ) + lookW.z * vec3( lz.xy - 0.5, 0.0 );
          g *= lookA.y * ( 1.0 - dusty * 0.6 );
          vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition ), r1 = cross( sy, normal ), r2 = cross( normal, sx );
          float det = dot( sx, r1 );
          float over = length( dFdx( vLook ) ) > 0.0 ? length( sx ) / length( dFdx( vLook ) ) : 1.0;
          normal = normalize( abs( det ) * normal - sign( det ) * over * ( dot( g, dFdx( vLook ) ) * r1 + dot( g, dFdy( vLook ) ) * r2 ) );
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float side = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
          float lift = ( vec4( normal, 0.0 ) * viewMatrix ).y;
          totalEmissiveRadiance += lookRim * pow( side, 3.5 ) * ( 0.25 + 0.75 * smoothstep( -0.3, 0.7, lift ) );
          totalEmissiveRadiance *= 1.0 - 0.6 * grime;
        }`);
  };
  m.customProgramCacheKey = () => `hero-look:${edges}:${sway}:${worldly}`;
  return m;
}

const edgedShapes = new WeakMap();
/**
 * The same shape, knowing its own hard edges: `rim3` is each corner's distance to the triangle's three sides (far away
 * when a side is not a hard edge) and `soft` the normal averaged over every face that meets there.
 */
function edged(source, scale) {
  if (edgedShapes.has(source)) return edgedShapes.get(source);
  const g = source.index ? source.toNonIndexed() : source.clone(), pos = g.attributes.position, n = pos.count;
  const p = Array.from({ length: n }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
  const reach = new THREE.Box3().setFromPoints(p).getSize(new THREE.Vector3()).length() / 1e4 || 1;
  const key = v => `${Math.round(v.x / reach)},${Math.round(v.y / reach)},${Math.round(v.z / reach)}`, keys = p.map(key);
  const faces = [], sums = new Map(), sides = new Map();
  for (let i = 0; i < n; i += 3) {
    const cross = p[i + 1].clone().sub(p[i]).cross(p[i + 2].clone().sub(p[i])), flat = cross.clone().normalize();
    faces.push(flat);
    for (let k = 0; k < 3; k++) {
      const at = keys[i + k], a = keys[i + (k + 1) % 3], b = keys[i + (k + 2) % 3], side = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!sums.has(at)) sums.set(at, new THREE.Vector3());
      sums.get(at).add(flat);
      if (!sides.has(side)) sides.set(side, []);
      sides.get(side).push(i / 3);
    }
  }
  const rim = new Float32Array(n * 3).fill(9), soft = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    const twice = p[i + 1].clone().sub(p[i]).cross(v.copy(p[i + 2]).sub(p[i])).length();
    for (let k = 0; k < 3; k++) {
      const a = i + (k + 1) % 3, b = i + (k + 2) % 3, ka = keys[a], kb = keys[b], near = sides.get(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`);
      const hard = near.length === 2 && faces[near[0]].dot(faces[near[1]]) < 0.9;   // where two paints meet is a seam, not an edge
      if (hard) { rim[(i + k) * 3 + k] = twice / Math.max(1e-9, p[a].distanceTo(p[b])) * scale; rim[a * 3 + k] = rim[b * 3 + k] = 0; }
      v.copy(sums.get(keys[i + k])).normalize().toArray(soft, (i + k) * 3);
    }
  }
  g.setAttribute('rim3', new THREE.BufferAttribute(rim, 3));
  g.setAttribute('soft', new THREE.BufferAttribute(soft, 3));
  edgedShapes.set(source, g);
  return g;
}

/* What each of the suit file's paints is really made of. */
const SUIT = {
  SciFi_Main: { color: 0x1c2534, metalness: 0.5, roughness: 0.36, bump: 0.3, wear: 0.55, bare: 0x8d98a8, grime: 0.35, rim: 0.4 },
  SciFi_MainDark: { color: 0x12161e, metalness: 0, roughness: 0.92, surface: 'cloth', detail: 5, bump: 0.8, grime: 0.3, rim: 0.3 },
  SciFi_Light: { color: 0xffbe48, metalness: 0.85, roughness: 0.3, bump: 0.35, wear: 0.5, bare: 0xffe6ae, grime: 0.4, rim: 0.3, emissive: 0x2c1700 },
  SciFi_Light_Accent: { color: 0xa0101b, metalness: 0.3, roughness: 0.34, bump: 0.3, wear: 0.4, bare: 0xb98a80, grime: 0.35, rim: 0.3, emissive: 0x200204 },
  Grey: { color: 0x2a86a8, metalness: 0.85, roughness: 0.12, bump: 0.06, grime: 0.1, dust: 0, emissive: 0x12a8d8, glow: 0.07, rim: 0.8 }
};
const suits = new Map();

/** Refinish a hero model in place. The built-in stand-in model has none of these paints and is left as it is. */
export function finishSuit(model) {
  const bind = new THREE.Matrix4();
  model.updateWorldMatrix(true, true);
  const whole = model.getWorldScale(new THREE.Vector3()).x;
  model.traverse(o => {
    const spec = o.isMesh && SUIT[o.material?.name];
    if (!spec) return;
    // The file stores its points in small integers: this is how big one of them is on the finished hero.
    const scale = (o.isSkinnedMesh ? bind.multiplyMatrices(o.skeleton.bones[0].matrixWorld, o.skeleton.boneInverses[0]).multiply(o.bindMatrix) : o.matrixWorld).getMaxScaleOnAxis() / whole;
    const key = `${o.material.name}:${scale.toFixed(6)}`;
    if (!suits.has(key)) {
      const m = finish({ ...spec, edges: true });
      m.name = o.material.name;
      m.userData.scale = scale;
      suits.set(key, m);
    }
    o.geometry = edged(o.geometry, scale);
    o.material = suits.get(key);
  });
}
