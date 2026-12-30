import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { MODEL_FILES } from './config.js';
import { worn, withEdges } from './wear.js';
import { buildBattlecruiser, buildMarine, buildGoliath, buildTank, buildScv, buildBunker, buildBug, buildFalcon, buildSkyhunter, buildScorcher, buildDeadeye, buildMender, buildPack } from './models.js';

/*
 * Every unit model comes from makeModel(). If a .glb for that unit was found in
 * assets/models/ it is used (scaled, turned to face +X, animated); otherwise the
 * built-in procedural model is. Either way the result exposes the same handles
 * the game animates: userData.torso, userData.weapon (+ muzzle), and, for files,
 * userData.anim(state, dt).
 */

const PROCEDURAL = {
  ultralisk: () => buildBug('ultralisk'),
  maw: () => buildBug('maw'),
  cruiser: (tier) => buildBattlecruiser(tier),
  falcon: (tier) => buildFalcon(tier),
  skyhunter: () => buildSkyhunter(),
  broodray: () => buildSkyhunter(true),
  marine: (tier) => buildMarine(tier),
  scorcher: (tier) => buildScorcher(tier),
  deadeye: (tier) => buildDeadeye(tier),
  mender: (tier) => buildMender(tier),
  goliath: (tier) => buildGoliath(tier),
  tank: () => buildTank(),
  scv: () => buildScv(),
  bunker: () => buildBunker(),
  zergling: () => buildBug('zergling'),
  warrior: () => buildBug('warrior'),
  hopper: () => buildBug('hopper'),
  tanker: () => buildBug('tanker'),
  needler: () => buildBug('needler'),
  // bosses without a file of their own are an oversized Brute, as they always were
  warden: () => buildBug('warrior'),
  breacher: () => buildBug('warrior'),
  queen: () => buildBug('warrior'),
  eater: () => buildBug('warrior')
};

/* Team-colour rim light: blue edges on our side, violet on the swarm. Bunkers mutate their own paint, so they are left alone. */
const RIM = {
  ultralisk: [0xc06bff, 0.25], maw: [0xc06bff, 0.28],
  cruiser: [0xffbd69, 0.25],
  broodray: [0x86d94a, 0.3],
  falcon: [0x71e7e0, 0.35], skyhunter: [0xc06bff, 0.3],
  scorcher: [0xffb070, 0.3], deadeye: [0xc9a8ff, 0.34], mender: [0x7dffb0, 0.3],
  marine: [0x5ad7ff, 0.32], goliath: [0x5ad7ff, 0.32], tank: [0x5ad7ff, 0.3], scv: [0x5ad7ff, 0.28],
  zergling: [0xc06bff, 0.3], warrior: [0xc06bff, 0.3], hopper: [0xc06bff, 0.3], tanker: [0xc06bff, 0.3],
  needler: [0xc06bff, 0.3],
  warden: [0xc06bff, 0.3], breacher: [0xff7a4a, 0.3], queen: [0xff5a8a, 0.34], eater: [0xff8a3a, 0.36]
};

/** An optional layer adds its own creature here, with its team-colour rim light. */
export function registerModel(kind, build, rim) {
  PROCEDURAL[kind] = build;
  if (rim) RIM[kind] = rim;
}

const loaded = {};
/* Clip names to look for, best match first. */
const clipRe = {
  idle: [/^idle/i, /idle/i, /stand/i, /breath/i],
  walk: [/^walk(ing)?$/i, /walk(?!.*jump)/i, /^run(ning)?$/i, /run/i, /move|drive|locomot|forward/i],
  shoot: [/shoot/i, /fire/i, /aim/i, /attack/i],
  attack: [/attack/i, /bite/i, /slash/i, /hit/i, /shoot/i],
  death: [/^death$/i, /death/i, /die|dying|dead/i]
};

/** Which files loaded, by kind. */
export function loadedModels() { return Object.keys(loaded); }

