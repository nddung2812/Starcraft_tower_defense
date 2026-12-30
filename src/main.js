import * as THREE from 'three';
import { startYamato } from './battlecruiser.js';
import { BUILD, UNITS, AIR_STRIKE } from './config.js';
import { Stage } from './scene.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { Minimap } from './minimap.js';
import { loadModels } from './assets.js';
import { loadScenery } from './scenery.js';
import { topScores, submitScore, beginRunSession, savedName, rememberName, cleanName, localBest } from './scores.js';
import { sfx } from './audio.js';
import { voice } from './voice.js';
import { readChallenge, challengeUrl, makeRunCard } from './challenge.js';
import { Retention } from './retention.js';
import { dailyStatus, recordDaily, dailyShareText } from './daily.js';

// any .glb files in assets/models/ replace the built-in unit models
await Promise.all([loadModels(), loadScenery()]);

const canvas = document.getElementById('game');
const stage = new Stage(canvas);
const game = new Game(stage);
window.game = game;
// Optional layers (touch camera, sky, story, opening) register here once loaded; see the end of this file.
const extras = game.extras = {};
const challenge = readChallenge();
if (challenge) game.reset(challenge.seed);
const ui = new UI(game);

game.viewport = { w: 1, h: 1 };

/* ---------------- build cursor ---------------- */

const cursor = new THREE.Group();
const cursorPlate = new THREE.Mesh(
  new THREE.BoxGeometry(0.92, 0.06, 0.92),
  new THREE.MeshBasicMaterial({ color: 0x5ef08a, transparent: true, opacity: 0.4, depthWrite: false })
);
cursorPlate.position.y = 0.04;
cursor.add(cursorPlate);
const cursorEdge = new THREE.Mesh(
  new THREE.TorusGeometry(0.62, 0.025, 6, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4),
  new THREE.MeshBasicMaterial({ color: 0x5ef08a, transparent: true, opacity: 0.9, depthWrite: false })
);
cursorEdge.position.y = 0.06;
cursor.add(cursorEdge);
const rangeRing = new THREE.Mesh(
  new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x5ad7ff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide })
);
rangeRing.position.y = 0.05;
rangeRing.visible = false;
cursor.add(rangeRing);
cursor.visible = false;
stage.scene.add(cursor);

const placementGrid = new THREE.Group();
placementGrid.name = 'PlacementGrid';
const placementTile = new THREE.PlaneGeometry(0.86, 0.86).rotateX(-Math.PI / 2);
const placementMeshes = {
  valid: new THREE.InstancedMesh(placementTile, new THREE.MeshBasicMaterial({
    color: 0x28ff78, transparent: true, opacity: 0.24, depthWrite: false
  }), 49),
  invalid: new THREE.InstancedMesh(placementTile, new THREE.MeshBasicMaterial({
    color: 0xff334d, transparent: true, opacity: 0.3, depthWrite: false
  }), 49)
};
for (const mesh of Object.values(placementMeshes)) {
  mesh.frustumCulled = false;
  placementGrid.add(mesh);
}
placementGrid.visible = false;
stage.scene.add(placementGrid);

const selRange = new THREE.Mesh(
  new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x5ad7ff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
);
selRange.position.y = 0.04;
selRange.visible = false;
stage.scene.add(selRange);

const focusRing = new THREE.Mesh(
  new THREE.RingGeometry(0.34, 0.46, 4).rotateX(-Math.PI / 2).rotateY(Math.PI / 4),
  new THREE.MeshBasicMaterial({ color: 0xff5a4a, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide })
);
focusRing.position.y = 0.05;
focusRing.visible = false;
stage.scene.add(focusRing);

/* ---------------- selection decals: one ring under everything selected ---------------- */

const RING_GREEN = 0x19ff3c;
const RING_RED = 0xff2a2a;
const RING_WIDTH = 0.035;
// Each ring clears its model's footprint, or the model would hide it.
const RING_RADIUS = { cruiser: 2.25, core: 1.5, hive: 1.55, tank: 0.83, goliath: 0.85, bunker: 0.82, falcon: 0.9, wall: 0.62 };
const ringRadius = e => (RING_RADIUS[e.kind] || 0.52) * (e.kind === 'zergling' ? e.scale || 1 : 1);

/** One geometry per radius, so a big ring is as thin as a small one. */
const thinRings = new Map();
function thinRing(radius) {
  if (!thinRings.has(radius)) {
    thinRings.set(radius, new THREE.RingGeometry(radius - RING_WIDTH, radius, 64).rotateX(-Math.PI / 2));
  }
  return thinRings.get(radius);
}

// Not tone mapped or fogged: both would wash the green out.
const ringMaterial = () => new THREE.MeshBasicMaterial({
  color: RING_GREEN, transparent: true, depthWrite: false, toneMapped: false, fog: false
});

const decals = [];

function decal(i) {
  while (decals.length <= i) {
    const m = new THREE.Mesh(thinRing(0.52), ringMaterial());
    m.position.y = 0.03;
    m.visible = false;
    stage.scene.add(m);
    decals.push(m);
  }
  return decals[i];
}

/* ---------------- input state ---------------- */

const ndc = new THREE.Vector2();
const proj = new THREE.Vector3();
let hoverTile = null;
let placing = null;
let airAim = false;
let laserAim = false;
let targeting = null;          // 'attack' while waiting for the A-click
const placementTransform = new THREE.Object3D();
const drag = { on: false, mode: null, x: 0, y: 0, sx: 0, sy: 0, moved: 0, anchor: null, pointerId: null };
const keys = new Set();
const PAN_SPEED = 14;
const selbox = document.getElementById('selbox');

const selection = [];
game.selection = selection;
const groups = Array.from({ length: 10 }, () => []);
let lastTap = { n: -1, t: 0 };

/* ---------------- picking ---------------- */

function updateNdc(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
  ndc.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
}

function tileAt(ev) {
  updateNdc(ev);
  const p = stage.pick(ndc);
  if (!p) return null;
  const tx = Math.floor(p.x), ty = Math.floor(p.z);
  if (tx < 0 || ty < 0 || tx >= game.grid.COLS || ty >= game.grid.ROWS) return null;
  return { x: tx, y: ty, world: p };
}

/** Drawn well above its ground tile: aircraft, and a tank up on a mountain. */
const lifted = e => e.flying || e.altitude > 0.3;

/** [height, radius] of what can be clicked, in tiles. Anything unlisted is infantry sized. */
const HIT = {
  zergling: [0.55, 0.5], scv: [0.45, 0.42], tank: [0.9, 0.72], goliath: [1.65, 0.6],
  bunker: [0.8, 0.75], wall: [0.9, 0.55], core: [2.4, 1.3], hive: [2.8, 1.4]
};
// A building gives way to a bug or soldier the cursor is squarely on.
const BUILDING_SCORE = 0.55;

/**
 * How far the cursor is from the axis of a thing's drawn body: 0 is dead centre, above 1 is a miss.
 * Measured on screen, because the ground point under a click on a bunker's roof is behind the bunker.
 */
