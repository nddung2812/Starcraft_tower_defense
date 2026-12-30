import * as THREE from 'three';

/*
 * Light, air and colour for the whole battlefield, in one place.
 *
 * Every built-in three.js material that takes part in the scene's fog also takes part in this: the
 * shader chunks are patched below, before any material compiles, and the values travel in shared
 * uniforms. So units, bugs, buildings, rocks and effects need no code of their own, and it works
 * the same in Eco (no post-processing, no shadow maps) and High.
 *
 *  - Global illumination: `bakeWorldLight()` walks the terrain once per map and stores, for every
 *    spot, how much sky it sees, the colour bounced onto it by sunlit rock (and lava), and the
 *    height below which a mountain blocks the sun. Two small textures, no per-frame cost.
 *  - Air: distance haze that glows toward the sun, and a drifting mist that lies in the low ground.
 *  - Colour grade: applied inside the tone mapping, so both quality modes get the same picture.
 *
 * The unit portraits and build-card thumbnails are separate scenes without fog, so `USE_FOG` is
 * also what tells a shader that it is standing on the battlefield.
 */

const SIZE = 256;            // texels a side; the map is stretched over it whatever its size
const TOP = 16;              // tallest height the 8-bit textures can hold, in tiles

const texture = () => {
  const t = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4).fill(0), SIZE, SIZE, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
};
/* Arrays, not bare values: three.js clones a material's uniforms, but only copies the outer array,
 * so these objects stay shared by every material and one write here reaches them all. */
export const WORLD = {
  maps: [texture(), texture()],          // [sky view, sun height, ground height, 0], [bounce rgb, 0]
  params: [
    new THREE.Vector4(1, 1, TOP, 0),     // 1/cols, 1/rows, height scale, on
    new THREE.Vector4(0.3, 0.8, 0.5, 0), // direction to the sun, time
    new THREE.Vector4(1, 1, 1, 0),       // mist colour, mist density
    new THREE.Vector4(1, 1, 1, 0),       // sun glow in the haze, strength
    new THREE.Vector4(1, 1, 0.9, 0),     // bounce strength, occlusion strength, mist falloff, spare
    new THREE.Vector4(0.5, 0.4, 0.3, 0)  // dust colour, amount
  ],
  // shadow tint + saturation, highlight tint + contrast; all zero leaves the picture alone
  grade: [new THREE.Vector4(), new THREE.Vector4()]
};

const NOISE = /* glsl */`
#ifndef WORLD_NOISE
#define WORLD_NOISE
float worldHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float worldNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( worldHash( i ), worldHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( worldHash( i + vec2( 0.0, 1.0 ) ), worldHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
float worldHash3( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
float worldNoise3( vec3 p ) {
  vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( worldHash3( i ), worldHash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( worldHash3( i + vec3( 0, 1, 0 ) ), worldHash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( worldHash3( i + vec3( 0, 0, 1 ) ), worldHash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( worldHash3( i + vec3( 0, 1, 1 ) ), worldHash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
#endif
`;
export const WORLD_NOISE = NOISE;

const patch = (name, find, put) => {
  const chunk = THREE.ShaderChunk[name];
  if (find && !chunk.includes(find)) { console.warn(`[light] three.js chunk ${name} changed; that effect is off.`); return; }
  THREE.ShaderChunk[name] = find ? chunk.replace(find, put) : put;
};

