import * as THREE from 'three';
import { WORLD_NOISE } from './worldlight.js';

/*
 * What units, bugs and buildings are made of. The models have flat colours and mostly no texture
 * coordinates, so everything is worked out in the shader from each point's place on the model at
 * rest, which stays put however the unit moves:
 *
 *   armor   painted plate: paint worn to bare metal along the edges, scratches, grime, dents
 *   steel   the same without paint to lose
 *   chitin  wet shell: no metal in it, pores and cell walls, a hard gloss broken by dull patches
 *   soft    cloth, skin, rubber: no metal, no scratches, just a broken-up tone
 *
 * On the battlefield everything also picks up the environment's dust from the ground up. A rim of
 * team colour is brightest on edges that face up, where a sky light would catch them. All of it
 * fades out with distance, before it could shimmer. The hero has a richer finish of its own.
 */
const LOOKS = {
  armor: { chips: 0.85, grime: 0.45, bump: 0.0045, streaks: 1, dust: 0.75 },
  steel: { chips: 0.5, grime: 0.5, bump: 0.004, streaks: 1, dust: 0.75 },
  chitin: { chips: 0, grime: 0.42, bump: 0.011, streaks: 0, dust: 0.5 },
  soft: { chips: 0, grime: 0.35, bump: 0.004, streaks: 0, dust: 0.8 }
};
const f = (n) => n.toFixed(4);

/**
 * Give a standard material one of the looks above.
 *   scale  size of one unit of the geometry, in tiles (files store their points at any size)
 *   rim    THREE.Color of the rim light, already multiplied by its strength, or null
 *   edges  the geometry went through `withEdges()`: hard edges get a bevel that catches the light
 */