function hitScore(e, mouseX, mouseY) {
  const size = e.kind === 'zergling' ? e.scale || 1 : 1;
  const [height, radius] = HIT[e.kind] || [1.3, 0.45];
  const r = canvas.getBoundingClientRect();
  const camera = stage.camera;
  proj.set(e.x, height * size, e.z).project(camera);
  const headX = r.left + (proj.x + 1) / 2 * r.width, headY = r.top + (1 - proj.y) / 2 * r.height;
  proj.set(e.x, 0, e.z);
  const tilePixels = r.height / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(proj));
  proj.project(camera);
  if (proj.z >= 1) return Infinity;
  const footX = r.left + (proj.x + 1) / 2 * r.width, footY = r.top + (1 - proj.y) / 2 * r.height;
  const dx = headX - footX, dy = headY - footY;
  const along = Math.max(0, Math.min(1, ((mouseX - footX) * dx + (mouseY - footY) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(mouseX - footX - along * dx, mouseY - footY - along * dy) / Math.max(10, radius * size * tilePixels);
}

/**
 * What the cursor is on. `ordering` is a right-click: your own healthy units are not targets then,
 * so a soldier standing in front of a bunker cannot take the click meant for the bunker.
 */
function entityAt(tile, ordering = false) {
  // Air silhouettes project away from their ground tile: pick them at flight height.
  const r = canvas.getBoundingClientRect();
  const mouseX = r.left + (ndc.x + 1) * r.width / 2;
  const mouseY = r.top + (1 - ndc.y) * r.height / 2;
  let airPick = null, airDistance = 28;
  for (const e of [...game.zerglings, ...game.gunners]) {
    if (!lifted(e) || e.dead || (ordering && isGun(e) && !e.downed)) continue;
    const p = screenPos(e);
    const distance = Math.hypot(p.x - mouseX, p.y - mouseY) - (e.pickRadius || 0);
    if (p.front && distance < airDistance) { airPick = e; airDistance = distance; }
  }
  if (airPick) return airPick;
  // Aircraft at a map edge can project beyond the ground boundary.
  if (!tile) return null;
  let best = null, bestScore = 1;
  const consider = (e, floor = 0) => {
    const score = Math.max(floor, hitScore(e, mouseX, mouseY));
    if (score < bestScore) { best = e; bestScore = score; }
  };
  for (const z of game.zerglings) if (!z.dead && !z.flying) consider(z);
  for (const m of game.gunners) {
    if (!m.dead && !m.bunker && !lifted(m) && (!ordering || m.downed)) consider(m);
  }
  if (!ordering && game.scv && !game.scv.dead) consider(game.scv);
  if (['wave', 'raid'].includes(game.state)) {
    for (const h of game.hives) if (!h.dead) consider(h, BUILDING_SCORE);
  }
  for (const b of game.bunkers) if (!b.dead) consider(b, BUILDING_SCORE);
  for (const w of game.walls) if (!w.dead) consider(w, BUILDING_SCORE);
  consider(game.core, BUILDING_SCORE);
  if (best) return best;
  const occ = game.grid.occupant(tile.x, tile.y);
  if (occ && !occ.dead) return occ;
  if (tile.x >= game.core.tx && tile.x < game.core.tx + 2 && tile.y >= game.core.ty && tile.y < game.core.ty + 2) return game.core;
  return null;
}

function isGun(e) { return !!(e && UNITS[e.kind]); }

/** Things you can box-select, group, and order around. */
function isUnit(e) {
  if (!e || e.dead || e.swallowed) return false;
  if (e.kind === 'scv') return e === game.scv;
  return isGun(e) && !e.downed && !e.bunker;
}

function alive(e) {
  if (!e) return false;
  if (e.kind === 'scv') return e === game.scv && !e.dead;
  if (isGun(e)) return game.gunners.includes(e) && !e.dead;
  if (e.kind === 'wall') return game.walls.includes(e);
  if (e.kind === 'bunker') return game.bunkers.includes(e);
  if (e.kind === 'hive') return !e.dead && game.hives.includes(e);
  if (e.kind === 'core') return e === game.core;
  if (e.kind === 'zergling') return !e.dead && game.zerglings.includes(e);
  return false;
}

function army() { return selection.filter(isUnit); }

function screenPos(e) {
  proj.set(e.x, (lifted(e) ? e.obj.position.y : 0) + 0.4, e.z).project(stage.camera);
  const r = canvas.getBoundingClientRect();
  return {
    x: r.left + ((proj.x + 1) / 2) * r.width,
    y: r.top + ((1 - proj.y) / 2) * r.height,
    front: proj.z < 1
  };
}

function onScreen(p) {
  const r = canvas.getBoundingClientRect();
  return p.front && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
}

function candidates() {
  const out = game.gunners.filter(isUnit);
  if (isUnit(game.scv)) out.push(game.scv);
  return out;
}

/* ---------------- selection ---------------- */

function setSelection(list) {
  const uniq = [];
  for (const e of list) if (e && !uniq.includes(e)) uniq.push(e);
  // a group is only ever units; buildings and bugs are inspected one at a time
  const next = uniq.length > 1 ? uniq.filter(isUnit) : uniq;
  selection.length = 0;
  selection.push(...next);
  game.selected = selection[0] || null;
  inspect(game.selected);
  ui.setSelection(selection);
}

function select(e) { setSelection(e ? [e] : []); }

/* The unit panel stays closed so the battlefield has the whole window. I or the info button opens it. */
let panelAuto = false;          // opened by a selection that needs it, so it closes with that selection
const panelOpen = () => document.querySelector('.app').classList.contains('is-inspecting');
function setPanel(open, auto = false) {
  panelAuto = open && auto;
  document.querySelector('.app').classList.toggle('is-inspecting', open);
  document.getElementById('btnInspector').setAttribute('aria-expanded', String(open));
  ui.portrait.resize();
}

function inspect(e) {
  ui.inspect.entity = e;
  selRange.visible = selection.length === 1 && isGun(e) && !e.bunker && !e.downed;
  if (selRange.visible) {
    selRange.scale.setScalar(e.attackRange);
    selRange.material.color.setHex(UNITS[e.kind].accent);
  }
  // Base research, the laser and Leave Bunker have no other button, so these selections open the panel.
  const needsPanel = e?.kind === 'core' || !!e?.bunker;
  if (needsPanel && !panelOpen()) setPanel(true, true);
  else if (!needsPanel && panelAuto) setPanel(false);
  if (!e) { ui.showUnit(ui.inspect.kind, ui.inspect.tier, null); return; }
  const tab = e.kind === 'zergling' || isGun(e) ? e.kind : ui.inspect.kind;
  ui.showUnit(tab, isGun(e) ? e.tier : 0, e);
}

function pruneSelection() {
  if (selection.some((e) => !alive(e) || (selection.length > 1 && !isUnit(e)))) {
    setSelection(selection.filter(alive));
  }
}

function syncDecals() {
  let i = 0;
  for (const e of selection) {
    if (e.bunker) continue;
    const d = decal(i++);
    d.visible = true;
    d.position.set(e.x, 0.03, e.z);
    d.geometry = thinRing(ringRadius(e));
    d.material.color.setHex(e.kind === 'zergling' ? 0xc06bff : e.downed ? RING_RED : RING_GREEN);
  }
  for (; i < decals.length; i++) decals[i].visible = false;
  // The green circle replaces a selected unit's team ring, unless that ring is showing a status.
  for (const u of game.gunners) {
    if (!u.dead) u.ring.visible = !selection.includes(u) || u.silenceT > 0 || u.blindT > 0;
  }
  const e = selection[0];
  if (selRange.visible && e) {
    selRange.position.set(e.x, 0.04, e.z);
    selRange.scale.setScalar(e.attackRange);
  }
}

function boxSelect(ev) {
  const x0 = Math.min(drag.sx, ev.clientX), x1 = Math.max(drag.sx, ev.clientX);
  const y0 = Math.min(drag.sy, ev.clientY), y1 = Math.max(drag.sy, ev.clientY);
  const picks = candidates().filter((e) => {
    const p = screenPos(e);
    return p.front && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  });
  setSelection([...army(), ...picks]);
}

function selectKindOnScreen(kind, add) {
  const picks = candidates().filter((e) => e.kind === kind && onScreen(screenPos(e)));
  setSelection(add ? [...army(), ...picks] : picks);
}

function clickSelect(t, ev, additive = ev.shiftKey) {
  const e = entityAt(t);
  if (additive) {
    if (!isUnit(e)) return;
    const cur = army();
    setSelection(cur.includes(e) ? cur.filter((u) => u !== e) : [...cur, e]);
    return;
  }
  if (ev.ctrlKey && isUnit(e)) { selectKindOnScreen(e.kind, false); return; }
  select(e);
}

/* ---------------- control groups ---------------- */

function setGroup(n, add) {
  const units = army();
  if (!units.length && !add) return;
  groups[n] = add ? [...new Set([...groups[n].filter(alive), ...units])] : units.slice();
  ui.say(`<b>Group ${n} ${add ? 'updated' : 'set'}.</b> ${groups[n].length} unit${groups[n].length === 1 ? '' : 's'}. Press ${n} to select, ${n} twice to jump to them.`);
  sfx.ui();
}

function recallGroup(n) {
  groups[n] = groups[n].filter(alive);
  const list = groups[n].filter(isUnit);
  if (!list.length) return;
  const now = performance.now();
  if (lastTap.n === n && now - lastTap.t < 400) centerOn(list);
  lastTap = { n, t: now };
  setSelection(list);
}

function centerOn(list) {
  if (!list.length) return;
  let x = 0, z = 0;
  for (const e of list) { x += e.x; z += e.z; }
  stage.focus.set(x / list.length, 0, z / list.length);
}

/* ---------------- modes ---------------- */

function setLaserAim(on) {
  if (on && (!game.laserReady || game.paused || !['wave', 'raid'].includes(game.state))) { sfx.deny(); return; }
  if (on) cancelModes();
  // Aiming needs the battlefield.
  if (on) setPanel(false);
  laserAim = !!on;
  if (!laserAim) cursor.visible = false;
  document.getElementById('btnLaser').setAttribute('aria-pressed', String(laserAim));
  canvas.classList.toggle('is-targeting', laserAim || !!targeting);
  ui.syncBase();
}

function setPlacing(id) {
  if (id && !game.isUnlocked(id)) {
    sfx.deny();
    if (game.match?.roster) ui.toast(`${BUILD[id].name} is not in your army`, 'You field the units you drafted for this duel.');
    else ui.toast(`${BUILD[id].name} is locked`, `Clear Round ${BUILD[id].unlock - 1} to unlock it.`);
    return;
  }
  if (id && placing !== id && UNITS[id] && game.armyFull) {
    sfx.deny();
    ui.toast(`Army full · ${game.armySize} units`, 'Salvage or lose a unit to make room.');
    return;
  }
  placing = placing === id ? null : id;
  if (placing) { setLaserAim(false); airAim = false; ui.setAirArmed(false); setTargeting(null); }
  ui.setPlacing(placing);
  rangeRing.visible = !!(placing && UNITS[placing]);
  updatePlacementGrid();
  if (placing) select(null);
  updateTip();
}

function setAirAim(on) {
  if (on && (!game.airStrikeReady || !['wave', 'brief', 'raid'].includes(game.state))) {
    sfx.deny();
    return;
  }
  airAim = !!on;
  if (airAim) {
    setLaserAim(false);
    placing = null;
    ui.setPlacing(null);
    placementGrid.visible = false;
    setTargeting(null);
  }
  ui.setAirArmed(airAim);
  updateTip();
}

function setTargeting(mode) {
  if (mode && !army().some(isGun)) { sfx.deny(); return; }
  targeting = mode;
  if (mode) {
    setLaserAim(false);
    placing = null;
    ui.setPlacing(null);
    placementGrid.visible = false;
    airAim = false;
    ui.setAirArmed(false);
  }
  canvas.classList.toggle('is-targeting', !!mode);
  ui.setArmed('attack', !!mode);
  updateTip();
}

function cancelModes() {
  if (laserAim) setLaserAim(false);
  if (placing) setPlacing(null);
  if (airAim) setAirAim(false);
  if (targeting) setTargeting(null);
}

let modeTip = false;   // is the status line showing a mode hint we should clear afterwards?

const PLACE_TIP = {
  wall: 'Walls redirect the swarm, and bugs stop to chew them. Drag to lay a run. Right-click cancels.',
  marine: 'Place a Trooper. Right-click the ground to move him later.',
  goliath: 'Atlas. Twin rocket pods, long reach. Advances with the army; too big for a bunker.',
  cruiser: 'Titan. Four batteries, heavy armour, and auto Yamato against heavy targets. Z builds; select and press Shift+Z to fire manually.',
  falcon: 'Vector. Attacks ground and air. Right-click to fly over any terrain. V to deploy another.',
  tank: 'Hammer. Twin cannons, wide blast. Right-click the ground to drive it.',
  bunker: 'Bunker faces the bugs. Select Troopers and right-click it to garrison.',
  scorcher: 'Torch. Burns every ground bug in a short cone. Put it where the swarm bunches up.',
  deadeye: 'Spectre. Very long range, ignores armour, shoots the biggest target. Keep it behind the line.',
  mender: 'Medic. Heals the most injured unit nearby and throws 3 mines around the tile you place it on. Place it just behind your fighters.'
};

function updateTip() {
  if (airAim || targeting || placing) {
    modeTip = true;
    ui.tip(airAim
      ? `<b>Air Strike armed.</b> Click the lane — ${AIR_STRIKE.damage} damage, ${AIR_STRIKE.radius.toFixed(1)} tile blast. Right-click cancels.`
      : targeting ? '<b>Attack.</b> Click a bug to focus it, or ground to attack-move. Right-click cancels.'
      : PLACE_TIP[placing]);
    return;
  }
  if (game.state !== 'build') {
    // mid-fight the line belongs to briefings and alerts; only wipe our own hint
    if (modeTip) ui.tip('');
    modeTip = false;
    return;
  }
  modeTip = false;
  ui.tip(`<b>${game.layout?.name || 'Canyon'}.</b> Drag to pan · middle-drag to rotate · Shift-drag to select · right-click to order · Ctrl+1–9 groups.`);
}

/* ---------------- orders ---------------- */

const ORDER_BLINK = 0.14;        // seconds per on or off beat of the circle under a target
const ORDER_BLINKS = 3;
const ORDER_SHRINK = 0.5;        // seconds for the circle on open ground to close
const orderMarks = [];
game.orderMarks = orderMarks;

/**
 * Acknowledge an order with a thin circle: it blinks under the `target` and follows it, or closes
 * on the spot when the order is for open ground. Green for a move, red for an attack or a refusal.
 */
function marker(x, z, kind, target = null) {
  let mark = orderMarks.find(m => m.live && target && m.target === target) || orderMarks.find(m => !m.live);
  if (!mark) {
    mark = { mesh: new THREE.Mesh(thinRing(0.6), ringMaterial()), live: false, target: null, x: 0, z: 0, t: 0 };
    mark.mesh.visible = false;
    stage.scene.add(mark.mesh);
    orderMarks.push(mark);
  }
  Object.assign(mark, { live: true, target, x, z, t: 0 });
  mark.mesh.geometry = thinRing(target ? ringRadius(target) : 0.6);
  mark.mesh.material.color.setHex(kind === 'attack' ? RING_RED : RING_GREEN);
  syncOrderMark(mark);
}

function syncOrderMark(mark) {
  const { mesh, target } = mark;
  const life = target ? ORDER_BLINK * (ORDER_BLINKS * 2 - 1) : ORDER_SHRINK;
  if (mark.t >= life || target?.dead) { mark.live = false; mark.target = null; mesh.visible = false; return; }
  mesh.position.set(target ? target.x : mark.x, 0.05, target ? target.z : mark.z);
  mesh.visible = !target || Math.floor(mark.t / ORDER_BLINK) % 2 === 0;
  mesh.scale.setScalar(target ? 1 : 1.5 - mark.t / life);
}

function syncOrderMarks(raw) {
  for (const mark of orderMarks) {
    if (!mark.live) continue;
    mark.t += raw;
    syncOrderMark(mark);
  }
}

/** Right-click: do the obvious thing for what's under the cursor. */
function smartCommand(t) {
  if (!t) return;
  const e = entityAt(t, true);
  let units = army();
  const guns = units.filter(isGun);

  if (e?.kind === 'zergling' || e?.kind === 'hive') {
    if (guns.length) {
      game.commandAttack(guns, e);
      voice.say('acquired');
    } else if (['wave', 'brief', 'raid'].includes(game.state)) {
      game.focus = e;
    } else return;
    marker(e.x, e.z, 'attack', e);
    return;
  }
  if (!units.length) return;

  const scv = units.find((u) => u.kind === 'scv');
  if (scv && e && (e.kind === 'wall' || e.kind === 'bunker') && e.hp < e.maxHp) {
    scv.order = { type: 'repair', target: e };
    scv.route = null;
    voice.say('repair');
    units = units.filter((u) => u !== scv);
  } else if (scv && isGun(e) && e.downed) {
    scv.order = { type: 'revive', target: e };
    scv.route = null;
    voice.say('repair');
    units = units.filter((u) => u !== scv);
  }
  if (e && e.kind !== 'zergling' && units.length !== army().length) marker(e.x, e.z, 'move', e);
  if (!units.length) return;

  if (e?.kind === 'bunker' && units.some((u) => u.kind === 'marine')) {
    const entering = game.commandGarrison(units, e);
    marker(e.x, e.z, entering ? 'move' : 'attack', e);
    if (entering) sfx.ui(); else sfx.deny();
    return;
  }
  if (game.commandMove(units, t.x, t.y, 'move')) {
    marker(t.world.x, t.world.z, 'move', e);
    sfx.ui();
  } else {
    sfx.deny();
    if (units.some(u => u.sieged)) ui.toast('Hammer in siege mode', 'Press D to pack up before moving.');
  }
}

/** Left-click while A is armed: a bug means focus it, ground means attack-move. */
function attackClick(t) {
  const guns = army().filter(isGun);
  const e = entityAt(t, true);
  if (e?.kind === 'zergling' || e?.kind === 'hive') {
    game.commandAttack(guns, e);
    marker(e.x, e.z, 'attack', e);
  } else if (game.commandMove(guns, t.x, t.y, 'amove')) {
    marker(t.world.x, t.world.z, 'attack');
  } else sfx.deny();
  setTargeting(null);
}

function stimSelected() {
  let any = false;
  for (const u of army()) if (u.kind === 'marine' && u.stim(game)) any = true;
  if (!any && game.selected?.kind === 'marine') game.selected.stim(game);
}

function runCommand(id) {
  sfx.resume();
  if (id === 'attack') {
    cancelModes();
    const count = game.commandAdvanceArmy();
    const guards = game.gunners.filter((u) => u.defend && !u.dead).length;
    if (count) {
      setSelection(game.gunners.filter((u) => isUnit(u) && !u.defend));
      voice.say('acquired');
      ui.say(`<b>Army advancing.</b> ${count} combat units will fight enemies on the way and destroy their bases. S stops the selected units.`);
      if (guards) ui.toast('Defenders holding', `${guards} ${guards === 1 ? 'unit stays' : 'units stay'} home on Defend.`);
    } else {
      sfx.deny();
      if (guards) ui.toast('Nobody to send', 'Every unit is set to Defend. Select some and press D to release them.');
    }
  }
  else if (id === 'stop') { game.commandStop(army()); sfx.ui(); }
  else if (id === 'defend') {
    const units = army().filter((u) => UNITS[u.kind]);
    const count = game.commandDefend(units);
    if (!count) { sfx.deny(); ui.toast('Defend', 'Select the units that should stay home first.'); }
    else {
      sfx.ui();
      const on = units[0].defend, who = `${count} ${count === 1 ? 'unit' : 'units'}`;
      ui.toast(on ? 'Defending the base' : 'Defend released',
        on ? `${who} will stay put when the army attacks (A).` : `${who} will join the next army attack (A).`);
    }
  }
  else if (id === 'stim') stimSelected();
  else if (id === 'yamato') {
    let fired = false;
    for (const unit of army()) if (startYamato(unit, game, true)) fired = true;
    if (!fired) ui.toast('Yamato unavailable', 'Select a Titan with a ready cannon and an enemy within 12 tiles.');
  }
  else if (id === 'air') setAirAim(!airAim);
  else if (id === 'promote') { if (game.selected?.upgrade) game.upgradeGunner(game.selected); }
  else if (id === 'salvage') { if (game.selected && game.selected.kind !== 'core' && game.selected.kind !== 'zergling' && game.selected.kind !== 'hive') game.sell(game.selected); }
  else if (id === 'army') setSelection(candidates().filter(isGun));
  else if (id === 'scv') { if (isUnit(game.scv)) { select(game.scv); centerOn([game.scv]); } }
  else if (id === 'redeploy') {
    cancelModes();
    if (game.redeployArmy()) setSelection(game.gunners.filter(isUnit));
    else sfx.deny();
  }
  else if (id === 'wave') {
    if (game.lastAlert) stage.focus.set(game.lastAlert.x, 0, game.lastAlert.z);
  }
}

/* ---------------- pointer ---------------- */

/** Ground point under the cursor (unclamped: the map can be grabbed anywhere, even past its edge). */
function groundAt(ev) {
  updateNdc(ev);
  const p = stage.pick(ndc);
  return p ? p.clone() : null;
}

/** Drag the map: keep the ground point you grabbed under the cursor. */
function grabPan(ev) {
  if (!drag.anchor) { drag.anchor = groundAt(ev); return; }
  stage.updateCamera();
  const p = groundAt(ev);
  if (!p) return;
  stage.focus.x += drag.anchor.x - p.x;
  stage.focus.z += drag.anchor.z - p.z;
  stage.focus.x = Math.max(0, Math.min(game.grid.COLS, stage.focus.x));
  stage.focus.z = Math.max(0, Math.min(game.grid.ROWS, stage.focus.z));
  stage.updateCamera();
  // Re-anchor at map limits so reversing the drag responds immediately.
  drag.anchor = groundAt(ev);
}

function drawBox(ev) {
  const r = canvas.getBoundingClientRect();
  const x0 = Math.max(r.left, Math.min(drag.sx, ev.clientX)), x1 = Math.min(r.right, Math.max(drag.sx, ev.clientX));
  const y0 = Math.max(r.top, Math.min(drag.sy, ev.clientY)), y1 = Math.min(r.bottom, Math.max(drag.sy, ev.clientY));
  selbox.hidden = false;
  selbox.style.left = (x0 - r.left) + 'px';
  selbox.style.top = (y0 - r.top) + 'px';
  selbox.style.width = (x1 - x0) + 'px';
  selbox.style.height = (y1 - y0) + 'px';
}

canvas.addEventListener('pointermove', (ev) => {
  if (drag.on) {
    if (ev.pointerId !== drag.pointerId) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    // Measure displacement, so tiny mouse jitter never turns a click into a drag.
    drag.moved = Math.max(drag.moved, Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy));
    if (drag.moved > 6) {
      if (drag.mode === 'left') drag.mode = 'pan';
    }
    if (drag.mode === 'orbit') {
      stage.spin(dx * 0.006);
      stage.pitch = Math.max(0.28, Math.min(1.25, stage.pitch + dy * 0.004));
      stage.updateCamera();
    } else if (drag.mode === 'pan') {
      grabPan(ev);
    } else if (drag.mode === 'box' && drag.moved > 6) {
      drawBox(ev);
    } else if (drag.mode === 'build' && placing) {
      const t = tileAt(ev);
      if (t && (!hoverTile || t.x !== hoverTile.x || t.y !== hoverTile.y)) tryPlace(t);
    }
    if (drag.mode === 'pan' || drag.mode === 'orbit') {
      cursor.visible = false;
      placementGrid.visible = false;
    }
    drag.x = ev.clientX; drag.y = ev.clientY;
    if (drag.mode !== 'build') return;
  }

  hoverTile = tileAt(ev);
  if (!hoverTile) {
    cursor.visible = false;
    placementGrid.visible = false;
    return;
  }

  const paint = (col) => {
    cursor.visible = true;
    cursor.position.set(hoverTile.x + 0.5, 0, hoverTile.y + 0.5);
    cursorPlate.material.color.setHex(col);
    cursorEdge.material.color.setHex(col);
  };

  if (laserAim) {
    paint(0xff2010);
    rangeRing.visible = false;
  } else if (airAim) {
    paint(0xff5a4a);
    rangeRing.visible = true;
    rangeRing.scale.setScalar(AIR_STRIKE.radius);
    rangeRing.material.color.setHex(0xff5a4a);
  } else if (targeting) {
    paint(0xff5a4a);
    rangeRing.visible = false;
  } else if (placing) {
    const ok = !game.atUnitLimit(placing) && game.canBuildAt(hoverTile.x, hoverTile.y) && game.canAfford(BUILD[placing].cost);
    paint(ok ? 0x5ef08a : 0xff5a4a);
    updatePlacementGrid();
    const spec = UNITS[placing];
    rangeRing.visible = !!(spec && ok);
    if (spec) {
      rangeRing.scale.setScalar(spec.tiers[0].range);
      rangeRing.material.color.setHex(spec.accent);
    }
  } else {
    cursor.visible = false;
    placementGrid.visible = false;
  }
});

function updatePlacementGrid() {
  if (!placing || !hoverTile) {
    placementGrid.visible = false;
    return;
  }
  let valid = 0, invalid = 0;
  const globallyAllowed = !game.atUnitLimit(placing) && game.canAfford(BUILD[placing].cost);
  for (let y = hoverTile.y - 3; y <= hoverTile.y + 3; y++) {
    for (let x = hoverTile.x - 3; x <= hoverTile.x + 3; x++) {
      if (!game.grid.inside(x, y)) continue;
      const ok = globallyAllowed && game.canBuildAt(x, y);
      const mesh = ok ? placementMeshes.valid : placementMeshes.invalid;
      const index = ok ? valid++ : invalid++;
      placementTransform.position.set(x + 0.5, (game.heightAt?.(x + 0.5, y + 0.5) || 0) + 0.035, y + 0.5);
      placementTransform.updateMatrix();
      mesh.setMatrixAt(index, placementTransform.matrix);
    }
  }
  placementMeshes.valid.count = valid;
  placementMeshes.invalid.count = invalid;
  placementMeshes.valid.instanceMatrix.needsUpdate = true;
  placementMeshes.invalid.instanceMatrix.needsUpdate = true;
  placementGrid.visible = true;
}

function tryPlace(t) {
  if (!placing) return;
  const ok = placing === 'wall' ? game.placeWall(t.x, t.y)
    : placing === 'bunker' ? game.placeBunker(t.x, t.y)
    : game.placeGunner(placing, t.x, t.y);
  if (!ok) { sfx.deny(); return; }
  if (placing !== 'wall') setPlacing(null);
  else updatePlacementGrid();
}

canvas.addEventListener('pointerdown', (ev) => {
  sfx.resume();
  voice.unlock();
  if (drag.on || ![0, 1, 2].includes(ev.button)) return;
  ev.preventDefault();
  canvas.setPointerCapture(ev.pointerId);
  drag.pointerId = ev.pointerId;
  drag.on = true;
  drag.x = drag.sx = ev.clientX;
  drag.y = drag.sy = ev.clientY;
  drag.moved = 0;

  stage.updateCamera();
  drag.anchor = groundAt(ev);
  if (ev.button === 2) { drag.mode = 'right'; return; }
  if (ev.button === 1) { drag.mode = 'orbit'; return; }
  if (ev.altKey) { drag.mode = 'orbit'; return; }

  const t = tileAt(ev);
  if (laserAim) {
    drag.mode = 'cmd';
    if (t && game.fireLaser(t.world.x, t.world.z)) setLaserAim(false);
    else sfx.deny();
    return;
  }
  if (airAim) {
    drag.mode = 'cmd';
    if (t && game.callAirStrike(t.x + 0.5, t.y + 0.5)) setAirAim(false);
    else sfx.deny();
    return;
  }
  if (targeting) {
    drag.mode = 'cmd';
    if (t) attackClick(t);
    return;
  }
  if (placing && t) { drag.mode = 'build'; tryPlace(t); return; }
  drag.mode = ev.shiftKey ? 'box' : 'left';
});

canvas.addEventListener('auxclick', (ev) => { if (ev.button === 1) ev.preventDefault(); });

function endDrag() {
  const id = drag.pointerId;
  drag.on = false;
  drag.mode = null;
  drag.pointerId = null;
  drag.anchor = null;
  selbox.hidden = true;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

canvas.addEventListener('pointerup', (ev) => {
  if (!drag.on || ev.pointerId !== drag.pointerId) return;
  const mode = drag.mode;
  endDrag();
  if (mode === 'right') {
    if (placing || airAim || laserAim || targeting) cancelModes();
    else smartCommand(tileAt({ clientX: drag.sx, clientY: drag.sy }));   // where the button went down: the hand drifts before release
  } else if (mode === 'box' || mode === 'left') {
    if (mode === 'box' && drag.moved > 6) boxSelect(ev);
    else {
      const t = tileAt(ev);
      if (!grabCrate(t) && !game.hero?.grabLoot(t?.world) && !touchOrder(t, ev)) clickSelect(t, ev, mode === 'box' || ev.shiftKey);
    }
  }
});

/**
 * A touch screen has no right button. With units selected, a tap on anything but one of your
 * own units is their order (move, attack, garrison, repair); tapping the one selected unit
 * again lets go of it.
 */
function touchOrder(t, ev) {
  if (ev.pointerType !== 'touch' || !t || !army().length) return false;
  const e = entityAt(t);
  if (isUnit(e)) {
    if (selection.length !== 1 || selection[0] !== e) return false;   // another unit: select it as usual
    select(null);
    return true;
  }
  smartCommand(t);
  return true;
}

/** A click on a supply drop collects it instead of changing the selection. */
function grabCrate(t) {
  if (!t) return false;
  const crate = game.crates.find(c => !c.dead && Math.hypot(c.x - t.world.x, c.z - t.world.z) < 0.95);
  return !!crate && game.collectCrate(crate);
}

canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);
window.addEventListener('blur', () => { keys.clear(); endDrag(); });

// double-click a unit: everything of that type on screen
canvas.addEventListener('dblclick', (ev) => {
  if (placing || airAim || laserAim || targeting || drag.moved > 6 || ev.altKey) return;
  const e = entityAt(tileAt(ev));
  if (isUnit(e)) selectKindOnScreen(e.kind, ev.shiftKey);
});

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const pixels = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? canvas.clientHeight : 1);
  stage.zoomBy(Math.exp(Math.max(-100, Math.min(100, pixels)) * 0.0015));
}, { passive: false });