/* ---- vertex: carry the view position, so a fragment can find where in the world it is ---- */
patch('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
patch('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogView = mvPosition.xyz;');

/* ---- fragment: lookups shared by the light and the air ---- */
patch('fog_pars_fragment', 'varying float vFogDepth;', `varying float vFogDepth;
  varying vec3 vFogView;
  uniform sampler2D worldMaps[ 2 ];
  uniform vec4 worldParams[ 6 ];
  ${NOISE}
  vec3 worldPoint() { return cameraPosition + vFogView * mat3( viewMatrix ); }
  // x: sky seen from the ground here, y: 0 in a mountain's shadow, 1 in the sun, z: ground height
  vec3 worldLight( vec3 p ) {
    if ( worldParams[ 0 ].w < 0.5 ) return vec3( 1.0, 1.0, 0.0 );
    vec4 m = texture2D( worldMaps[ 0 ], p.xz * worldParams[ 0 ].xy );
    float lit = smoothstep( -0.28, 0.32, p.y - m.g * worldParams[ 0 ].z + 2.0 );
    float lift = smoothstep( 0.4, 3.5, p.y - m.b * worldParams[ 0 ].z );
    // past the map edge nothing was baked: open sky, full sun
    vec2 over = abs( p.xz * worldParams[ 0 ].xy - 0.5 ) - 0.5;
    float outside = smoothstep( 0.0, 0.02, max( over.x, over.y ) );
    return vec3( mix( mix( m.r, 1.0, lift ), 1.0, outside ), mix( lit, 1.0, outside ), m.b * worldParams[ 0 ].z );
  }`);

/* Sun shade. Only the sun casts shadows, so three.js always sorts it first among directional lights. */
patch('lights_fragment_begin', 'IncidentLight directLight;', `IncidentLight directLight;
#ifdef USE_FOG
  vec3 worldAt = worldPoint();
  vec3 worldLit = worldLight( worldAt );
#endif`);
patch('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
    #if defined( USE_FOG ) && ( UNROLLED_LOOP_INDEX == 0 )
      directLight.color *= worldLit.y;
    #endif`);
/* Sky light that the canyon walls hide, and sunlight the walls and floor throw back. */
patch('aomap_fragment', null, THREE.ShaderChunk.aomap_fragment + `
#if defined( USE_FOG ) && defined( STANDARD )
  float worldSky = mix( 1.0, worldLit.x, worldParams[ 4 ].y );
  reflectedLight.indirectDiffuse *= worldSky;
  reflectedLight.indirectSpecular *= mix( worldSky, 1.0, 0.25 );
  if ( worldParams[ 0 ].w > 0.5 ) {
    vec3 bounced = texture2D( worldMaps[ 1 ], worldAt.xz * worldParams[ 0 ].xy ).rgb;
    float near = 1.0 - smoothstep( 1.5, 6.0, worldAt.y - worldLit.z );
    reflectedLight.indirectDiffuse += bounced * bounced * 4.0 * worldParams[ 4 ].x * near * material.diffuseColor;
  }
#endif`);

/* ---- air: mixed in before tone mapping, so Eco and High agree on what the haze looks like ---- */
const AIR = /* glsl */`
#ifdef USE_FOG
{
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  vec3 airAt = worldPoint();
  float toSun = max( 0.0, dot( normalize( airAt - cameraPosition ), worldParams[ 1 ].xyz ) );
  vec3 air = fogColor + worldParams[ 3 ].rgb * worldParams[ 3 ].w * toSun * toSun * toSun;
  if ( worldParams[ 2 ].w > 0.0 ) {
    vec2 drift = vec2( worldParams[ 1 ].w * 0.22, worldParams[ 1 ].w * 0.09 );
    float bank = worldNoise( airAt.xz * 0.11 + drift * 0.5 ) * 0.65 + worldNoise( airAt.xz * 0.34 - drift ) * 0.35;
    float mist = worldParams[ 2 ].w * smoothstep( 0.42, 0.85, bank ) * exp( - max( airAt.y, 0.0 ) * worldParams[ 4 ].z ) * smoothstep( 5.0, 20.0, vFogDepth );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, worldParams[ 2 ].rgb, mist );
  }
  gl_FragColor.rgb = mix( gl_FragColor.rgb, air, fogFactor );
}
#endif
`;
patch('tonemapping_fragment', null, AIR + THREE.ShaderChunk.tonemapping_fragment);
patch('fog_fragment', null, '');

/* ---- colour grade ---- */
export const GRADE_GLSL = /* glsl */`
uniform vec4 worldGrade[ 2 ];
vec3 gradeColor( vec3 c ) {
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( vec3( l ), c, 1.0 + worldGrade[ 0 ].w );
  c = mix( c, c * c * ( 3.0 - 2.0 * c ), worldGrade[ 1 ].w );
  // cool, coloured shadows against warm highlights
  c += worldGrade[ 0 ].rgb * ( 1.0 - l ) * ( 1.0 - l ) * 0.35 + worldGrade[ 1 ].rgb * l * ( 1.0 - l ) * 1.4;
  return clamp( c, 0.0, 1.0 );
}
`;
patch('tonemapping_pars_fragment', 'vec3 ACESFilmicToneMapping( vec3 color ) {', GRADE_GLSL + 'vec3 ACESFilmicToneMapping( vec3 color ) {');
patch('tonemapping_pars_fragment', 'color = ACESOutputMat * color;\n\treturn saturate( color );', 'color = ACESOutputMat * color;\n\treturn gradeColor( saturate( color ) );');

for (const lib of Object.values(THREE.ShaderLib)) {
  if (!lib.uniforms) continue;
  lib.uniforms.worldGrade = { value: WORLD.grade };
  if (!lib.uniforms.fogColor) continue;
  lib.uniforms.worldMaps = { value: WORLD.maps };
  lib.uniforms.worldParams = { value: WORLD.params };
}

/* ------------------------------------------------------------------ */
/*  The bake                                                            */
/* ------------------------------------------------------------------ */

const STEPS = [0.45, 0.95, 1.6, 2.5, 3.8, 5.6, 8];
const DIRS = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4 + 0.2), Math.sin(i * Math.PI / 4 + 0.2)]);

/**
 * One bounce of light over a finished terrain.
 *   heightAt(x, z), cols, rows   the terrain
 *   albedo(x, z, height, out)    linear colour of the surface there
 *   sun                          direction to the sun; sunColor its linear colour (0-1)
 *   occluders                    [{ x, z, r, h }] big things standing on the terrain
 *   glows                        [{ x, z, r, color: [r, g, b] }] lakes that give off light
 */