export function worn(material, look = 'armor', { scale = 1, rim = null, edges = false } = {}) {
  const L = LOOKS[look], chitin = look === 'chitin';
  const hook = (shader) => {
    shader.uniforms.wearScale = { value: scale };
    if (rim) shader.uniforms.rimColor = { value: rim };
    shader.vertexShader = `varying vec3 vWear; uniform float wearScale;
      ${edges ? 'attribute vec3 edgeAt, edgeNormal; varying vec3 vEdgeAt, vEdgeNormal;' : ''}
      ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vWear = position * wearScale; ${edges ? 'vEdgeAt = edgeAt * wearScale;' : ''}`);
    if (edges) shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
        vec3 bevelled = edgeNormal;
        #ifdef USE_SKINNING
          bevelled = ( skinMatrix * vec4( bevelled, 0.0 ) ).xyz;
        #endif
        vEdgeNormal = normalMatrix * bevelled;`);
    shader.fragmentShader = `varying vec3 vWear; ${rim ? 'uniform vec3 rimColor;' : ''}
      ${edges ? 'varying vec3 vEdgeAt, vEdgeNormal;' : ''}
      ${WORLD_NOISE}
      ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wearStep = length( fwidth( vWear ) ), wearNear = 1.0 - smoothstep( 0.02, 0.075, wearStep );
        // turned off the model's own axes, or the noise lines up with flat panels and looks like pixels
        vec3 wearAt = mat3( 0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6 ) * vWear;
        float wearBig = worldNoise3( wearAt * 4.1 + 3.0 ) * 0.68 + worldNoise3( wearAt.zxy * 9.7 ) * 0.32;
        float wearFine = mix( 0.5, worldNoise3( wearAt * 27.0 ) * 0.6 + worldNoise3( wearAt.yzx * 61.0 ) * 0.4, wearNear );
        float grime = smoothstep( 0.4, 0.78, wearBig * 0.62 + wearFine * 0.38 ) * ${f(L.grime)};
        float chips = 0.0, dusty = 0.0, bevel = 0.0;
        ${chitin ? `// darker, less even shell than a flat purple
        diffuseColor.rgb = mix( vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), diffuseColor.rgb, 0.86 ) * ( 0.78 + wearBig * 0.5 );` : ''}
        diffuseColor.rgb *= 1.0 - grime;
        ${edges ? `float edge = min( vEdgeAt.x, min( vEdgeAt.y, vEdgeAt.z ) );
        bevel = 1.0 - smoothstep( 0.0, max( 0.016, wearStep * 1.2 ), edge );
        chips = ( 1.0 - smoothstep( 0.0, 0.026, edge ) ) * smoothstep( 0.4, 0.6, wearFine * 0.7 + wearBig * 0.35 );`
        : L.chips ? `#ifndef FLAT_SHADED
        // a rounded edge is where the surface turns fast
        chips = smoothstep( 9.0, 24.0, length( fwidth( normalize( vNormal ) ) ) / max( wearStep, 1e-4 ) ) * smoothstep( 0.42, 0.62, wearFine * 0.7 + wearBig * 0.35 );
        #endif` : ''}
        chips *= ${f(L.chips)};
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.56, 0.58, 0.6 ), chips );
        #ifdef USE_FOG
          float wearUp = worldPoint().y - worldLight( worldPoint() ).z;
          dusty = worldParams[ 5 ].w * ${f(L.dust)} * ( 1.0 - smoothstep( 0.0, 0.42, wearUp + ( wearBig - 0.4 ) * 0.34 ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, worldParams[ 5 ].rgb * 0.62, dusty );
        #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp( mix( mix( roughnessFactor * ( 0.72 + wearFine * 0.55 ) + grime * 0.45, 0.32, chips ), 0.95, dusty ), 0.08, 1.0 );`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix( mix( metalnessFactor, 1.0, chips ), 0.0, dusty );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${edges ? 'normal = normalize( mix( normal, normalize( vEdgeNormal ) * faceDirection, bevel * 0.8 ) );' : ''}
        if ( wearNear > 0.0 ) {
          float bumpH = wearFine * ${chitin ? '0.5' : '0.7'};
          ${chitin ? 'bumpH += abs( worldNoise3( vWear * 13.0 + 7.0 ) - 0.5 ) * 1.6;' : ''}
          ${L.streaks ? 'bumpH -= smoothstep( 0.8, 0.86, worldNoise3( vWear * vec3( 7.0, 83.0, 7.0 ) + vWear.zxy * 17.0 ) ) * smoothstep( 0.5, 0.7, wearBig ) * 0.7;' : ''}
          vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition ), r1 = cross( sy, normal ), r2 = cross( normal, sx );
          float det = dot( sx, r1 ) * faceDirection;
          normal = normalize( abs( det ) * normal - sign( det ) * wearNear * ${f(L.bump)} * ( 1.0 - dusty ) * ( dFdx( bumpH ) * r1 + dFdy( bumpH ) * r2 ) );
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${rim ? `{ float away = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
          float lift = ( vec4( normal, 0.0 ) * viewMatrix ).y;
          totalEmissiveRadiance += rimColor * pow( away, 3.0 ) * ( 0.3 + 1.1 * smoothstep( -0.2, 0.8, lift ) ); }` : ''}`);
  };
  hook.worn = true;
  material.onBeforeCompile = hook;
  material.customProgramCacheKey = () => `worn:${look}:${!!rim}:${edges}`;
  return material;
}

/** A finish for every plain material in a model that has none yet. Shared materials are done once. */
export function wornModel(root, look = 'armor') {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m.isMeshStandardMaterial || m.transparent || m.onBeforeCompile.worn || m.emissiveIntensity > 1) continue;
      worn(m, look);
    }
  });
  return root;
}

const edged = new WeakMap();
/**
 * The same shape, knowing its own hard edges: `edgeAt` is each corner's distance to the triangle's
 * three sides (far away for a side that is not a hard edge), and `edgeNormal` the direction halfway
 * between the faces that meet there. The shader rounds the edge from these; no triangles are added.
 */
export function withEdges(source) {
  if (edged.has(source)) return edged.get(source);
  const g = source.index ? source.toNonIndexed() : source.clone(), pos = g.attributes.position, n = pos.count;
  const p = Array.from({ length: n }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
  const grain = new THREE.Box3().setFromPoints(p).getSize(new THREE.Vector3()).length() / 1e4 || 1;
  const keys = p.map((v) => `${Math.round(v.x / grain)},${Math.round(v.y / grain)},${Math.round(v.z / grain)}`);
  const link = (a, b) => (a < b ? a + '|' + b : b + '|' + a), faces = [], sums = new Map(), sides = new Map();
  for (let i = 0; i < n; i += 3) {
    const flat = p[i + 1].clone().sub(p[i]).cross(p[i + 2].clone().sub(p[i])).normalize();
    faces.push(flat);
    for (let k = 0; k < 3; k++) {
      const at = keys[i + k], side = link(keys[i + (k + 1) % 3], keys[i + (k + 2) % 3]);
      if (!sums.has(at)) sums.set(at, new THREE.Vector3());
      sums.get(at).add(flat);
      if (!sides.has(side)) sides.set(side, []);
      sides.get(side).push(i / 3);
    }
  }
  const far = 1e3 * grain * 1e4, at = new Float32Array(n * 3).fill(far), soft = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    const twice = p[i + 1].clone().sub(p[i]).cross(v.copy(p[i + 2]).sub(p[i])).length();
    for (let k = 0; k < 3; k++) {
      const a = i + (k + 1) % 3, b = i + (k + 2) % 3, near = sides.get(link(keys[a], keys[b]));
      if (near.length !== 2 || faces[near[0]].dot(faces[near[1]]) < 0.8) {
        at[(i + k) * 3 + k] = twice / Math.max(1e-9, p[a].distanceTo(p[b]));
        at[a * 3 + k] = at[b * 3 + k] = 0;
      }
      v.copy(sums.get(keys[i + k])).normalize().toArray(soft, (i + k) * 3);
    }
  }
  g.setAttribute('edgeAt', new THREE.BufferAttribute(at, 3));
  g.setAttribute('edgeNormal', new THREE.BufferAttribute(soft, 3));
  edged.set(source, g);
  return g;
}