document.getElementById('camLeft').addEventListener('click', () => stage.spin(-0.4));
document.getElementById('camRight').addEventListener('click', () => stage.spin(0.4));
document.getElementById('camIn').addEventListener('click', () => stage.zoomBy(1 / 1.1));
document.getElementById('camOut').addEventListener('click', () => stage.zoomBy(1.1));
document.getElementById('camReset').addEventListener('click', () => stage.resetView());

/* ---------------- minimap ---------------- */

const minimap = new Minimap(document.getElementById('minimap'), game, stage, {
  onCommand: (tx, ty) => {
    const units = army();
    if (units.length && game.commandMove(units, tx, ty, 'move')) {
      marker(tx + 0.5, ty + 0.5, 'move');
      sfx.ui();
    }
  }
});

/* ---------------- keyboard ---------------- */

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

window.addEventListener('keydown', (ev) => {
  // typing a name is not issuing orders
  if (ev.target instanceof HTMLElement && ev.target.closest('input, textarea, [contenteditable]')) return;
  if (!document.getElementById('intro').hidden) return;
  if (document.querySelector('dialog[open]')) return;
  // Behind the pause menu or the result screen, orders wait. Pausing and the unit panel (I) still work.
  if ((game.ended || document.getElementById('pauseMenu').offsetWidth > 0) && ev.code !== 'Space' && ev.key !== 'Escape' && ev.code !== 'KeyI') return;
  if (ARROWS.includes(ev.key)) { keys.add(ev.key); ev.preventDefault(); return; }

  // control groups: Ctrl+N sets, Shift+N adds, N selects, N twice jumps the camera
  const digit = /^Digit(\d)$/.exec(ev.code);
  if (digit) {
    const n = +digit[1];
    // In a duel Alt+N sends bug pack N at the rival.
    if (ev.altKey && game.match?.sendKey) { ev.preventDefault(); if (!ev.repeat) game.match.sendKey(n); return; }
    if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); setGroup(n, false); }
    else if (ev.shiftKey) setGroup(n, true);
    else recallGroup(n);
    return;
  }

  if (ev.key === 'F1') { ev.preventDefault(); runCommand('scv'); return; }
  if (ev.key === 'F2') { ev.preventDefault(); runCommand('army'); return; }
  if (ev.code === 'Space') { ev.preventDefault(); if (!ev.repeat && intro.hidden) game.togglePause(); return; }
  if (ev.key === 'Escape') {
    if (placing || airAim || laserAim || targeting) cancelModes();
    else { game.focus = null; select(null); }
    return;
  }
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;

  const k = ev.key.toLowerCase();

  // Everything sits under the left hand on WASD. Shift is the second layer: the less frequent orders.
  if (ev.shiftKey && /^[a-z]$/.test(k)) {
    if (k === 'a') setTargeting(targeting ? null : 'attack');
    else if (k === 's') runCommand('salvage');
    else if (k === 'd') runCommand('redeploy');
    else if (k === 'f') runCommand('promote');
    else if (k === 'r') setLaserAim(!laserAim);
    else if (k === 'q') runCommand('army');
    else if (k === 'e') runCommand('scv');
    else if (k === 'z') runCommand('yamato');
    return;
  }

  const build = Object.values(BUILD).find((b) => b.key.toLowerCase() === k);
  if (build) { setPlacing(build.id); return; }

  if (k === 'a') runCommand('attack');
  else if (k === 's') runCommand('stop');
  else if (k === 'd') runCommand('defend');
  else if (k === 'f') runCommand('stim');
  else if (k === 'r') runCommand('air');
  else if (k === 'i') setPanel(!panelOpen());
  else if (k === ',' || k === '<') stage.spin(-0.35);
  else if (k === '.' || k === '>') stage.spin(0.35);
  else if (k === '-' || k === '_') stage.zoomBy(1.1);
  else if (k === '=' || k === '+') stage.zoomBy(1 / 1.1);
});

