import * as THREE from 'three';
import { BIOMES } from './biomes.js';
import { setWorldAir, WORLD } from './worldlight.js';

/*
 * Sky, horizon and time of day.
 *
 * The map used to sit in a flat dark void. This adds a gradient sky, two rows of far ridges and
 * a haze colour that the scene fog shares, so the canyon fades into distance instead of black. The
 * haze, the mist and the colour grade belong to the environment (biomes.js), lit by the time of day,
 * and it turns the clock every three rounds: afternoon, dusk, night, dawn, then round again.
 * Light strength barely changes between phases (units must stay readable); the colour does.
 *
 * Everything here is a backdrop: it is drawn first, never writes depth, follows the camera and
 * takes no part in picking, shadows or the map's own bounds.
 */
export const PHASES = [
  { id: 'afternoon', name: 'Afternoon',
    zenith: 0x3f6a9c, horizon: 0xc4bfae,
    sun: 0xffe0b4, sunPower: 2.2, sky: 0xa5c7e8, ground: 0x3a2a1c, skyPower: 0.42, ambient: 0x2e3c4c, at: [-13, 15, 6], air: 0xfff4e4, airPower: 0.5, mist: 0.34, rim: 0x6ab6ff },
  { id: 'dusk', name: 'Dusk',
    zenith: 0x3a3560, horizon: 0xd8794c,
    sun: 0xffc498, sunPower: 2.25, sky: 0xc2b4b0, ground: 0x3a2a20, skyPower: 0.56, ambient: 0x342f3a, at: [-15, 9, 5], air: 0xffa878, airPower: 0.42, mist: 0.4, rim: 0x7a8cff },
  { id: 'night', name: 'Night',
    zenith: 0x060d1c, horizon: 0x24406e,
    sun: 0xa9c6ff, sunPower: 1.85, sky: 0x6f8fc4, ground: 0x181c2a, skyPower: 0.62, ambient: 0x2a3650, at: [9, 15, 9], air: 0x3a5a94, airPower: 0.2, mist: 0.36, rim: 0x54d0ff },
  { id: 'dawn', name: 'Dawn',
    zenith: 0x4a5a8c, horizon: 0xf0a688,
    sun: 0xffdcc6, sunPower: 2.05, sky: 0xd2bac8, ground: 0x30262a, skyPower: 0.44, ambient: 0x34343f, at: [15, 10, 6], air: 0xffd2c2, airPower: 0.46, mist: 0.5, rim: 0x7fc0ff }
];
const ROUNDS_PER_PHASE = 3;
const DOME = 140;            // inside the camera's 200-unit far plane wherever it stands

export function phaseFor(level) {
  return PHASES[Math.floor((Math.max(1, level) - 1) / ROUNDS_PER_PHASE) % PHASES.length];
}

const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/** A ragged silhouette all the way round the camera: far mountains, cheap. */
function ridgeGeometry(radius, low, high, seed) {
  const steps = 72, points = [];
  let n = seed;
  const rand = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  const heights = Array.from({ length: steps }, () => low + (high - low) * rand() ** 1.6);
  // soften single spikes into ranges
  const smooth = heights.map((h, i) => (heights[(i + steps - 1) % steps] + h * 2 + heights[(i + 1) % steps]) / 4);
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2, a1 = ((i + 1) / steps) * Math.PI * 2;
    const x0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius, x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    const h0 = smooth[i], h1 = smooth[(i + 1) % steps];
    points.push(x0, -40, z0, x1, -40, z1, x1, h1, z1, x0, -40, z0, x1, h1, z1, x0, h0, z0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return geo;
}

export function installAtmosphere(game, stage) {
  const backdrop = new THREE.Group();
  backdrop.name = 'atmosphere';
  const paint = { fog: false, depthWrite: false, depthTest: false };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME, 24, 12),
    new THREE.MeshBasicMaterial({ ...paint, vertexColors: true, side: THREE.BackSide }));
  dome.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(dome.geometry.attributes.position.count * 3), 3));
  const far = new THREE.Mesh(ridgeGeometry(128, 5, 26, 7), new THREE.MeshBasicMaterial({ ...paint, side: THREE.DoubleSide }));
  const near = new THREE.Mesh(ridgeGeometry(116, 3, 15, 31), new THREE.MeshBasicMaterial({ ...paint, side: THREE.DoubleSide }));
  [dome, far, near].forEach((m, i) => { m.renderOrder = -100 + i; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; });
  backdrop.add(dome, far, near);
  // Drawn first each frame, so this is where the whole backdrop is slid under the camera.
  dome.onBeforeRender = (renderer, scene, camera) => {
    backdrop.position.set(camera.position.x, 0, camera.position.z);
    dome.position.y = camera.position.y;
    backdrop.updateMatrixWorld(true);
  };
  stage.scene.add(backdrop);

  const lights = {
    sky: stage.scene.children.find((o) => o.isHemisphereLight),
    ambient: stage.scene.children.find((o) => o.isAmbientLight),
    sun: stage.sun,
    rim: stage.scene.children.find((o) => o.isDirectionalLight && o !== stage.sun)
  };

  const weather = installWeather(stage);
  const state = { weather, phase: null, level: 0, backdrop, lights };
  function apply(level = game.level) {
    const p = phaseFor(level);
    state.level = level;
    const biome = game.biome || BIOMES.highland;
    if (state.phase === p && state.biome === biome) return p;
    const moved = state.phase !== p;
    state.phase = p; state.biome = biome;
    // The environment's air, lit by the hour.
    const air = new THREE.Color(p.air), haze = new THREE.Color(biome.haze).multiply(air).multiplyScalar(p.airPower);
    const horizon = new THREE.Color(p.horizon).lerp(new THREE.Color(biome.haze).multiply(air), 0.35);
    // sky: zenith down to the horizon band, then straight into the haze the fog uses
    const pos = dome.geometry.attributes.position, col = dome.geometry.attributes.color;
    const low = mix(horizon, haze, 0.55);
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i) / DOME;
      const c = h >= 0 ? mix(horizon, p.zenith, Math.sqrt(Math.min(1, h / 0.55)))
        : low.clone().lerp(haze, Math.min(1, -h / 0.1));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    far.material.color.copy(mix(haze, horizon, 0.42));
    near.material.color.copy(mix(haze, horizon, 0.2));
    if (stage.scene.background?.isColor) stage.scene.background.copy(haze);
    stage.scene.fog?.color.copy(haze);
    if (lights.sky) { lights.sky.color.set(p.sky); lights.sky.groundColor.copy(mix(p.ground, biome.bounce, 0.7)); lights.sky.intensity = p.skyPower; }
    lights.ambient?.color.set(p.ambient);
    if (lights.sun) { lights.sun.color.set(p.sun); lights.sun.intensity = p.sunPower; }
    lights.rim?.color.set(p.rim);
    const c = (v) => new THREE.Color(v);
    setWorldAir({
      mist: haze.clone().lerp(horizon, 0.35), mistDensity: p.mist, glow: c(p.sun), glowPower: 0.28, dust: c(biome.dust), dustAmount: 0.55,
      shadow: c(biome.grade.shadow), light: c(biome.grade.light), sat: biome.grade.sat, contrast: biome.grade.contrast
    });
    stage.setSun(...p.at);
    stage.setEnvironment({ zenith: p.zenith, horizon, floor: c(biome.bounce).multiply(c(p.sun)).multiplyScalar(0.7), sun: p.sun });
    if (moved) game.relight?.();
    weather.set(biome.weather);
    return p;
  }
  state.apply = apply;
  apply();
  game.on('change', () => { if (game.level !== state.level || game.biome !== state.biome) apply(); });
  return state;
}