/**
 * Probe assets/models/ for every file in MODEL_FILES and load the ones that exist.
 * Missing files are normal (the built-in model is used), so they are skipped quietly.
 */
export async function loadModels({ timeoutMs = 15000 } = {}) {
  const loader = new GLTFLoader();
  const files = new Map();     // several kinds can share one file (the infantry do)
  const fetchFile = (file) => {
    if (!files.has(file)) {
      files.set(file, fetch(file, { method: 'HEAD', cache: 'no-cache' })
        .then((head) => (head.ok ? loader.loadAsync(file) : null)));
    }
    return files.get(file);
  };
  const jobs = Object.entries(MODEL_FILES).map(async ([kind, spec]) => {
    try {
      const gltf = await fetchFile(spec.file);
      if (!gltf) return;
      loaded[kind] = prepare(gltf, spec);
      console.info(`[models] ${kind}: using ${spec.file}${gltf.animations.length ? ` (${gltf.animations.map((a) => a.name).join(', ')})` : ''}`);
    } catch (err) {
      console.warn(`[models] ${kind}: could not load ${spec.file}, keeping the built-in model.`, err);
    }
  });
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, timeoutMs))]);
  return loadedModels();
}

const re = (pattern) => (pattern ? new RegExp(pattern) : null);

/** This kind's own copy of the file: unwanted parts removed, materials repainted in its colours. */
function dress(scene, spec) {
  const src = cloneSkinned(scene);
  const hide = re(spec.hide);
  if (hide) {
    const gone = [];
    src.traverse((o) => { if (hide.test(o.name)) gone.push(o); });
    for (const o of gone) o.removeFromParent();
  }
  if (spec.tint || spec.glow) {
    const painted = new Map(), tint = spec.tint || {}, glow = spec.glow || {};
    const paint = (m) => {
      if (!(m.name in tint) && !(m.name in glow)) return m;
      if (!painted.has(m)) {
        const c = m.clone();
        if (m.name in tint) c.color.set(tint[m.name]);
        // lit from within (eyes, a throat): it stays bright in shadow and at night
        if (m.name in glow) { c.emissive.set(glow[m.name]); c.emissiveIntensity = spec.glowPower ?? 1.6; }
        painted.set(m, c);
      }
      return painted.get(m);
    };
    src.traverse((o) => {
      if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(paint) : paint(o.material);
    });
  }
  return src;
}

/** Work out once how to scale and seat a loaded model so it matches the game's footprint. */
function prepare(gltf, spec) {
  const src = dress(gltf.scene, spec);
  const probe = new THREE.Group();
  probe.rotation.y = spec.yaw ?? Math.PI / 2; // glTF faces +Z, the game faces +X
  probe.add(src);
  probe.updateMatrixWorld(true);
  // seat on the body alone when asked, so a long gun does not pull the unit off its tile
  const seat = re(spec.seat);
  const box = new THREE.Box3();
  if (seat) src.traverse((o) => { if (o.isMesh && seat.test(o.name)) box.expandByObject(o, true); });
  if (box.isEmpty()) box.setFromObject(probe, true);
  const size = box.getSize(new THREE.Vector3());
  const fitDim = spec.fit === 'length' ? Math.max(size.x, size.z) : size.y;
  const k = fitDim > 0 ? spec.size / fitDim : 1;
  probe.remove(src);

  // offset (in model units, after the yaw) that puts the feet on y=0 and the footprint centred
  const center = box.getCenter(new THREE.Vector3());
  const offset = new THREE.Vector3(-center.x, -box.min.y, -center.z);
  const scaled = size.clone().multiplyScalar(k);
  const muzzles = (spec.muzzles || (spec.muzzle ? [spec.muzzle] : [[scaled.x * 0.48, scaled.y * 0.6, 0]]))
    .map((m) => new THREE.Vector3(...m));

  const clips = {};
  for (const [state, patterns] of Object.entries(clipRe)) {
    const named = spec.clips?.[state];
    if (named) { clips[state] = gltf.animations.find((c) => c.name === named || c.name.endsWith('|' + named)) || null; continue; }
    clips[state] = null;
    for (const pattern of patterns) {
      clips[state] = gltf.animations.find((c) => pattern.test(c.name)) || null;
      if (clips[state]) break;
    }
  }
  const turret = spec.turret === 'all' ? 'all'
    : spec.turret ? { parts: re(spec.turret.parts), pivot: re(spec.turret.pivot || spec.turret.parts) } : null;
  const tiers = spec.tierTint ? { nodes: re(spec.tierTint.nodes), colors: spec.tierTint.colors, mats: new Map() } : null;
  return { src, yaw: spec.yaw ?? Math.PI / 2, k, offset, muzzles, clips, speeds: spec.speeds, height: scaled.y, turret, tiers };
}