window.addEventListener('keyup', (ev) => keys.delete(ev.key));

/* ---------------- game events ---------------- */

game.on('pick', setPlacing);
game.on('laser', () => setLaserAim(!laserAim));
game.on('change', () => { if (laserAim && !game.laserReady) setLaserAim(false); });
game.on('airstrike', () => setAirAim(!airAim));
game.on('cmd', runCommand);
game.on('selectOnly', (e) => select(e));
game.on('deselect', (e) => setSelection(selection.filter((u) => u !== e)));
game.on('level', () => { cancelModes(); select(null); updateTip(); });
/* ---------------- start screen, game over, leaderboard ---------------- */

const intro = document.getElementById('intro');
const nameInput = document.getElementById('playerName');
let player = savedName();
let completedRun = null;
let runGeneration = 0;
let guideDismissed = false;
let guideDismissTimer = null;
let quickDeployment = true;
let runMode = 'stand';          // 'skirmish' or 'duel' while a match is being played, so a rematch stays one
const guide = document.getElementById('fieldGuide');
const challengeHud = document.getElementById('challengeHud');
const retention = new Retention(game, {
  getMeta: () => ({ player: player || 'Commander', quickDeployment, guideDismissed }),
  onContinue: save => {
    runGeneration++; completedRun = null; runMode = 'stand';
    player = save.player; quickDeployment = save.quickDeployment; guideDismissed = save.guideDismissed;
    rememberName(player);
    document.getElementById('pilot').textContent = player === 'Commander' ? player : `Commander ${player}`;
    intro.hidden = true;
    cancelModes(); select(null); groups.forEach(g => { g.length = 0; });
    ui.hideBanner(); ui.sync();
    document.getElementById('btnSpeed').textContent = '1x';
    sfx.resume(); voice.unlock(); updateGuide(); updateChallenge();
  },
  onQuit: () => {
    runGeneration++; keys.clear(); endDrag();
    cancelModes(); select(null); ui.hideBanner();
    showIntro(); ui.sync(); updateGuide();
  }
});
if (challenge) {
  const message = `Beat ${challenge.name}'s ${challenge.kills.toLocaleString()} kills.`;
  const introChallenge = document.getElementById('challengeIntro');
  introChallenge.textContent = message;
  introChallenge.hidden = false;
  challengeHud.hidden = false;
}
function updateChallenge() {
  if (!challenge) return;
  challengeHud.hidden = game.mapSeed !== challenge.seed || !!game.match;
  const beaten = game.kills > challenge.kills;
  challengeHud.classList.toggle('is-beaten', beaten);
  challengeHud.textContent = beaten
    ? `CHALLENGE BEATEN · ${game.kills.toLocaleString()} kills. Set the next target!`
    : `BEAT ${challenge.name} · ${(challenge.kills + 1 - game.kills).toLocaleString()} more kills to win`;
}
function updateGuide() {
  guide.hidden = guideDismissed || !intro.hidden || game.ended || game.state === 'raid' || game.level > 1;
  if (guide.hidden) {
    clearTimeout(guideDismissTimer);
    guideDismissTimer = null;
    return;
  }
  const step = extras.opening?.guide();
  if (step) {
    // The manual now follows what you do, not a clock: it stays until round one is over.
    clearTimeout(guideDismissTimer);
    guideDismissTimer = null;
    guide.querySelector('.field-guide__tag').textContent = `FIELD MANUAL / 0${step.step}`;
    document.getElementById('guideTitle').textContent = step.title;
    document.getElementById('guideText').textContent = step.text;
    return;
  }
  if (guideDismissTimer === null) guideDismissTimer = setTimeout(dismissGuide, 5000);
  const hasSquad = game.gunners.length > 0;
  const fighting = game.state === 'brief' || game.state === 'wave';
  document.getElementById('guideTitle').textContent = !hasSquad ? 'Build your first line.'
    : fighting ? 'Your squad fires automatically.' : 'Ready? Launch the swarm.';
  document.getElementById('guideText').textContent = !hasSquad
    ? 'Press Q, then click open ground near your base to place a soldier.'
    : fighting ? 'Drag to pan · middle-drag to rotate · Shift-drag to select your squad. Right-click to move.'
    : 'Add walls with W. Press Space to pause or resume.';
}
function dismissGuide() {
  guideDismissed = true;
  updateGuide();
}
document.getElementById('guideDismiss').addEventListener('click', dismissGuide);
game.on('change', () => { updateGuide(); updateChallenge(); });

