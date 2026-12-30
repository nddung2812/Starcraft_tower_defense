import * as THREE from 'three';
import { installScouting } from './scouting.js';
import { startYamato, yamatoTarget } from './battlecruiser.js';
import { BUILD, ZERG_INFO, BREEDS, ECON, UNITS, AIR_STRIKE, OVERDRIVE, BASE_UPGRADE, BASE_LASER, BASE_INCOME, incomeTier, incomeMinerals, YAMATO, CRUISER_TIERS, applyBaseUpgrade } from './config.js';
import { buildZergling, buildWall, buildCore, buildHatchery, CORE_STAGES } from './models.js';
import { makeModel, loadedModels } from './assets.js';
import { EVOLUTIONS, EVOLUTION_RULES, HIVE_RAID } from './config.js';
import { evolutionDescription } from './evolutions.js';

const $ = (id) => document.getElementById(id);
/* Enemies shown in the unit panel as themselves rather than as a Ripper. */
const OWN_PORTRAIT = new Set(['ultralisk', 'maw', 'skymother', 'talon']);
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/* A tiny second renderer that spins the real 3D model in the inspector. */
class Portrait {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(canvas.clientWidth || 300, canvas.clientHeight || 190, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 20);

    this.scene.add(new THREE.HemisphereLight(0x9fc8e8, 0x3a2a20, 1.1));
    const key = new THREE.DirectionalLight(0xffe8c8, 3);
    key.position.set(2.2, 3, 2.4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6ab6ff, 2.2);
    rim.position.set(-2.6, 1.4, -2);
    this.scene.add(rim);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);
    this.current = null;
    this.t = 0;
  }

  show(kind, tier = 0) {
    const key = kind + tier;
    if (this.key === key) return;
    this.key = key;
    this.dirty = true;
    if (this.current) this.pivot.remove(this.current);
    const model = (k) => makeModel(k, tier, { rim: false });
    if (kind === 'core' || kind === 'hive') {
      this.current = kind === 'core' ? buildCore(tier) : buildHatchery();
      this.frame(this.current);
    } else if (['marine', 'scorcher', 'deadeye', 'mender', 'hero'].includes(kind)) {
      this.current = model(kind);
      this.camera.position.set(0, 0.72, 2.0);
      this.camera.lookAt(0, 0.5, 0);
    } else if (kind === 'goliath') {
      this.current = model('goliath');
      this.camera.position.set(1.5, 1.2, 3.3);
      this.camera.lookAt(0.05, 0.7, 0);
    } else if (kind === 'falcon' || kind === 'cruiser') {
      this.current = model(kind);
      this.camera.position.set(2.0, 1.4, 3.2);
      this.camera.lookAt(0.1, 0.15, 0);
    } else if (kind === 'tank') {
      this.current = model('tank');
      this.camera.position.set(1.7, 1.05, 3.15);
      this.camera.lookAt(0.05, 0.32, 0);
    } else {
      this.current = OWN_PORTRAIT.has(kind) ? model(kind) : loadedModels().includes('zergling') ? model('zergling') : buildZergling();
      this.camera.position.set(0, 0.62, 1.7);
      this.camera.lookAt(0, 0.22, 0);
    }
    this.current.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
    this.pivot.add(this.current);
    if (kind === 'cruiser') this.frame(this.current, { close: 0.4, rise: 0.42 });   // look down on the deck
    else if (this.current.userData.fromFile || OWN_PORTRAIT.has(kind)) this.frame(this.current);
  }

  /** Fit the camera to a model file, whatever its proportions. */
  frame(obj, { close = 0.62, rise = 0 } = {}) {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj, true);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const d = Math.max(size.y * 1.45, Math.max(size.x, size.z) * 1.15) / Math.tan((this.camera.fov * Math.PI) / 360) * close;
    this.camera.position.set(c.x + d * 0.35, c.y + size.y * 0.12 + d * rise, c.z + d);
    this.camera.lookAt(c.x, c.y, c.z);
  }

  update(dt) {
    if (!this.renderer.domElement.getClientRects().length) return;
    this.pendingTime = (this.pendingTime || 0) + dt;
    if (this.pendingTime < 1 / 8 && !this.dirty) return;
    dt = this.pendingTime;
    this.pendingTime = 0;
    this.dirty = false;
    this.t += dt;
    this.pivot.rotation.y = Math.sin(this.t * 0.45) * 0.85 - 0.5;
    const ud = this.current?.userData;
    if (ud?.anim) ud.anim('idle', dt);
    else if (ud?.swarm) ud.swarm.pose({ gait: this.t * 7, run: 0.7, swing: Math.max(0, Math.sin(this.t * 1.6)), time: this.t });
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const c = this.renderer.domElement;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (this.width === w && this.height === h && this.renderer.getPixelRatio() === ratio) return;
    this.width = w; this.height = h;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.dirty = true;
  }
}

function statRow(label, value, frac, color) {
  return `<div class="stat"><span class="stat__k">${label}</span>
    <span class="stat__bar"><i style="width:${Math.max(0, Math.min(1, frac)) * 100}%;background:${color}"></i></span>
    <span class="stat__v">${value}</span></div>`;
}

const COMMANDS = [
  { id: 'attack', label: 'Attack', key: 'A' },
  { id: 'stop', label: 'Stop', key: 'S' },
  { id: 'defend', label: 'Defend', key: 'D' },
  { id: 'air', label: 'Air Strike', key: 'R' },
  { id: 'stim', label: 'Overdrive', key: 'F' },
  { id: 'promote', label: 'Promote', key: 'Shift+F' },
  { id: 'salvage', label: 'Salvage', key: 'Shift+S' },
  { id: 'army', label: 'All Army', key: 'Shift+Q' },
  { id: 'scv', label: 'Patch Rig', key: 'Shift+E' },
  { id: 'wave', label: 'Last Alert', key: '' }
];