const SWARM = new Set(['ultralisk', 'maw', 'broodray', 'skyhunter', 'zergling', 'warrior', 'hopper', 'tanker', 'needler',
  'warden', 'breacher', 'queen', 'eater', 'skymother', 'talon']);
/* Low-poly files whose flat panels meet at hard edges: those get a bevel in the shader. */
const HARD_EDGED = new Set(['goliath', 'falcon']);
const SOFT = /skin|pants|hair|face|cloth|wood|rubber|wheel/i, STEEL = /grey|steel|metal|black|bore|trim/i;

/** This material for one kind of unit: what it is made of, plus the kind's team-colour rim. */
function rimmed(mat, kind, color, strength, scale, edges) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  const swarm = SWARM.has(kind), key = [mat.uuid, color, scale, edges].join(':');
  let m = rimmed.cache.get(key);
  if (m) return m;
  m = mat.clone();
  const look = swarm ? 'chitin' : SOFT.test(mat.name) ? 'soft' : STEEL.test(mat.name) ? 'steel' : 'armor';
  if (swarm) { m.metalness = 0; m.roughness = Math.min(m.roughness, 0.4); }
  else if (look === 'soft') { m.metalness = 0; m.roughness = 0.82; }
  else if (mat.name) { m.metalness = Math.max(m.metalness, look === 'steel' ? 0.8 : 0.5); m.roughness = Math.min(m.roughness, 0.42); }
  worn(m, look, { scale, edges, rim: new THREE.Color(color).multiplyScalar(strength) });
  rimmed.cache.set(key, m);
  return m;
}
rimmed.cache = new Map();

function applyRim(root, kind) {
  const rim = RIM[kind];
  if (!rim) return;
  root.updateMatrixWorld(true);
  const bind = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.transparent) return;
    // How big one unit of this part's geometry is on the finished model; files store points at any size.
    const bones = o.isSkinnedMesh && o.skeleton;
    const size = (bones ? bind.multiplyMatrices(bones.bones[0].matrixWorld, bones.boneInverses[0]).multiply(o.bindMatrix) : o.matrixWorld).getMaxScaleOnAxis();
    const scale = Number(size.toPrecision(2)), edges = !!root.userData.fromFile && HARD_EDGED.has(kind);
    if (edges) o.geometry = withEdges(o.geometry);
    o.material = Array.isArray(o.material)
      ? o.material.map((mm) => rimmed(mm, kind, rim[0], rim[1], scale, edges))
      : rimmed(o.material, kind, rim[0], rim[1], scale, edges);
  });
}

/** Promotion marker: repaint the chosen parts (shoulder pads, say) in the tier's colour. */
function paintTier(model, tiers, tier) {
  const color = tiers.colors[Math.min(tier, tiers.colors.length - 1)];
  if (color == null) return;
  model.traverse((o) => {
    if (!o.isMesh || !tiers.nodes.test(o.name) || Array.isArray(o.material)) return;
    const key = o.material.uuid + ':' + color;
    if (!tiers.mats.has(key)) { const m = o.material.clone(); m.color.set(color); tiers.mats.set(key, m); }
    o.material = tiers.mats.get(key);
  });
}