export function bakeWorldLight({ heightAt, cols, rows, albedo, sun, sunColor, occluders = [], glows = [] }) {
  const n = SIZE, sx = cols / n, sz = rows / n;
  const H = new Float32Array(n * n), T = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = heightAt((i + 0.5) * sx, (j + 0.5) * sz);
  T.set(H);
  for (const o of occluders) {
    const i0 = Math.max(0, Math.floor((o.x - o.r) / sx)), i1 = Math.min(n - 1, Math.ceil((o.x + o.r) / sx));
    const j0 = Math.max(0, Math.floor((o.z - o.r) / sz)), j1 = Math.min(n - 1, Math.ceil((o.z + o.r) / sz));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot((i + 0.5) * sx - o.x, (j + 0.5) * sz - o.z) / o.r;
      if (d < 1) T[j * n + i] = Math.max(T[j * n + i], H[j * n + i] + o.h * (1 - d * d));
    }
  }
  const at = (field, x, z) => {
    const i = Math.floor(x / sx), j = Math.floor(z / sz);
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : field[j * n + i];
  };

  // Height of the shadow edge above every texel: walk toward the sun, remember the highest blocker.
  const flat = Math.hypot(sun.x, sun.z) || 1e-6, ux = sun.x / flat, uz = sun.z / flat, rise = sun.y / flat;
  const reach = Math.min(18, 9 / Math.max(0.2, rise)), stride = Math.max(0.3, Math.max(sx, sz));
  const S = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * sx, z = (j + 0.5) * sz;
    let top = -2;
    for (let t = stride; t < reach; t += stride) {
      const h = at(T, x + ux * t, z + uz * t) - t * rise;
      if (h > top) top = h;
    }
    S[j * n + i] = top;
  }

  const a = WORLD.maps[0].image.data, b = WORLD.maps[1].image.data;
  const hit = [0, 0, 0], here = [0, 0, 0];
  // Every texel's own sunlit colour once, so the gather below only reads it.
  const lit = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, h = H[k];
    const sunny = Math.max(0, Math.min(1, (h - S[k] + 0.25) / 0.5)) * 0.92 + 0.08;
    albedo((i + 0.5) * sx, (j + 0.5) * sz, h, here);
    for (let c = 0; c < 3; c++) lit[k * 3 + c] = here[c] * sunny * sunColor[c];
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, h = H[k], x = (i + 0.5) * sx, z = (j + 0.5) * sz;
    let sky = 0, r = 0, g = 0, bl = 0;
    for (const [dx, dz] of DIRS) {
      let steep = 0, from = -1, low = -1;
      for (const s of STEPS) {
        const qi = Math.floor((x + dx * s) / sx), qj = Math.floor((z + dz * s) / sz);
        if (qi < 0 || qj < 0 || qi >= n || qj >= n) break;
        const q = qj * n + qi, up = (H[q] - h) / s;
        if (up > steep) { steep = up; from = q; }
        else if (low < 0 && up < -0.35) low = q;
      }
      const block = steep * steep / (1 + steep * steep);      // sin² of the horizon angle
      sky += 1 - block;
      hit[0] = hit[1] = hit[2] = 0;
      if (from >= 0) for (let c = 0; c < 3; c++) hit[c] += lit[from * 3 + c] * block;
      if (low >= 0) for (let c = 0; c < 3; c++) hit[c] += lit[low * 3 + c] * 0.22;
      r += hit[0]; g += hit[1]; bl += hit[2];
    }
    sky /= DIRS.length; r /= DIRS.length; g /= DIRS.length; bl /= DIRS.length;
    for (const w of glows) {
      const d = Math.hypot(x - w.x, z - w.z) - w.r;
      if (d > 5) continue;
      const f = 0.32 * (1 - Math.max(0, d) / 5) ** 2;
      r += w.color[0] * f; g += w.color[1] * f; bl += w.color[2] * f;
    }
    const o = k * 4, enc = (v) => Math.min(255, Math.sqrt(Math.max(0, v) / 4) * 255);
    a[o] = sky * 255; a[o + 1] = Math.min(255, (S[k] + 2) / TOP * 255); a[o + 2] = Math.min(255, h / TOP * 255); a[o + 3] = 255;
    b[o] = enc(r); b[o + 1] = enc(g); b[o + 2] = enc(bl); b[o + 3] = 255;
  }
  WORLD.maps[0].needsUpdate = WORLD.maps[1].needsUpdate = true;
  WORLD.params[0].set(1 / cols, 1 / rows, TOP, 1);
  WORLD.params[1].x = sun.x; WORLD.params[1].y = sun.y; WORLD.params[1].z = sun.z;
}

/** Colour grade, mist and dust for an environment at a time of day. All colours are THREE.Color. */
export function setWorldAir({ mist, mistDensity, glow, glowPower, dust, dustAmount, shadow, light, sat, contrast }) {
  const p = WORLD.params;
  p[2].set(mist.r, mist.g, mist.b, mistDensity);
  p[3].set(glow.r, glow.g, glow.b, glowPower);
  p[5].set(dust.r, dust.g, dust.b, dustAmount);
  WORLD.grade[0].set(shadow.r, shadow.g, shadow.b, sat);
  WORLD.grade[1].set(light.r, light.g, light.b, contrast);
}
export function setWorldTime(t) { WORLD.params[1].w = t; }