/** Render thumbnails from the same models used on the battlefield, once per load. */
function buildIcons(renderer) {
  const previousSize = renderer.getSize(new THREE.Vector2());
  const previousRatio = renderer.getPixelRatio();
  renderer.setPixelRatio(1);
  renderer.setSize(128, 96, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xbce6ff, 0x354052, 2));
  const key = new THREE.DirectionalLight(0xfff0d4, 4);
  key.position.set(3, 5, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x77cfff, 3);
  rim.position.set(-3, 2, -3); scene.add(rim);
  const camera = new THREE.PerspectiveCamera(34, 128 / 96, 0.01, 100);
  const icons = {};
  try {
    for (const kind of Object.keys(BUILD)) {
      const model = kind === 'wall' ? buildWall() : makeModel(kind, 0, { rim: false });
      scene.add(model);
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
      const distance = radius / Math.sin(THREE.MathUtils.degToRad(17)) * 1.08;
      camera.position.copy(center).addScaledVector(new THREE.Vector3(1.6, 1.1, 2).normalize(), distance);
      camera.lookAt(center);
      // Fit the projected bounding box so narrow infantry and wide vehicles both read well.
      const inverseView = camera.quaternion.clone().invert();
      const tangent = Math.tan(THREE.MathUtils.degToRad(17));
      let fittedDistance = 0;
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            const corner = new THREE.Vector3(x, y, z).sub(center).applyQuaternion(inverseView);
            fittedDistance = Math.max(fittedDistance, corner.z + Math.abs(corner.y) / tangent, corner.z + Math.abs(corner.x) / (tangent * camera.aspect));
          }
        }
      }
      camera.position.copy(center).addScaledVector(new THREE.Vector3(1.6, 1.1, 2).normalize(), fittedDistance * 1.05);
      renderer.render(scene, camera);
      // Trim transparent margins so the unit, not empty padding, fills its small button.
      const thumbnail = document.createElement('canvas');
      thumbnail.width = 128; thumbnail.height = 96;
      const ctx = thumbnail.getContext('2d');
      ctx.drawImage(renderer.domElement, 0, 0);
      const pixels = ctx.getImageData(0, 0, 128, 96).data;
      let left = 128, right = -1, top = 96, bottom = -1;
      for (let y = 0; y < 96; y++) {
        for (let x = 0; x < 128; x++) {
          if (pixels[(y * 128 + x) * 4 + 3] < 12) continue;
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
      }
      if (right >= left && bottom >= top) {
        const width = right - left + 1, height = bottom - top + 1;
        const scale = Math.min(124 / width, 92 / height);
        ctx.clearRect(0, 0, 128, 96);
        ctx.drawImage(renderer.domElement, left, top, width, height,
          (128 - width * scale) / 2, (96 - height * scale) / 2, width * scale, height * scale);
      }
      icons[kind] = thumbnail.toDataURL('image/png');
      scene.remove(model);
    }
  } finally {
    renderer.setPixelRatio(previousRatio);
    renderer.setSize(previousSize.x, previousSize.y, false);
  }
  return icons;
}

const CHIP = { hero: '★', cruiser: 'Y', marine: 'M', goliath: 'G', tank: 'H', falcon: 'V', scorcher: 'C', deadeye: 'D', mender: '+', scv: 'S' };

function unitLike(e) {
  if (!e || e.dead) return false;
  if (e.kind === 'scv') return true;
  return !!UNITS[e.kind] && !e.downed && !e.bunker;
}