/** A loaded file wrapped in the same rig shape the procedural builders return. */
function instance(kind, L, tier = 0) {
  const model = cloneSkinned(L.src);
  model.position.copy(L.offset);
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = !o.isSkinnedMesh; // skinned bounds are often wrong once animated
    }
  });
  if (L.tiers) paintTier(model, L.tiers, tier);

  const turn = new THREE.Group();
  const back = model.getObjectByName('Torso');
  turn.rotation.y = L.yaw;
  turn.add(model);
  const fit = new THREE.Group();
  fit.scale.setScalar(L.k);
  fit.add(turn);

  // Role gear rides on the spine bone, so it moves with the body.
  const pack = back?.isBone && buildPack(kind);
  if (pack) {
    fit.updateMatrixWorld(true);
    const at = back.getWorldPosition(new THREE.Vector3());
    pack.position.set(at.x - 0.06, at.y + 0.13, at.z);
    pack.rotation.y = -0.37;      // the body stands turned from the gun it aims
    pack.updateMatrixWorld(true);
    back.attach(pack);
  }

  const root = new THREE.Group();
  const torso = new THREE.Group();
  const weapon = new THREE.Group();
  torso.add(weapon);
  root.add(torso);
  if (L.turret && L.turret !== 'all') {
    // hull stays with the unit; the named parts move into the torso, which the game turns to aim
    root.add(fit);
    root.updateMatrixWorld(true);
    const parts = [], pivot = new THREE.Box3();
    model.traverse((o) => { if (L.turret.parts.test(o.name)) parts.push(o); });
    for (const o of parts) if (L.turret.pivot.test(o.name)) pivot.expandByObject(o);
    if (!pivot.isEmpty()) { const c = pivot.getCenter(new THREE.Vector3()); torso.position.set(c.x, 0, c.z); }
    root.updateMatrixWorld(true);
    for (const o of parts) torso.attach(o);
  } else {
    torso.add(fit);
  }
  weapon.userData.muzzles = L.muzzles.map((m) => m.clone().sub(torso.position));
  weapon.userData.muzzle = weapon.userData.muzzles[0];

  root.userData.torso = torso;
  root.userData.weapon = weapon;
  root.userData.solid = !L.turret;   // no turret: the whole model turns to aim
  root.userData.fromFile = true;
  root.userData.height = L.height;   // standing height in model units, for crowns and health bars

  const clips = Object.values(L.clips).filter(Boolean);
  if (clips.length) {
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const [state, clip] of Object.entries(L.clips)) {
      if (!clip) continue;
      const a = mixer.clipAction(clip);
      a.timeScale = L.speeds?.[state] ?? 1;
      if (state === 'death') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      actions[state] = a;
    }
    let current = null, fallen = 0;
    root.userData.anim = (state, dt) => {
      if (state === 'death' && !actions.death) {
        // no death clip in the file: tip over, as the built-in models do
        fallen = Math.min(1, fallen + dt * 2.2);
        fit.rotation.z = fallen * 1.2;
        if (current) current.paused = true;
        return;
      }
      if (fallen) { fallen = 0; fit.rotation.z = 0; }
      const want = actions[state] || (state === 'attack' ? actions.shoot : null) || actions.idle
        || (actions.shoot && state !== 'walk' ? null : actions.walk);
      if (want && want !== current) {
        want.reset().fadeIn(0.18).play();
        if (current) current.fadeOut(0.18);
        current = want;
      }
      // a file with only a movement clip (tank tracks) holds still when the unit does
      if (current) current.paused = !actions.idle && current === actions.walk && state !== 'walk';
      mixer.update(dt);
    };
  }
  return root;
}

/** The model for a unit kind (and tier, for procedural Marines/Goliaths). */
export function makeModel(kind, tier = 0, { rim = true } = {}) {
  const L = loaded[kind] || (MODEL_FILES[kind]?.fallback && loaded[MODEL_FILES[kind].fallback]);
  const root = L ? instance(kind, L, tier) : PROCEDURAL[kind](tier);
  if (rim) applyRim(root, kind);
  return root;
}