const shareStatus = document.getElementById('shareStatus');
async function copyChallenge() {
  if (!completedRun) return;
  const url = challengeUrl(completedRun);
  try {
    // Daily runs copy a ready-to-post line; ordinary runs keep the bare link.
    await navigator.clipboard.writeText(completedRun.daily ? `${dailyShareText(completedRun, completedRun.daily)} ${url}` : url);
    shareStatus.textContent = 'Challenge link copied. Send it to your squad.';
  } catch {
    shareStatus.textContent = 'Copy your challenge link:';
    const input = document.createElement('input');
    input.className = 'intro__input'; input.readOnly = true; input.value = url;
    shareStatus.append(document.createElement('br'), input);
    input.focus(); input.select();
  }
}
document.getElementById('btnCopyChallenge').addEventListener('click', copyChallenge);
document.getElementById('btnChallenge').addEventListener('click', async () => {
  if (!completedRun) return;
  if (!navigator.share) { await copyChallenge(); return; }
  try {
    const text = completedRun.daily ? dailyShareText(completedRun, completedRun.daily)
      : extras.story?.shareLine(completedRun) || `I stopped ${completedRun.score} bugs. Can you beat me on the same maps?`;
    await navigator.share({ title: 'Beat my last stand', text, url: challengeUrl(completedRun) });
    shareStatus.textContent = 'Challenge sent. The line is drawn.';
  } catch (error) {
    if (error.name !== 'AbortError') await copyChallenge();
  }
});
document.getElementById('btnSaveCard').addEventListener('click', () => {
  const card = document.getElementById('runCard');
  if (!completedRun || card.hidden) return;
  const link = document.createElement('a');
  link.href = card.src; link.download = `last-stand-${completedRun.score}.png`;
  link.click();
  shareStatus.textContent = 'Card saved. Pair it with your challenge link.';
});