export class UI {
  constructor(game) {
    this.game = game;
    installScouting(game);
    this.portrait = new Portrait($('portrait'));
    this.inspect = { kind: 'marine', tier: 0, entity: null };
    this.preview = null;         // the unit a build card is offering, shown instead of the selection
    this.hoverKind = null;
    this.placingKind = null;

    const icons = buildIcons(this.portrait.renderer);
    $('buildBar').innerHTML = Object.values(BUILD).map((b) => `
      <button class="card" data-build="${b.id}" title="${b.name} · ${b.cost} minerals (${b.key})" aria-label="Build ${b.name}, ${b.cost} minerals, shortcut ${b.key}">
        <img class="card__icon" src="${icons[b.id]}" alt="" draggable="false">
        <span class="card__name">${b.name}</span>
        <span class="card__cost">${b.cost}</span>
        <span class="card__key">${b.key}</span>
      </button>`).join('');

    this.newCards = new Set();
    this.syncRoster();
    $('btnRedeploy').addEventListener('click', () => game.emit('cmd', 'redeploy'));

    $('buildBar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-build]');
      if (btn) game.emit('pick', btn.dataset.build);
    });
    $('buildBar').addEventListener('pointerover', (e) => {
      this.hoverKind = e.target.closest('[data-build]')?.dataset.build || null;
      this.syncPreview();
    });
    $('buildBar').addEventListener('pointerleave', () => {
      this.hoverKind = null;
      this.syncPreview();
    });

    $('cmdCard').innerHTML = COMMANDS.map((c) => `
      <button class="cmd" data-cmd="${c.id}" title="${c.label} (${c.key})">
        <span class="cmd__label">${c.label}</span>
        <span class="cmd__key">${c.key.replace('Shift+', '⇧')}</span>
      </button>`).join('');
    $('cmdCard').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd]');
      if (btn && !btn.disabled) game.emit('cmd', btn.dataset.cmd);
    });

    this.selList = [];
    this.chipT = 0;
    $('selGrid').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-i]');
      const unit = chip && this.selList[+chip.dataset.i];
      if (!unit) return;
      game.emit(e.shiftKey ? 'deselect' : 'selectOnly', unit);
    });

    $('btnLocateBoss').addEventListener('click', () => {
      const boss = game.assault.boss;
      if (!boss || boss.dead) return;
      game.focus = boss;
      game.stage.focus.set(boss.x, 0, boss.z);
      game.fx.ring({ x: boss.x, z: boss.z }, 2.5, 0xff684b);
    });
    $('btnBaseUpgrade').addEventListener('click', () => game.upgradeBase());
    $('btnLaser').addEventListener('click', () => game.emit('laser'));
    $('btnPause').addEventListener('click', () => game.togglePause());
    $('btnAir').addEventListener('click', () => game.emit('airstrike'));
    $('btnUpgrade').addEventListener('click', () => {
      if (this.inspect.entity?.upgrade) game.upgradeGunner(this.inspect.entity);
    });
    $('btnYamato').addEventListener('click', () => {
      const unit = this.inspect.entity;
      if (unit) startYamato(unit, game, true);
      this.syncYamato();
    });
    $('btnStim').addEventListener('click', () => {
      if (this.inspect.entity?.kind === 'marine') this.inspect.entity.stim(game);
    });
    $('btnEject').addEventListener('click', () => {
      if (this.inspect.entity?.bunker) game.eject(this.inspect.entity, true);
    });
    $('btnSell').addEventListener('click', () => {
      if (this.inspect.entity) game.sell(this.inspect.entity);
    });
    $('btnScv').addEventListener('click', () => game.rebuildScv());
    $('btnRestart').addEventListener('click', () => game.emit('restart'));
    $('bannerBtn').addEventListener('click', () => game.emit('restart'));

    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
      this.showUnit(b.dataset.unit, 0, null);
    }));

    game.on('bossDown', ({ rewards }) => {
      const silver = rewards.filter(r => r.boxType === 'silver').length;
      const gold = rewards.length - silver;
      this.toast('Upgrades automatically applied', `${silver} silver (next 3 rounds) · ${gold} gold (permanent this run) · all Troopers`);
    });
    $('evolutionDialog').addEventListener('cancel', event => event.preventDefault());
    // Browsers let repeated Esc close a modal anyway. The battle waits on this choice, so it comes straight back.
    $('evolutionDialog').addEventListener('close', () => this.syncEvolutions());
    $('evolutionChoices').addEventListener('click', event => {
      const button = event.target.closest('[data-evolution]');
      if (button) game.chooseEvolution(button.dataset.evolution);
    });
    game.on('change', () => this.syncEvolutions());
    game.on('evolved', ({ id, rank }) => this.toast(`${EVOLUTIONS.find(e => e.id === id).name} · Rank ${rank}`,
      'Active for the rest of this run. Current and future units inherit this evolution.', 'unlock'));
    game.on('change', () => this.sync());
    game.on('raid', () => {
      $('callout').hidden = true;   // both use the same strip
      clearTimeout(this.raidNoticeTimer);
      $('raidNotice').hidden = false;
      this.raidNoticeTimer = setTimeout(() => { $('raidNotice').hidden = true; }, 2000);
    });
    // Skirmish (`game.match`, see skirmish.js): the objective readout, wave and hive callouts, the result.
    game.on('matchStart', ({ hives, waveGap }) => {
      this.toast('Survival mode', `Destroy ${hives === 1 ? 'the hive' : hives === 2 ? 'both hives' : `all ${hives} hives`} to win. Bigger wave every ${waveGap}s.`, 'radio');
      this.syncMatch();
    });
    game.on('wave', ({ wave, hostiles, bonus, boss }) => this.callout(`Wave ${wave}`,
      `${boss ? `${boss.name} inbound · ` : ''}${hostiles} hostiles · +${bonus} minerals`, 'unit'));
    game.on('hiveDown', ({ left }) => this.callout('HIVE DESTROYED', `${left} left · its share of every wave is gone`, 'unit'));
    game.on('matchOver', (result) => this.showMatchBanner(result));
    game.on('unlock', (u) => this.toast(`Armory unlocked — ${u.name}`, u.effect, 'unlock'));
    game.on('baseUpgraded', (level) => {
      const stage = CORE_STAGES[level - 1];
      const tier = incomeTier(level);
      const mining = tier && level % BASE_INCOME.levels === 0
        ? ` Now mining ${incomeMinerals(tier) / BASE_INCOME.interval} minerals a second and ${tier} free Trooper${tier === 1 ? '' : 's'} every ${BASE_INCOME.troopEvery} seconds.` : '';
      const twin = level === BASE_LASER.twinLevel ? ' Second laser online.' : '';
      this.toast(`Base level ${level}`, `${stage ? stage + ' added. ' : ''}Base and all units +${Math.round(BASE_UPGRADE.bonus * 100)}% health, units +${Math.round(BASE_UPGRADE.bonus * 100)}% damage.${twin}${mining}`, 'unlock', 4500);
      if (this.inspect.entity?.kind === 'core') this.showUnit(this.inspect.kind, this.inspect.tier, this.inspect.entity);
    });
    game.on('unitUnlocked', (b) => {
      this.newCards.add(b.id);
      this.callout('New unit unlocked', `${b.name} · press ${b.key} · ${b.cost} minerals`, 'unit');
    });
    game.on('ultralisk', () => {
      this.callout('BEHEMOTH INBOUND', 'Heavy armour · sweeping tusks · deploy aircraft or Spectres', 'unit');
    });
    game.on('maw', () => {
      this.callout('TUNNEL MAW', 'The ground is shaking · move that unit out of the ring', 'unit');
    });
    game.on('mawTook', (unit) => this.toast('Unit lost to a Tunnel Maw', `Kill the Maw before it dives to free your ${unit.spec.info.name}.`, 'warn'));
    game.on('supply', () => this.toast('Supply drop near your base', 'Click the crate or walk a unit onto it.', 'supply'));
    game.on('supplyCollected', ({ crate, recharge }) => this.toast(`Supplies recovered · +${crate.value} minerals`,
      recharge ? 'Air strike recharged.' : 'More drops arrive while the swarm is attacking.', 'ok', 3200));
    game.on('redeployed', ({ placed, waiting }) => this.toast(`Army redeployed · ${placed} unit${placed === 1 ? '' : 's'}`,
      waiting ? `${waiting} more waiting for minerals or space. Press Shift+D again.` : 'Promotions kept. Move them into position.', 'ok'));
    game.on('brief', (card) => this.say(`<b>${card.title}.</b> ${card.body}`));
    game.on('hold', (card) => this.say(`<b>${card.kicker}.</b> ${card.body}`));

    this.showUnit('marine', 0, null);
  }

  syncEvolutions() {
    const g = this.game, dialog = $('evolutionDialog');
    if (g.pendingEvolution && !dialog.open) {
      $('evolutionBoss').textContent = `${g.pendingEvolution.bossName} defeated · Round ${g.pendingEvolution.level}`;
      $('evolutionChoices').replaceChildren(...EVOLUTIONS.map(e => {
        const rank = (g.evolutions[e.id] || 0) + 1;
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'evolution-card'; button.dataset.evolution = e.id;
        button.style.setProperty('--evolution-color', e.color);
        button.innerHTML = `<span class="evolution-card__art" aria-hidden="true">${e.icon}</span>
          <span class="evolution-card__rank">${rank === 1 ? 'UNLOCK EVOLUTION' : `UPGRADE TO RANK ${rank}`}</span>
          <strong>${e.name}</strong><span class="evolution-card__unit">${e.unit}</span>
          <span class="evolution-card__description">${evolutionDescription(e.id, rank)}</span>
          <span class="evolution-card__flavor">${e.flavor}</span>
          <span class="evolution-card__choose">${rank === 1 ? 'Choose evolution' : 'Strengthen evolution'} →</span>`;
        return button;
      }));
      dialog.showModal();
      // Focus the dialog, not the first card: Space or Enter held from the fight must not pick a reward.
      dialog.tabIndex = -1;
      dialog.focus();
    } else if (!g.pendingEvolution && dialog.open) dialog.close();
    const owned = EVOLUTIONS.filter(e => g.evolutions[e.id]);
    $('evolutionLoadout').hidden = !owned.length;
    $('evolutionSummary').textContent = `Army evolutions · ${owned.reduce((sum, e) => sum + g.evolutions[e.id], 0)} chosen`;
    $('evolutionList').replaceChildren(...owned.map(e => {
      const row = document.createElement('p');
      const title = document.createElement('strong');
      title.style.color = e.color; title.textContent = `${e.name} · Rank ${g.evolutions[e.id]}`;
      const description = document.createElement('span');
      description.textContent = evolutionDescription(e.id, g.evolutions[e.id]);
      row.append(title, description); return row;
    }));
  }

  setPlacing(id) {
    this.placingKind = id || null;
    this.syncPreview();
    if (id) this.newCards.delete(id);
    document.querySelectorAll('[data-build]').forEach((b) => {
      b.classList.toggle('card--on', b.dataset.build === id);
      b.classList.toggle('card--new', this.newCards.has(b.dataset.build));
    });
  }

  /** Locked specialists stay off the build bar until their round, so new players start with a short list. */
  syncRoster() {
    const g = this.game;
    let shown = 0;
    document.querySelectorAll('[data-build]').forEach((b) => {
      const open = g.isUnlocked(b.dataset.build);
      b.hidden = !open;
      if (!open) this.newCards.delete(b.dataset.build);
      b.classList.toggle('card--new', this.newCards.has(b.dataset.build));
      if (open) shown++;
    });
    $('buildBar').dataset.cols = String(Math.max(3, Math.ceil(shown / 2)));
    $('buildBar').style.setProperty('--cols', $('buildBar').dataset.cols);
  }

  /** A slim strip at the top of the battlefield for what needs attention now. One at a time. */
  callout(title, note, kind = 'unit') {
    const el = $('callout');
    $('calloutTitle').textContent = title;
    $('calloutNote').textContent = note;
    el.className = `callout callout--${kind}`;
    el.hidden = true;
    void el.offsetWidth;   // restart the pop animation
    el.hidden = false;
    clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => { el.hidden = true; }, 2000);
  }

  showUnit(kind, tier, entity) {
    this.inspect = { kind, tier, entity };
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('tab--active', b.dataset.unit === kind));
    document.querySelector('.panel').dataset.faction = kind;
    this.portrait.show(OWN_PORTRAIT.has(entity?.breedId) ? entity.breedId : entity?.kind === 'core' || entity?.kind === 'hive' ? entity.kind : kind, entity?.kind === 'core' ? this.game.baseLevel : tier);
    this.renderStats();
  }

  /** A build card under the pointer, or the unit being placed, shows its stats without changing the selection. */
  syncPreview() {
    const kind = [this.hoverKind, this.placingKind].find(id => UNITS[id]) || null;
    if (kind === this.preview) return;
    this.preview = kind;
    this.renderStats();
  }

  /** The corner card repeats the panel's numbers, so the two can never disagree. */
  syncUnitCard() {
    const entity = this.preview ? null : this.inspect.entity;
    $('unitCard').hidden = !this.preview && !entity;
    if ($('unitCard').hidden) return;
    const note = this.preview ? `${BUILD[this.preview].cost} minerals` : $('selCount').textContent;
    $('cardName').textContent = $('pName').textContent;
    $('cardRole').textContent = [$('pRole').textContent, note].filter(Boolean).join(' · ');
    $('cardStats').innerHTML = [...$('stats').querySelectorAll('.stat')]
      .map(row => [row.querySelector('.stat__k').textContent, row.querySelector('.stat__v').textContent])
      .filter(([label]) => !entity || label !== 'Hit Points')   // the health bar shows these live
      .map(([label, value]) => `<div class="${value.length > 12 ? 'is-wide' : ''}"><span>${label}</span><b>${value}</b></div>`)
      .join('');
    this.paintUnitCard();
  }

  paintUnitCard() {
    const entity = this.preview ? null : this.inspect.entity;
    $('cardHealth').hidden = !entity;
    if (!entity) return;
    const pct = Math.max(0, Math.min(1, entity.hp / entity.maxHp));
    $('cardHealthBar').style.width = pct * 100 + '%';
    $('cardHealthBar').style.background = pct > 0.55 ? '#2fae62' : pct > 0.25 ? '#b9862a' : '#c23f35';
    $('cardHealthText').textContent = `${Math.ceil(entity.hp)} / ${Math.round(entity.maxHp)}`;
  }

  renderStats() {
    const { kind, tier, entity } = this.preview ? { kind: this.preview, tier: 0, entity: null } : this.inspect;
    const g = this.game;

    if (entity?.kind === 'core' || entity?.kind === 'hive') {
      const hive = entity.kind === 'hive';
      $('pName').textContent = hive ? 'Rift Hive' : `Ridge Relay · Upgrade ${g.baseLevel}`;
      $('pRole').textContent = hive ? (g.match ? `Destroy it to win · ${entity.reward} minerals` : `Level ${entity.upgrades + 1} · grows in ${Math.ceil(HIVE_RAID.evolutionInterval - entity.evolutionT)}s · ${entity.reward} minerals`) : 'Army research / piercing laser';
      $('pFaction').textContent = hive ? 'The Rift Brood' : 'Breachline Compact';
      $('pBio').textContent = hive && g.match ? 'The swarm comes from here. Destroy every hive to win the match. Attack (A) sends the whole army.' : hive ? 'This brood egg evolves every ' + HIVE_RAID.evolutionInterval * HIVE_RAID.broodEvery + ' combat seconds, hatching a larger swarm each time. Destroy it to stop reinforcements and earn minerals. Attack (A) sends the whole army. Destroy every enemy base to finish the round. Surviving bases keep evolving until you destroy them.' : `Upgrade the base to raise its own health and boost every current and future unit. ${g.laserGuns > 1 ? 'The cannon has two lasers. Each charges for 90 seconds on its own rail, and they fire one at a time at different targets.' : `The cannon tracks enemies and automatically fires a piercing laser every 90 seconds when a target is available. A second laser comes online at base level ${BASE_LASER.twinLevel}.`} Upgrades and energy carry across rounds.`;
      if (hive && g.hivestorm) $('pBio').textContent += ' ' + g.hivestorm.summary(entity);
      $('pQuote').textContent = '';
      $('stats').innerHTML = statRow('Hit Points', Math.ceil(entity.hp) + ' / ' + entity.maxHp, entity.hp / entity.maxHp, '#5ef08a');
    } else if (entity?.kind === 'wall') {
      $('pName').textContent = BUILD.wall.name;
      $('pRole').textContent = 'Fortification';
      $('pFaction').textContent = 'Breachline Compact';
      $('pBio').textContent = BUILD.wall.desc;
      $('pQuote').textContent = '';
      $('stats').innerHTML = statRow('Hit Points', Math.ceil(entity.hp) + ' / ' + entity.maxHp, entity.hp / entity.maxHp, '#5ef08a');
    } else if (entity?.kind === 'scv' || entity?.kind === 'bunker') {
      const bunker = entity.kind === 'bunker';
      $('pName').textContent = bunker ? 'Bunker' : 'Patch Rig';
      $('pRole').textContent = bunker ? `${entity.garrison.length} / 2 garrisoned` : (entity.dead ? 'Destroyed' : 'Field Repair');
      $('pFaction').textContent = 'Breachline Compact';
      $('pBio').textContent = bunker
        ? 'Select Troopers, then right-click the bunker. Each Trooper operates one of the two cannons: +50% damage and +2 range. When the bunker falls, both Troopers emerge and keep fighting.'
        : 'Right-click a damaged wall or a downed Trooper to fix it, or the ground to move. Keep it out of the breach.';
      $('pQuote').textContent = bunker ? '"Hold this corridor."' : '"Tools ready. Keep me covered."';
      $('stats').innerHTML = statRow('Hit Points', Math.ceil(entity.hp) + ' / ' + entity.maxHp, entity.hp / entity.maxHp, '#5ef08a');
    } else if (UNITS[kind]) {
      const spec = UNITS[kind];
      const base = spec.tiers[tier];
      const s = { hp: base.hp, damage: base.damage, attackSpeed: base.attackSpeed, range: base.range, armor: spec.info.armor, moveSpeed: spec.speed };
      if (entity) {
        Object.assign(s, entity.stats);
        s.range = entity.attackRange;
        s.damage = entity.attackDamage;
        if (entity.bunker?.lastStandT > 0) s.attackSpeed /= EVOLUTION_RULES.standFireRate;
      }
      else {
        if (spec.armory) for (const u of g.marineUpgrades) u.apply(s);
        applyBaseUpgrade(s, g.baseLevel);
      }
      const shots = spec.shots;

      $('pName').textContent = spec.info.name;
      $('pRole').textContent = spec.tiers.length > 1
        ? `${base.rank} · Tier ${tier + 1} of ${spec.tiers.length}`
        : spec.info.role;
      $('pFaction').textContent = spec.info.faction;
      $('pBio').textContent = spec.info.bio + (g.isUnlocked(kind) ? '' : ` Unlocks in Round ${BUILD[kind].unlock}.`);
      const evolution = kind === 'tank' ? 'siege' : kind === 'goliath' ? 'chain' : null;
      if (evolution && g.evolutions[evolution]) {
        $('pBio').textContent += ` ${EVOLUTIONS.find(e => e.id === evolution).name} · Rank ${g.evolutions[evolution]}. ${evolutionDescription(evolution, g.evolutions[evolution])}`;
        if (kind === 'tank' && entity) $('pRole').textContent += entity.siegeDeployed ? ' · SIEGE DEPLOYED' : ' · MOBILE';
      }
      if (entity?.sieged) $('pRole').textContent += entity.siegeReady ? ' · SIEGE MODE' : ' · DEPLOYING';
      else if (entity?.defend) $('pRole').textContent += ' · DEFENDING';
      $('pQuote').textContent = spec.info.quote;
      const accent = spec.info.accent;
      $('stats').innerHTML =
        statRow('Hit Points', Math.round(s.hp), s.hp / 380, '#5ef08a') +
        statRow(spec.heals ? 'Heal' : 'Damage', shots > 1 ? Number(s.damage.toFixed(1)) + ' ×' + shots : Number(s.damage.toFixed(1)), (s.damage * shots) / 50, spec.heals ? '#7dffb0' : '#f0b23c') +
        statRow('Armour', s.armor, s.armor / 4, '#9aa3a8') +
        statRow(spec.heals ? 'Heal Rate' : 'Fire Rate', (1 / s.attackSpeed).toFixed(2) + '/s', (1 / s.attackSpeed) / 3.5, '#f0b23c') +
        statRow('Range', s.range.toFixed(1) + ' tiles', s.range / 8, accent) +
        (spec.splash ? statRow('Blast', (spec.splash + (entity?.siegeDeployed ? EVOLUTION_RULES.siegeSplash : 0)).toFixed(2) + ' tiles', spec.splash / 2, accent) : '') +
        statRow('Targets', spec.heals ? 'Allies' : spec.flame ? 'Ground · cone' : spec.pierce ? 'Largest · ignores armour' : spec.targetsAir === false ? 'Ground' : 'Ground + Air', 1, accent) +
        (spec.mines && g.minefield ? statRow('Mines', (entity ? g.minefield.count(entity) + ' of ' + spec.mines.count + ' left' : spec.mines.count + ' on placement') + ' · ' + spec.mines.damage + ' each', 1, '#ff8a7a') : '') +
        (kind === 'cruiser' ? statRow('Yamato', `${Math.round(YAMATO.damage * s.damage / CRUISER_TIERS[0].damage)} + splash · ${YAMATO.cooldown}s`, 1, '#ffbd69') : '') +
        statRow('Move Speed', entity?.sieged ? 'Locked' : spec.mobile ? s.moveSpeed.toFixed(1) + ' t/s' : 'Emplaced', entity?.sieged ? 0 : s.moveSpeed / 3, accent);
    } else {
      const b = entity?.breed || BREEDS.zergling;
      $('pName').textContent = b.name;
      $('pRole').textContent = b.role;
      $('pFaction').textContent = ZERG_INFO.faction;
      $('pBio').textContent = b.bio ? b.bio : b.id === 'maw' ? 'Burrowing ambusher. The ground shakes under an exposed ground unit, then it erupts and swallows the nearest one still standing there. Move out of the ring to dodge. Kill it before it dives and the unit is spat back out; aircraft and bunker troops are out of its reach.' : b.id === 'ultralisk' ? 'Armoured siege beast. Sweeping tusks hit exposed ground defenders in a frontal arc and deal 60% bonus damage to walls and bunkers. Cannot hit aircraft. Counter with Yamato and armour-piercing Spectres; keep infantry spread out.' : ZERG_INFO.bio;
      $('pQuote').textContent = ZERG_INFO.quote;
      const hp = entity ? entity.maxHp : b.hp;
      $('stats').innerHTML =
        statRow('Hit Points', hp, hp / 280, '#5ef08a') +
        statRow('Damage', b.damage, b.damage / 36, '#f0b23c') +
        statRow('Armour', b.armor, b.armor / 4, '#9aa3a8') +
        statRow('Attack Rate', (1 / b.attackSpeed).toFixed(2) + '/s', (1 / b.attackSpeed) / 3.5, '#f0b23c') +
        statRow('Range', b.range.toFixed(1) + ' tiles', b.range / 8, '#c06bff') +
        statRow('Move Speed', b.speed.toFixed(2) + ' t/s', b.speed / 4, '#c06bff');
    }

    this.syncUnitCard();
    this.syncActions();
  }

  syncActions() {
    const e = this.inspect.entity;
    const g = this.game;
    this.syncYamato();
    const up = $('btnUpgrade'), sell = $('btnSell'), stim = $('btnStim'), eject = $('btnEject');
    const isGun = e && UNITS[e.kind];
    const isMine = e && (isGun || e.kind === 'wall' || e.kind === 'bunker');

    sell.hidden = !isMine || !!e.isHero;
    up.hidden = !(isGun && e.tiers.length > 1 && !e.downed);
    stim.hidden = !(e && e.spec?.canStim);
    eject.hidden = !(e && e.bunker);
    if (e?.spec?.canStim) {
      stim.disabled = !g.stimUnlocked || e.dead || e.downed || e.silenceT > 0 || e.stimT > 0 || e.hp <= OVERDRIVE.hpCost;
      stim.textContent = g.stimUnlocked ? (e.stimT > 0 ? 'Overdriving' : 'Overdrive (F)') : 'Overdrive locked · 20 kills';
    }

    if (isGun && e.tiers.length > 1) {
      const cost = e.upgradeCost;
      if (cost == null) {
        up.disabled = true;
        up.textContent = 'Max Rank';
      } else {
        up.disabled = g.minerals < cost;
        up.textContent = `Promote to ${e.tiers[e.tier + 1].rank} · ${cost}`;
      }
    }
    if (isMine) {
      const base = e.kind === 'wall' ? BUILD.wall.cost : e.kind === 'bunker' ? BUILD.bunker.cost : e.invested;
      const v = Math.round(base * ECON.refundRate);
      sell.disabled = !['build', 'brief'].includes(g.state);
      sell.textContent = `Salvage · +${v}`;
    }
  }

  sync() {
    const g = this.game;
    $('rMinerals').textContent = g.minerals;
    $('rWave').textContent = g.level;
    this.syncMatch();
    this.updateAssault();
    this.syncBase();
    this.syncYamato();
    if (this.inspect.entity?.kind === 'hive') this.renderStats();
    $('rKills').textContent = g.kills;
    this.syncRoster();
    this.syncStreak();
    const pct = Math.max(0, g.core.hp / g.core.maxHp);
    $('rCore').textContent = Math.ceil(pct * 100) + '%';
    $('rCore').style.color = pct > 0.5 ? '' : pct > 0.25 ? '#f0b23c' : '#ff5a4a';

    $('treasure').hidden = !g.treasureLoot.length;
    const silver = g.treasureLoot.filter(item => item.boxType === 'silver').length;
    const gold = g.treasureLoot.length - silver;
    $('treasureSummary').textContent = `Auto upgrades · ▣ ${silver} silver · ▣ ${gold} gold`;
    const lootCounts = new Map();
    for (const item of g.treasureLoot) {
      const key = `${item.boxType}:${item.id}:${item.expiresAfterLevel}`;
      const entry = lootCounts.get(key);
      if (entry) entry.count++;
      else lootCounts.set(key, { item, count: 1 });
    }
    $('treasureNote').replaceChildren(...[...lootCounts.values()].map(({ item, count }) => {
      const row = document.createElement('div');
      row.className = `treasure__item treasure__item--${item.boxType}`;
      const duration = item.boxType === 'gold' ? 'Permanent this run' : `Active through Round ${item.expiresAfterLevel}`;
      row.textContent = `▣ ${item.boxType === 'gold' ? 'Gold' : 'Silver'} · ${item.effect} ×${count} · ${duration}`;
      return row;
    }));
    const next = g.nextArmory;
    $('armoryLabel').textContent = next ? next.name : 'All tech unlocked';
    $('armoryNote').textContent = next ? `${next.effect} · ${g.kills}/${next.kills} kills` : 'Maximum loadout';
    $('armoryFill').style.width = next
      ? Math.min(100, (g.kills / next.kills) * 100) + '%'
      : '100%';

    $('btnPause').disabled = g.ended || !$('intro').hidden;
    $('btnPause').title = `${g.paused ? 'Resume' : 'Pause'} game (Space)`;
    $('btnPause').textContent = g.paused ? 'Resume' : 'Pause';
    $('btnPause').setAttribute('aria-pressed', String(g.paused));
    this.syncAir();
    $('btnScv').hidden = !g.scv?.dead;
    $('btnScv').disabled = g.minerals < ECON.scvCost;
    $('btnScv').textContent = `Rebuild Patch Rig · ${ECON.scvCost}`;

    document.querySelectorAll('[data-build]').forEach((b) => {
      const spec = BUILD[b.dataset.build];
      const limited = g.atUnitLimit(spec.id);
      b.disabled = limited;
      b.title = limited ? `${spec.name} · Maximum ${spec.maxActive} active units` : `${spec.name} · ${spec.cost} minerals (${spec.key})`;
      b.classList.toggle('card--poor', limited || g.minerals < spec.cost);
    });

    this.renderStats();
    this.syncCommands();
  }

  /** Multi-select grid in the inspector: one chip per unit, with its health. */
  setSelection(list) {
    this.selList = list.slice(0, 24);
    const grid = $('selGrid');
    grid.hidden = list.length < 2;
    $('selCount').textContent = list.length > 1 ? `${list.length} selected` : '';
    grid.innerHTML = list.length < 2 ? '' : this.selList.map((e, i) => `
      <button class="chip chip--${e.kind}" data-i="${i}" title="${e.kind === 'scv' ? 'Patch Rig' : UNITS[e.kind]?.info.name || e.kind}">
        <span class="chip__icon">${CHIP[e.kind] || '?'}</span>
        <span class="chip__hp"><i></i></span>
      </button>`).join('');
    this.paintChips();
    this.syncCommands();
    this.syncUnitCard();
  }

  paintChips() {
    const bars = $('selGrid').querySelectorAll('.chip__hp i');
    this.selList.forEach((e, i) => {
      const bar = bars[i];
      if (!bar) return;
      bar.closest('.chip').classList.toggle('chip--guard', !!e.defend);
      const pct = Math.max(0, e.hp / e.maxHp);
      bar.style.width = pct * 100 + '%';
      bar.style.background = pct > 0.55 ? '#5ef08a' : pct > 0.25 ? '#f0b23c' : '#ff5a4a';
    });
  }

  setArmed(id, on) {
    document.querySelector(`[data-cmd="${id}"]`)?.classList.toggle('cmd--armed', !!on);
  }

  /** Grey out commands that make no sense for what's selected right now. */
  syncCommands() {
    const g = this.game;
    const sel = g.selection || [];
    const units = sel.filter(unitLike);
    const primary = g.selected;
    const fighting = ['wave', 'brief', 'raid'].includes(g.state);
    const set = (id, on, label) => {
      const b = document.querySelector(`[data-cmd="${id}"]`);
      if (!b) return;
      b.disabled = !on;
      if (label) b.querySelector('.cmd__label').textContent = label;
    };
    set('attack', !g.ended && !g.pendingEvolution && g.gunners.some(u => !u.dead && !u.downed));
    document.querySelector('[data-cmd="attack"]').title = 'Send the whole army to destroy enemy bases (A). Shift+A: attack-move selected units to a clicked point.';
    set('stop', units.length > 0);
    const guards = units.filter((u) => UNITS[u.kind]);
    const guarding = guards.length > 0 && guards.every((u) => u.defend);
    set('defend', guards.length > 0, guarding ? 'Defending' : 'Defend');
    const defendButton = document.querySelector('[data-cmd="defend"]');
    defendButton.classList.toggle('cmd--on', guarding);
    defendButton.title = guarding ? 'Release the selected units so they join the army attack again (D).'
      : 'Keep the selected units home: they hold their ground and defend when the army attacks (D). Hammers lock into siege mode: they stop moving, reach farther and hit 50% harder.';
    set('air', fighting && g.airStrikeReady, fighting && !g.airStrikeReady ? `Air ${Math.ceil(g.airStrikeCd)}s` : 'Air Strike');
    set('stim', g.stimUnlocked && units.some((u) => u.kind === 'marine' && u.stimT <= 0 && u.silenceT <= 0 && u.hp > OVERDRIVE.hpCost));
    const cost = primary && UNITS[primary.kind] && !primary.downed ? primary.upgradeCost : null;
    set('promote', cost != null && g.minerals >= cost);
    const mine = primary && (UNITS[primary.kind] || primary.kind === 'wall' || primary.kind === 'bunker');
    set('salvage', ['build', 'brief'].includes(g.state) && !!mine && !primary.isHero);
    set('army', g.gunners.some(unitLike));
    set('scv', !!g.scv && !g.scv.dead);
    set('wave', fighting && !!g.lastAlert, 'Last Alert');
  }

  hideReel() { this.say(''); }

  /** Game over: your run, and the leaderboard with your row highlighted. */
  showBanner({ name, score, level, kills, rank, online, scores, best, daily }) {
    $('banner').classList.remove('is-match');   // a Skirmish result hides the score card and board
    $('bannerTitle').textContent = 'Outpost Overrun';
    $('bannerTitle').classList.remove('is-win');
    const place = rank ? ` · #${rank} ${online ? 'worldwide' : 'on this device'}` : '';
    const streak = this.game.bestStreak >= 10 ? ` Longest streak: ×${this.game.bestStreak}.` : '';
    $('bannerText').textContent = `${daily ? `Daily #${daily} · ` : ''}${name}, you killed ${score.toLocaleString()} bugs and held to level ${level}${place}. Your best: ${best.toLocaleString()} kills.${streak}`;
    this.renderBoard($('bannerBoard'), scores, { name, score });
    $('banner').hidden = false;
  }

  /** Fill a leaderboard list. `you` highlights the matching row. */
  renderBoard(el, scores, you = null) {
    el.innerHTML = '';
    let marked = false;
    for (const s of scores) {
      const li = document.createElement('li');
      if (you && !marked && s.name === you.name && s.score === you.score) { li.className = 'is-you'; marked = true; }
      const n = document.createElement('span'); n.className = 'board__name'; n.textContent = s.name;
      const l = document.createElement('span'); l.className = 'board__lvl'; l.textContent = `L${s.level}`;
      const v = document.createElement('span'); v.className = 'board__score'; v.textContent = `${Number(s.score).toLocaleString()} kills`;
      li.append(n, l, v);
      el.append(li);
    }
  }

  hideBanner() { $('banner').hidden = true; }

  /** Skirmish objective at the top of the battlefield: hives left, wave, time to the next one. */
  syncMatch() {
    const m = this.game.match, hud = $('matchHud');
    const showing = !!m && $('intro').hidden && !this.game.ended;
    hud.hidden = !showing;
    if (!showing) return;
    const fighting = this.game.state === 'wave';
    const text = m.readout?.() ?? `SURVIVAL · HIVES ${m.hivesLeft}/${m.hives} · WAVE ${this.game.level} · ${fighting ? `NEXT ${clock(Math.ceil(m.nextT))}` : 'STAND BY'}`;
    if (hud.textContent !== text) hud.textContent = text;
    hud.classList.toggle('is-soon', fighting && m.nextT <= 5);
  }

  /** A match result: time to win (or how far it got), with the score card and kills board hidden. */
  showMatchBanner({ name, won, seconds, wave, kills, hives, destroyed, corePct, best, previousBest, improved }) {
    const killed = `${kills.toLocaleString()} bug${kills === 1 ? '' : 's'} killed`;
    $('banner').classList.add('is-match');
    $('bannerTitle').textContent = won ? 'Canyon Cleared' : 'Outpost Overrun';
    $('bannerTitle').classList.toggle('is-win', won);
    $('bannerText').textContent = won
      ? `${name}, you destroyed ${hives === 1 ? 'the hive' : hives === 2 ? 'both hives' : `all ${hives} hives`} in ${clock(seconds)}, on wave ${wave}, with ${killed} and the relay at ${corePct}%. `
        + (!improved ? `Your best: ${clock(best)}.` : previousBest != null ? `New best time: ${clock(previousBest)} before.` : 'First win on this setup.')
      : `${name}, the relay fell on wave ${wave} after ${clock(seconds)}. ${destroyed} of ${hives} hive${hives === 1 ? '' : 's'} destroyed, ${killed}. `
        + (best != null ? `Your best win: ${clock(best)}.` : 'Destroy every hive to win.');
    $('shareStatus').textContent = won ? 'Play again on the same canyon to beat your time.'
      : 'Same canyon on a rematch. Push before the hives outgrow you, and leave defenders at home (D).';
    $('banner').hidden = false;
    this.syncMatch();
  }

  say(html) {
    this.line = html;
    const el = $('status');
    if (el) el.innerHTML = html;
  }

  tip(html) { this.say(html); }

  /** One short message above the build dock. The newest replaces the last, but routine news never cuts off a warning. */
  toast(title, note = '', kind = '', ms = 3000) {
    this.say(`<b>${title}.</b> ${note}`);
    const box = $('toasts');
    if (kind !== 'warn' && box.lastElementChild?.classList.contains('toast--warn')) return;
    box.replaceChildren();
    const el = document.createElement('div');
    el.className = `toast${kind ? ` toast--${kind}` : ''}`;
    const head = document.createElement('b'); head.textContent = title;
    const body = document.createElement('span'); body.textContent = note;
    el.append(head, body);
    box.append(el);
    setTimeout(() => el.remove(), Math.min(ms, kind === 'warn' ? 4000 : 3000));
  }

  syncStreak() {
    const g = this.game, el = $('rStreak');
    el.hidden = g.streak < 5;
    if (!el.hidden) el.textContent = `×${g.streak}`;
  }

  setAirArmed(on) {
    $('btnAir').classList.toggle('btn--armed', !!on);
    this.setArmed('air', on);
  }

  syncYamato() {
    const u = this.inspect.entity, g = this.game, btn = $('btnYamato');
    btn.hidden = !u || u.kind !== 'cruiser' || u.dead;
    if (btn.hidden) return;
    btn.textContent = u.yamatoLock ? `Yamato charging · ${u.yamatoCharge.toFixed(1)}s`
      : u.yamatoCd > 0 ? `Yamato · ${Math.ceil(u.yamatoCd)}s` : 'Fire Yamato (Shift+Z)';
    btn.disabled = g.paused || !!g.pendingEvolution || !['wave', 'raid'].includes(g.state) || u.downed || u.silenceT > 0 || u.yamatoCd > 0 || !!u.yamatoLock || !yamatoTarget(u, g, true);
    btn.title = `Auto-fires against heavy targets. Shift+Z: attack target first, otherwise strongest enemy within ${YAMATO.range} tiles. ${YAMATO.charge}s charge, ${YAMATO.cooldown}s cooldown. Damage scales with upgrades.`;
  }

  syncAir() {
    const g = this.game;
    const btn = $('btnAir');
    const fighting = ['wave', 'brief', 'raid'].includes(g.state);
    const ready = g.airStrikeReady;
    btn.disabled = !fighting || !ready;
    if (!fighting) btn.textContent = 'Strike';
    else if (!ready) btn.textContent = `Strike ${Math.ceil(g.airStrikeCd)}s`;
    else btn.textContent = 'Strike';
  }


  syncBase() {
    const g = this.game;
    // Base research and the laser live in the inspector: click the Ridge Relay to see them.
    $('baseActions').hidden = this.inspect.entity?.kind !== 'core' || g.ended;
    if (g.laserReady && !this.laserAnnounced && ['wave', 'raid'].includes(g.state)) {
      this.toast('Laser ready', 'Auto-fire armed. The cannon fires when an enemy is available.', 'unlock', 5000);
    }
    this.laserAnnounced = g.laserReady;
    const upgrading = g.baseUpgrading, left = Math.ceil(g.baseUpgradeT);
    const done = upgrading ? Math.round((1 - g.baseUpgradeT / g.baseUpgradeTime) * 100) : 0;
    $('btnBaseUpgrade').textContent = upgrading ? `Upgrading base · ${left}s` : `Upgrade base · ${g.baseUpgradeCost} minerals`;
    $('btnBaseUpgrade').disabled = upgrading || g.minerals < g.baseUpgradeCost || g.ended;
    // The button fills as the work goes on.
    $('btnBaseUpgrade').style.backgroundImage = upgrading
      ? `linear-gradient(90deg, rgba(255, 211, 106, 0.45) ${done}%, rgba(255, 211, 106, 0.08) ${done}%)` : '';
    const bonus = Math.round(g.baseLevel * BASE_UPGRADE.bonus * 100);
    const next = CORE_STAGES[g.baseLevel];
    $('baseBonus').textContent = upgrading
      ? `Lv ${g.baseLevel} → ${g.baseLevel + 1}${g.paused ? ' · paused' : ''}${next ? ' · ' + next : ''}`
      : `Lv ${g.baseLevel} · +${bonus}% HP / damage${incomeTier(g.baseLevel) ? ` · +${incomeMinerals(incomeTier(g.baseLevel)) / BASE_INCOME.interval} minerals/s · ${incomeTier(g.baseLevel)} Trooper${incomeTier(g.baseLevel) === 1 ? '' : 's'}/${BASE_INCOME.troopEvery}s` : ''}${g.plasma ? ' · ' + g.plasma.summary() : ''}`;
    $('btnBaseUpgrade').title = `Each level: +15% health for the base and all units, +15% damage for all combat units, and a visible addition to the base${next ? ' (next: ' + next + ')' : ''}. Base level ${BASE_LASER.twinLevel} adds a second laser. Fully repairs the base when it finishes. Takes ${g.baseUpgradeTime}s to build. Applies to current and future units; lasts for this run.`;
    const aiming = $('btnLaser').getAttribute('aria-pressed') === 'true';
    const charges = g.laserGuns > 1 ? [g.laserCharge, g.laserCharge2] : [g.laserCharge];
    const fullest = Math.max(...charges);
    $('btnLaser').textContent = aiming ? 'Cancel laser aim' : g.laserReady ? 'Fire laser (Shift+R)' : `Laser · ${charges.map(c => Math.floor(c / BASE_LASER.chargeTime * 100) + '%').join(' / ')}`;
    $('btnLaser').disabled = g.paused || !g.laserReady || !['wave', 'raid'].includes(g.state);
    $('btnLaser').style.setProperty('--charge', `${fullest / BASE_LASER.chargeTime * 100}%`);
    $('laserHint').textContent = aiming ? 'Click a direction from your base · Esc cancels' : g.laserReady ? 'Auto-fire armed · tracking enemies · 600 piercing damage' : `${Math.ceil(BASE_LASER.chargeTime - fullest)}s to auto-fire · tracks enemies`;
    const waiting = g.lastArmy?.length || 0;
    $('btnRedeploy').hidden = !waiting || !$('intro').hidden || !['build', 'brief', 'wave'].includes(g.state);
    if (waiting) {
      $('btnRedeploy').textContent = `Redeploy army (Shift+D) · ${waiting} unit${waiting === 1 ? '' : 's'}`;
      $('btnRedeploy').title = `Rebuild last round's units and ranks at the new defense line for ${g.lastArmy.reduce((sum, u) => sum + u.invested, 0)} minerals`;
    }
    if (g.state !== 'raid') {
      clearTimeout(this.raidNoticeTimer);
      $('raidNotice').hidden = true;
    }
  }

  updateAssault() {
    const g = this.game, a = g.assault;
    const playing = $('intro').hidden && !g.ended;
    $('battleReadouts').hidden = !playing || (!a.plan && !g.treasureLoot.length && !Object.keys(g.evolutions).length);
    $('assaultHud').hidden = !playing || !a.plan;
    if (!a.plan || !playing) return;
    const ratio = a.boss ? Math.max(0, a.boss.hp / a.boss.maxHp) : 1;
    $('bossKicker').textContent = `MILESTONE / ${g.level} · ${a.cleared ? 'DEFEATED' : a.enraged ? 'ENRAGED' : a.plan.difficulty + ' BOSS'}`;
    $('bossName').textContent = a.plan.name;
    $('bossHealth').textContent = a.boss ? `${Math.ceil(a.boss.hp).toLocaleString()} / ${a.boss.maxHp.toLocaleString()}` : 'INBOUND';
    $('bossFill').style.width = (ratio * 100) + '%';
    $('bossMeter').setAttribute('aria-valuenow', Math.round(ratio * 100));
    $('assaultHud').classList.toggle('is-enraged', a.enraged && !a.cleared);
    $('assaultHud').classList.toggle('is-cleared', a.cleared);
    $('bossStatus').textContent = a.status;
    $('btnLocateBoss').disabled = !a.boss || a.boss.dead;
    const mark = a.marks[0];
    $('bossAttack').textContent = a.cleared ? 'AIR STRIKE RECHARGED'
      : mark ? `${mark.spell ? mark.spell.toUpperCase() : "IMPACT"} / ${Math.max(0, mark.t).toFixed(1)}s · MOVE!`
      : !a.boss ? (a.pending && g.state === 'wave' ? `CONTACT / ${Math.max(0, 6 - a.elapsed).toFixed(1)}s` : 'PREPARE YOUR DEFENSE')
      : `BOMBARDMENT / ${Math.ceil(a.strikeT)}s · MAGIC / ${Math.ceil(a.spellT)}s`;
    $('bossAdds').textContent = a.boss && !a.cleared ? `REINFORCEMENTS / ${Math.ceil(a.reinforceT)}s` : `BOUNTY / +${a.plan.reward}`;
  }

  update(dt) {
    this.portrait.update(dt);
    this.pendingHudTime = (this.pendingHudTime || 0) + dt;
    if (this.pendingHudTime < 0.1) return;
    dt = this.pendingHudTime;
    this.pendingHudTime = 0;
    this.syncMatch();
    this.updateAssault();
    this.syncBase();
    this.syncYamato();
    if (this.inspect.entity?.kind === 'hive') this.renderStats();
    const g = this.game;
    const pct = Math.max(0, g.core.hp / g.core.maxHp);
    $('rCore').textContent = Math.ceil(pct * 100) + '%';
    $('rCore').style.color = pct > 0.5 ? '' : pct > 0.25 ? '#f0b23c' : '#ff5a4a';
    $('rMinerals').textContent = g.minerals;
    $('rKills').textContent = g.kills;
    this.syncStreak();
    this.syncAir();
    this.chipT -= dt;
    if (this.chipT <= 0) {
      this.chipT = 0.2;
      this.paintChips();
      this.syncCommands();
      if (this.inspect.entity) this.renderStats();   // promotions, Overdrive and bunker bonuses change the numbers
    }
  }
}