/*
 * What drifts through the air: snow, ash and embers, dust, spores, pollen. One draw call of points
 * in a box that follows the camera; each point's path is worked out in the shader from the time, so
 * nothing is simulated. Off when the player asks for reduced motion.
 */
const DRIFT = {   // fall, sideways drift, sway, size, how bright
  snow: [1.1, 0.5, 0.5, 0.055, 0.85], ember: [-0.7, 0.35, 0.7, 0.05, 1.6], dust: [0.05, 1.5, 0.3, 0.05, 0.35],
  spore: [-0.12, 0.2, 0.8, 0.06, 0.7], pollen: [0.06, 0.3, 0.7, 0.035, 0.6]
};
function installWeather(stage) {
  const max = 420, seeds = new Float32Array(max * 3);
  let s = 11; for (let i = 0; i < seeds.length; i++) { s = (s * 16807) % 2147483647; seeds[i] = s / 2147483647; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const u = { params: { value: WORLD.params }, center: { value: stage.focus }, drift: { value: new THREE.Vector4() }, look: { value: new THREE.Vector4() }, px: { value: 800 } };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false,
    vertexShader: `uniform vec4 params[ 6 ], drift; uniform vec3 center; uniform float px; varying float show;
      void main() {
        float t = params[ 1 ].w; vec3 box = vec3( 44.0, 13.0, 44.0 );
        vec3 p = position * box;
        p.y -= t * drift.x * ( 0.6 + position.z * 0.8 );
        p.x += t * drift.y + sin( t * 0.9 + position.y * 40.0 ) * drift.z;
        p.z += t * drift.y * 0.4 + cos( t * 0.7 + position.x * 40.0 ) * drift.z;
        p.xz = mod( p.xz - center.xz, box.xz ) + center.xz - box.xz * 0.5; p.y = mod( p.y, box.y );
        show = smoothstep( 0.0, 1.0, p.y ) * smoothstep( 13.0, 10.0, p.y );
        vec4 v = viewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * v; gl_PointSize = clamp( drift.w * px / - v.z, 1.0, 9.0 );
      }`,
    fragmentShader: `uniform vec4 look; varying float show;
      void main() { float d = length( gl_PointCoord - 0.5 ); gl_FragColor = vec4( look.rgb, smoothstep( 0.5, 0.1, d ) * show * min( 1.0, look.w ) );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  points.name = 'weather'; points.frustumCulled = false; points.renderOrder = 5;
  points.onBeforeRender = (renderer, scene, camera) => { u.px.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)); };
  stage.scene.add(points);
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return { points, set(w) {
    const d = DRIFT[w?.kind];
    points.visible = !!d && !still;
    if (!d) return;
    const c = new THREE.Color(w.color).multiplyScalar(Math.max(1, d[4]));
    geo.setDrawRange(0, Math.min(max, w.count));
    u.drift.value.set(d[0], d[1], d[2], d[3]); u.look.value.set(c.r, c.g, c.b, d[4]);
  } };
}