function refreshDaily() {
  const d = dailyStatus();
  document.getElementById('btnDaily').textContent = `Daily challenge #${d.number}`;
  const streak = d.streak > 1 ? ` · ${d.streak}-day streak` : '';
  document.getElementById('dailyInfo').textContent = d.played
    ? `Today's best: ${d.best.toLocaleString()} kills, round ${d.level}${streak}. New canyons in ${d.hoursLeft}h.`
    : `Same canyons for everyone today${streak}. New ones in ${d.hoursLeft}h.`;
}

async function showIntro() {
  intro.hidden = false;
  refreshDaily();
  document.getElementById('introScores').open = false;
  nameInput.value = player;
  retention.refresh();
  setTimeout(() => (retention.save ? document.getElementById('btnContinue') : document.getElementById('introBtn')).focus(), 50);
  const { online, scores } = await topScores(10);
  document.getElementById('boardTitle').textContent = online ? 'Top commanders worldwide' : 'Best runs on this device';
  ui.renderBoard(document.getElementById('introBoard'), scores, player ? { name: player, score: -1 } : null);
}

function launchNewRun(name, quick, seed = challenge?.seed ?? null, mode = 'stand') {
  // A Skirmish is one winnable match on the map its setup screen chose; without its layer the button is never shown.
  // A duel is the same kind of match against another player: both layers hand over `options()`, `begin()` and, for a duel, `open()`.
  const skirmish = mode === 'skirmish' ? extras.skirmish : mode === 'duel' ? extras.duel : null;
  clearTimeout(guideDismissTimer);
  guideDismissTimer = null;
  retention.active = false;
  runGeneration++; completedRun = null;
  runMode = skirmish ? mode : 'stand';
  player = name; guideDismissed = false;
  if (!skirmish) quickDeployment = quick;   // a match always opens with the squad; keep the stand's choice
  rememberName(player);
  beginRunSession();
  game.reset(seed, skirmish?.options());
  cancelModes(); select(null); groups.forEach(g => { g.length = 0; });
  ui.hideBanner(); ui.hideReel();
  document.getElementById('btnSpeed').textContent = '1x';
  document.getElementById('pilot').textContent = name === 'Commander' ? name : `Commander ${name}`;
  intro.hidden = true;
  if (skirmish) skirmish.begin();   // never checkpointed, so the saved stand is left alone
  else retention.begin();
  sfx.resume();
  voice.unlock();
  if (skirmish?.open) skirmish.open();   // a duel opens with its own build time, the same for both players
  else if (quick) game.quickDeploy();
  else { game.startWave(); game.togglePause(); retention.plan(); }
  ui.sync();
  updateTip();
  updateGuide();
  updateChallenge();
}

document.getElementById('introForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = cleanName(nameInput.value) || 'Commander';
  const mode = ev.submitter?.value;
  if (mode === 'daily') { retention.requestNewRun(() => launchNewRun(name, true, dailyStatus().seed)); return; }
  const quick = mode !== 'build';
  retention.requestNewRun(() => launchNewRun(name, quick));
});

game.on('over', async () => {
  if (game.match) return;   // a Skirmish shows its own result and never reaches the kills board
  const generation = runGeneration;
  const previousBest = localBest();
  const run = { name: player || 'Commander', score: game.score, level: game.level, kills: game.kills,
    seconds: game.time, seed: game.mapSeed };
  run.evacuated = extras.story?.evacuated(run) ?? null;
  const daily = recordDaily(run);
  run.daily = daily?.number || 0;
  completedRun = run;
  const card = document.getElementById('runCard');
  try {
    stage.render();
    card.src = makeRunCard(canvas, run);
    card.hidden = false;
  } catch { card.hidden = true; }
  document.getElementById('btnSaveCard').disabled = card.hidden;
  shareStatus.textContent = daily ? `Daily #${daily.number}${daily.improved ? ' · new best today' : ` · today's best ${daily.best.toLocaleString()}`}${daily.streak > 1 ? ` · ${daily.streak}-day streak` : ''}. Share it: everyone has the same canyons today.`
    : run.score > previousBest ? 'NEW PERSONAL BEST. Make this the score to beat.' : 'Your last stand. Their next challenge.';
  // Show the result immediately; a slow leaderboard must never hold up a rematch.
  ui.showBanner({ ...run, scores: [], best: Math.max(previousBest, run.score) });
  extras.story?.annotateBanner(run);
  const result = await submitScore(run);
  const { scores } = await topScores(10);
  if (generation !== runGeneration) return;
  ui.showBanner({ ...run, ...result, scores, best: Math.max(localBest(), run.score) });
  extras.story?.annotateBanner(run);
});

let restartAskedAt = -Infinity;
game.on('restart', () => {
  const seed = game.mapSeed;
  if (!intro.hidden) return;
  // A duel is two players' match: its layer asks before conceding and offers the rematch.
  if (runMode === 'duel') { extras.duel?.restart(); return; }
  // A match in progress has no save to fall back on, so the first press only asks.
  if (runMode === 'skirmish' && !game.ended && performance.now() - restartAskedAt > 4000) {
    restartAskedAt = performance.now();
    ui.toast('Restart this match?', 'Press Restart again to abandon it.', 'warn');
    return;
  }
  if (runMode === 'skirmish') launchNewRun(player || 'Commander', extras.skirmish?.quick ?? true, seed, 'skirmish');
  else retention.requestNewRun(() => launchNewRun(player || 'Commander', quickDeployment, seed));
});
let alertShownAt = -99;
game.on('alert', (e) => {
  // don't spam: while a warning is still on the status line, give it a few seconds before replacing it
  const showing = /under attack/.test(ui.line || '');
  if (showing && game.time - alertShownAt < 7) return;
  alertShownAt = game.time;
  const what = e.kind === 'core' ? 'Ridge Relay' : e.kind === 'scv' ? 'Patch Rig'
    : e.kind === 'wall' ? 'Wall' : e.kind === 'bunker' ? 'Bunker' : UNITS[e.kind]?.info.name || 'Outpost';
  ui.say(`<b>${what} under attack.</b> Use the minimap to look.`);
});
game.on('change', () => {
  pruneSelection();
  if (selRange.visible && isGun(game.selected)) selRange.scale.setScalar(game.selected.attackRange);
});

/* ---------------- audio + speed toggles ---------------- */

const btnInspector = document.getElementById('btnInspector');
btnInspector.addEventListener('click', () => setPanel(!panelOpen()));

const btnMore = document.getElementById('btnMore');
function closeTools() {
  document.querySelector('.hud').classList.remove('is-tools-open');
  btnMore.setAttribute('aria-expanded', 'false');
}
btnMore.addEventListener('click', () => {
  const open = document.querySelector('.hud').classList.toggle('is-tools-open');
  btnMore.setAttribute('aria-expanded', String(open));
});
document.addEventListener('pointerdown', (ev) => { if (!ev.target.closest('.hud')) closeTools(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeTools(); });

const btnSound = document.getElementById('btnSound');
btnSound.addEventListener('click', () => {
  sfx.resume();
  const on = !sfx.isEnabled();
  sfx.setEnabled(on);
  btnSound.setAttribute('aria-pressed', String(on));
  btnSound.title = on ? 'Sound on' : 'Sound off';
  btnSound.classList.toggle('btn--off', !on);
});

const btnFx = document.getElementById('btnFx');
function setFx(high) {
  stage.setQuality(high ? 'high' : 'low');
  btnFx.textContent = high ? 'HI' : 'ECO';
  btnFx.title = high ? 'High: 60 fps, up to 2× resolution, shadows, ambient occlusion and bloom. Click for cooler Eco mode.' : 'Eco: 30 fps, antialiasing, sharp native resolution (up to 2×), no expensive effects. Click for High graphics.';
  btnFx.classList.toggle('btn--off', !high);
  try { localStorage.setItem('td.graphics', high ? 'high' : 'low'); } catch { /* storage unavailable */ }
}
btnFx.addEventListener('click', () => { setFx(stage.quality !== 'high'); sfx.ui(); });
let savedFx = 'low';
try { savedFx = localStorage.getItem('td.graphics') || 'low'; } catch { /* storage unavailable */ }
setFx(savedFx === 'high');

const btnSpeed = document.getElementById('btnSpeed');
btnSpeed.addEventListener('click', () => {
  if (game.match?.realtime) return;   // both players of a duel run at the same speed
  game.speed = game.speed === 1 ? 2 : game.speed === 2 ? 3 : 1;
  btnSpeed.textContent = game.speed + 'x';
  sfx.ui();
});

/* ---------------- loop ---------------- */

function resize() {
  const r = canvas.getBoundingClientRect();
  game.viewport = { w: r.width, h: r.height };
  stage.resize(r.width, r.height);
  ui.portrait.resize();
}
window.addEventListener('resize', resize);
// Keep rendering and pointer coordinates matched to the actual canvas size.
new ResizeObserver(resize).observe(canvas.parentElement);

let last = performance.now();
let lastTick = last;
let lastMinimap = -Infinity;
let animationFrame = 0;
let inputPending = false;
let interactiveUntil = 0;
for (const event of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'click']) {
  document.addEventListener(event, () => { inputPending = true; }, { passive: true });
}
function frame(now) {
  animationFrame = 0;
  if (document.hidden) return;
  animationFrame = requestAnimationFrame(frame);
  const idle = !intro.hidden || game.ended;
  if (inputPending) { interactiveUntil = now + 250; inputPending = false; }
  const interacting = now < interactiveUntil || drag.on || keys.size > 0 || minimap.dragging || orderMarks.some(m => m.live);
  const resting = idle || (game.paused && !interacting);
  const interval = 1000 / (resting ? 4 : stage.quality === 'high' ? 60 : 30);
  const elapsed = now - last;
  if (elapsed < interval - 0.5) return;
  last += interval * Math.max(1, Math.floor((elapsed + 0.5) / interval));
  const raw = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  const dt = game.state === 'brief' ? raw : raw * game.speed * (game.drama || 1);

  if (!idle && !game.paused) {
    // Keep movement and combat steps small when rendering at a lower frame rate.
    let remaining = dt;
    while (remaining > 0.000001 && !game.ended) {
      const step = Math.min(0.05, remaining);
      game.update(step);
      remaining -= step;
    }
  }

  pruneSelection();
  syncDecals();
  syncOrderMarks(raw);

  const ordered = army().find((u) => u.order?.type === 'attack')?.order.target;
  const mark = game.focus && !game.focus.dead ? game.focus : ordered && !ordered.dead ? ordered : null;
  focusRing.visible = !!mark;
  if (mark) {
    focusRing.position.set(mark.x, 0.06, mark.z);
    focusRing.rotation.y += raw * 2;
  }

  if (cursor.visible) {
    cursorEdge.rotation.y += raw * 1.4;
    cursorPlate.material.opacity = 0.28 + Math.sin(now * 0.005) * 0.12;
  }

  // Move only on deliberate input; hovering at an edge should not drift the view.
  if (!drag.on) {
    let sx = 0, sy = 0;
    if (keys.has('ArrowLeft')) sx -= 1;
    if (keys.has('ArrowRight')) sx += 1;
    if (keys.has('ArrowUp')) sy -= 1;
    if (keys.has('ArrowDown')) sy += 1;
    if (sx || sy) {
      const len = Math.hypot(sx, sy) || 1;
      const speed = PAN_SPEED * (stage.dist / 15);
      stage.pan((sx / len) * speed * raw, (sy / len) * speed * raw);
    }
  }

  ui.update(raw);
  stage.updateCamera();
  stage.applyShake(raw);
  if (now - lastMinimap >= 100) {
    minimap.draw();
    lastMinimap = now;
  }
  stage.render();
}

resize();
ui.sync();
updateTip();
showIntro();
document.addEventListener('visibilitychange', () => {
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  last = lastTick = performance.now();
  keys.clear();
  endDrag();
  if (!document.hidden) animationFrame = requestAnimationFrame(frame);
});
if (!document.hidden) animationFrame = requestAnimationFrame(frame);

/*
 * Optional layers. Each loads on its own, so a missing or failing file costs that layer and
 * nothing else; the game above never waits for them.
 */
function layer(name, install) {
  return install().then((part) => { extras[name] = part; game.emit('change'); })
    .catch((error) => console.warn(`[extras] ${name} unavailable`, error));
}
layer('menu', async () => (await import('./menu.js')).installMenu());
layer('touch', async () => (await import('./touch.js')).installTouch(canvas, stage, { cancelDrag: endDrag }));
layer('fullscreen', async () => (await import('./fullscreen.js')).installFullscreen());
layer('atmosphere', async () => (await import('./atmosphere.js')).installAtmosphere(game, stage));
layer('contact', async () => (await import('./contact.js')).installContactShadows(game, stage));
layer('story', async () => (await import('./story.js')).installStory(game, ui));
layer('mines', async () => (await import('./mines.js')).installMines(game));
layer('groundfire', async () => (await import('./groundfire.js')).installGroundFire(game));
layer('bossmagic', async () => (await import('./bossmagic.js')).installBossMagic(game));
layer('impacts', async () => (await import('./impacts.js')).installImpacts(game));
layer('thorns', async () => (await import('./thorns.js')).installThorns(game, ui));
layer('hivestorm', async () => (await import('./hivestorm.js')).installHiveStorm(game, ui));
layer('plasma', async () => (await import('./plasma.js')).installPlasma(game, ui));
layer('basetiers', async () => (await import('./basetiers.js')).installBaseTiers(game));
layer('village', async () => (await import('./village.js')).installVillage(game));
layer('skymother', async () => (await import('./skymother.js')).installSkymother(game, ui));
layer('hero', async () => (await import('./hero.js')).installHero(game, ui));
layer('music', async () => (await import('./music.js')).installMusic(game));
layer('comms', async () => (await import('./comms.js')).installComms({ game, stage, voice, sfx }));
layer('skirmish', async () => (await import('./skirmish.js')).installSkirmish({
  game, getPlayer: () => player || 'Commander',
  // The setup screen's Start button: a fresh map, with the name typed on the start screen.
  launch: (quick) => launchNewRun(cleanName(nameInput.value) || 'Commander', quick, null, 'skirmish')
}));
layer('duel', async () => (await import('./duel.js')).installDuel({
  game, ui,
  getName: () => cleanName(nameInput.value) || player || 'Commander',
  launch: (seed) => launchNewRun(cleanName(nameInput.value) || player || 'Commander', true, seed, 'duel'),
  // Back to the start screen when a duel is left, the same way Save & quit returns there.
  quit: () => {
    runGeneration++; runMode = 'stand'; keys.clear(); endDrag();
    cancelModes(); select(null); ui.hideBanner();
    showIntro(); ui.sync(); updateGuide();
  }
}));
layer('opening', async () => {
  const [opening, touch] = await Promise.all([import('./opening.js'), import('./touch.js')]);
  return opening.installOpening({ game, stage, ui, canvas, intro, isTouch: () => touch.touchScreen(extras.touch) });
});

// Developer tuning panel for the look: only with ?tune in the address, so players never download it.
if (new URLSearchParams(location.search).has('tune')) layer('tune', async () => (await import('./tune.js')).installTune(game, stage));

// Pressed before the game had finished loading: index.html kept the click, so honour it now.
if (window.earlyStart) document.getElementById('introForm').requestSubmit(window.earlyStart);
