// Optional layer. The spells a hive learns when it is left alive: lightning, then a thunderstorm that
// follows your troops, then a blood bath that poisons them. They reach the whole map, so waiting at
// home is no answer; killing the hive is, and its spells die with it. The core reaches this only
// through `game.hivestorm?.…`, so a missing file costs the spells and nothing else. Tuning is
// `HIVE_STORM` in config.
import * as THREE from 'three';
import { HIVE_STORM as SPEC, hiveSpells, hiveSpellPower, hiveCastGap } from './config.js';

const TAU = Math.PI * 2;
const SKY = 11;                    // where the bolts come from
const CLOUD = 5.2;                 // the storm cloud, low enough to read as over the troops
const RAIN = 130;
const LOOK = {
  lightning: { colour: 0x9fdcff, title: 'HIVE LIGHTNING', note: 'Leave the blue ring · it stops when the hive dies' },
  storm: { colour: 0x6f8dff, title: 'THUNDERSTORM', note: 'It hunts your troops · scatter or destroy the hive' },
  blood: { colour: 0xff1f2e, title: 'BLOOD BATH', note: 'Poison · get out of the pool, a Medic cures it' }
};

const ringShape = new THREE.RingGeometry(0.93, 1, 56).rotateX(-Math.PI / 2);
const discShape = new THREE.CircleGeometry(1, 44).rotateX(-Math.PI / 2);

/** A disc that is solid in the middle and fades to nothing at the rim: the storm's shadow. */
const shadowShape = (() => {
  const shape = new THREE.RingGeometry(0.001, 1, 36, 4).rotateX(-Math.PI / 2);
  const p = shape.attributes.position, colours = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) colours[i * 4 + 3] = Math.min(1, Math.max(0, (1 - Math.hypot(p.getX(i), p.getZ(i))) / 0.5));
  return shape.setAttribute('color', new THREE.BufferAttribute(colours, 4));
})();

/** A pool with a ragged edge and splashes thrown clear of it, one tile in radius. */
const poolShape = (() => {
  const points = [], tints = [];
  const blob = (cx, cz, r, wobble, phase) => {
    const n = 40, edge = a => r * (1 + wobble * (Math.sin(a * 3 + phase) * 0.5 + Math.sin(a * 7 + phase * 2) * 0.3 + Math.sin(a * 13 + phase) * 0.2));
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU, b = (i + 1) / n * TAU, ra = edge(a), rb = edge(b);
      tints.push(0.28, 0.28, 0.28, 1, 1, 1, 1, 1, 1);      // black at the heart, bright where it is shallow
      points.push(cx, 0, cz, cx + Math.cos(b) * rb, 0, cz + Math.sin(b) * rb, cx + Math.cos(a) * ra, 0, cz + Math.sin(a) * ra);
    }
  };
  blob(0, 0, 0.9, 0.13, 1.3);
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * TAU + Math.sin(i * 5) * 0.3, d = 0.98 + (i % 3) * 0.07;
    blob(Math.cos(a) * d, Math.sin(a) * d, 0.035 + (i % 4) * 0.016, 0.12, i);
  }
  const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
  shape.computeVertexNormals();
  return shape;
})();

const flat = (shape, colour, extra = {}) => new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
  color: colour, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...extra
}));

/** One forked bolt as crossed ribbons: a single mesh whatever its shape. `path` is a list of points. */
function ribbon(paths, width) {
  const out = [];
  for (const { path, thin } of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], wa = width * thin * (1 - (i - 1) / path.length * 0.5), wb = width * thin * (1 - i / path.length * 0.5);
      for (const [ux, uz] of [[1, 0], [0, 1]]) {
        out.push(
          a[0] - ux * wa, a[1], a[2] - uz * wa, a[0] + ux * wa, a[1], a[2] + uz * wa, b[0] + ux * wb, b[1], b[2] + uz * wb,
          a[0] - ux * wa, a[1], a[2] - uz * wa, b[0] + ux * wb, b[1], b[2] + uz * wb, b[0] - ux * wb, b[1], b[2] - uz * wb
        );
      }
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
}

/** A crooked walk from `a` to `b` that always ends exactly on `b`. */
function crooked(a, b, steps, sway) {
  const path = [a];
  for (let i = 1; i < steps; i++) {
    const k = i / steps, s = sway * Math.sin(k * Math.PI);
    path.push([a[0] + (b[0] - a[0]) * k + (Math.random() - 0.5) * s, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k + (Math.random() - 0.5) * s]);
  }
  path.push(b);
  return path;
}

export class HiveStorm {
  constructor(game, ui) {
    this.game = game;
    this.ui = ui;
    this.told = new Set();        // each spell is explained once
    this.quiet = 0;               // the breath between two casts, shared by every hive
    this.bolts = [];
    this.storms = [];
    this.pools = [];
    this.poisonT = 0;
  }

  slow() { return this.game.match ? SPEC.matchSlow : 1; }
  spells(hive) { return hiveSpells(hive.upgrades, this.slow()); }

  /** One sentence for the hive's panel: what it can do now and what comes next. */
  summary(hive) {
    const known = this.spells(hive), next = SPEC.order.find(kind => !known.includes(kind));
    const names = { lightning: 'lightning', storm: 'thunderstorms', blood: 'poison blood baths' };
    const has = known.length ? `It strikes your troops anywhere with ${known.map(k => names[k]).join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : '';
    const soon = next ? `It learns ${names[next]} at level ${SPEC[next].unlock * this.slow() + 1}.` : '';
    return [has, soon].filter(Boolean).join(' ');
  }

  update(dt) {
    const g = this.game;
    if (!['wave', 'raid'].includes(g.state)) { this.clear(); return; }
    this.quiet -= dt;
    for (const hive of g.hives) {
      if (hive.dead) continue;
      const known = this.spells(hive);
      if (!known.length) continue;
      hive.stormT = (hive.stormT ?? 1) - dt;
      if (hive.stormT > 0 || this.quiet > 0) continue;
      // The newest spell first, then the others in turn.
      const turn = hive.stormTurn = (hive.stormTurn ?? -1) + 1;
      const kind = known[known.length - 1 - turn % known.length];
      const cast = this.cast(kind, hive);
      hive.stormT = cast ? hiveCastGap(hive.upgrades, this.slow()) : 1;
      if (cast) this.quiet = g.match ? SPEC.matchQuiet : SPEC.quiet;
    }
    this.advanceBolts(dt);
    this.advanceStorms(dt);
    this.advancePools(dt);
    this.poison(dt);
  }

  /** Troops in the open. Bunker crews are safe; only the blood stays on the ground. */
  exposed(ground = false) {
    const g = this.game;
    return [...g.gunners, g.scv].filter(u => u && !u.dead && !u.downed && !u.bunker && !u.swallowed && !(ground && u.flying));
  }

  /** The unit with the most others around it: a tight army is what these spells are for. */
  thickest(list, radius) {
    let best = null, most = 0;
    for (const u of list) {
      let n = Math.random() * 0.5;            // ties fall differently every time
      for (const v of list) if (Math.hypot(u.x - v.x, u.z - v.z) <= radius) n++;
      if (n > most) { most = n; best = u; }
    }
    return best;
  }

  cast(kind, hive) {
    const list = this.exposed(kind === 'blood');
    if (!list.length) return false;
    const spec = SPEC[kind], power = hiveSpellPower(kind, hive.upgrades, this.game.level, this.slow()) * (this.game.match ? SPEC.matchDamage : 1);
    const at = kind === 'lightning' ? list[Math.floor(Math.random() * list.length)] : this.thickest(list, spec.radius);
    if (kind === 'lightning') this.mark(hive, at.x, at.z, spec.radius, spec.telegraph, power, 1);
    else if (kind === 'storm') this.gather(hive, at, power);
    else this.bleed(hive, at, power);
    hive.hatchT = Math.max(hive.hatchT, 1.2);
    this.game.fx.ring({ x: hive.x, z: hive.z }, 3, LOOK[kind].colour);
    if (kind !== 'lightning') this.game.pings.push({ x: at.x, z: at.z, t: 0 });
    if (!this.told.has(kind)) {
      this.told.add(kind);
      this.ui?.callout(LOOK[kind].title, LOOK[kind].note, 'unit');
    }
    return true;
  }

  ground(x, z) { return (this.game.heightAt?.(x, z) || 0) + 0.06; }

  hurt(u, damage, x, z) {
    // A spell drains the plasma shield like any hit, but does not restart its wait to recharge: spells
    // reach every corner of the map, so otherwise the shield could never come back.
    const shield = this.game.plasma, quiet = shield?.sinceHit;
    u.takeDamage(Math.round(damage), this.game, Math.atan2(u.z - z, u.x - x));
    if (shield) shield.sinceHit = quiet;
  }

  /* ---------------- lightning ---------------- */

  /** A ring on the ground, then the bolt. `size` thins the bolts of a storm. */
  mark(hive, x, z, radius, telegraph, damage, size) {
    const ring = flat(ringShape, LOOK.lightning.colour, { blending: THREE.AdditiveBlending });
    ring.position.set(x, this.ground(x, z), z);
    ring.scale.setScalar(radius);
    this.game.scene.add(ring);
    this.bolts.push({ hive, x, z, radius, telegraph, t: 0, damage, size, ring });
  }

  advanceBolts(dt) {
    const g = this.game;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t += dt;
      const k = Math.min(1, b.t / b.telegraph);
      b.ring.material.opacity = 0.3 + k * 0.6 + Math.sin(b.t * 26) * 0.12;
      b.ring.scale.setScalar(b.radius * (1.35 - k * 0.35));      // closes on the spot as the bolt nears
      if (b.hive.dead) { this.drop(b.ring); this.bolts.splice(i, 1); continue; }
      if (Math.random() < dt * 14) {
        const a = Math.random() * TAU;
        g.fx.spawn(b.x + Math.cos(a) * b.radius, b.ring.position.y, b.z + Math.sin(a) * b.radius, 0, 1.6, 0, 0.3, 0.07, [0.6, 0.85, 1], { drag: 0.5 });
      }
      if (b.t < b.telegraph) continue;
      this.drop(b.ring);
      this.bolts.splice(i, 1);
      this.strike(b.x, b.z, b.size);
      for (const u of this.exposed()) if (Math.hypot(u.x - b.x, u.z - b.z) <= b.radius) this.hurt(u, b.damage, b.x, b.z);
    }
  }

  strike(x, z, size = 1) {
    const g = this.game, y = this.ground(x, z);
    const from = [x + (Math.random() - 0.5) * 3, SKY, z - 1 - Math.random() * 2];
    const main = crooked(from, [x, y, z], 11, 1.7), paths = [{ path: main, thin: 1 }];
    for (const at of [3, 5, 7]) {
      const p = main[at], a = Math.random() * TAU, d = 0.9 + Math.random() * 1.3;
      paths.push({ path: crooked(p, [p[0] + Math.cos(a) * d, p[1] - 1.4 - Math.random(), p[2] + Math.sin(a) * d], 4, 0.5), thin: 0.45 });
    }
    const group = new THREE.Group();
    for (const [width, color, opacity] of [[0.05, 0xffffff, 1], [0.2, 0x6fb8ff, 0.4]]) {
      const mesh = flat(ribbon(paths, width * size), color, { blending: THREE.AdditiveBlending, fog: false });
      mesh.material.opacity = mesh.userData.opacity = opacity;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
    g.scene.add(group);
    g.fx.beams.push({ group, life: 0.26, max: 0.26 });       // the effects clean it up like any beam
    g.fx.muzzleFlash({ x, y: y + 0.9, z }, 0);
    g.fx.sparks({ x, y: y + 0.1, z }, 0, Math.round(16 * size), [0.65, 0.85, 1], 6, TAU);
    g.fx.decal(x, z, 0.5 * size, 0x0b0d14, 0.6);
    if (size >= 1) g.stage.kick(1.6);
    g.sfx.thunder({ x, z });
  }

  /* ---------------- thunderstorm ---------------- */

  gather(hive, at, power) {
    const g = this.game, spec = SPEC.storm, group = new THREE.Group();
    const shadow = flat(shadowShape, 0x05070f, { vertexColors: true });
    const ring = flat(ringShape, LOOK.storm.colour, { blending: THREE.AdditiveBlending });
    shadow.scale.setScalar(spec.radius * 1.25);
    ring.scale.setScalar(spec.radius);
    ring.position.y = 0.01;
    const drops = new Float32Array(RAIN * 6), rain = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(drops, 3)),
      new THREE.LineBasicMaterial({ color: 0xbcd2ff, transparent: true, opacity: 0, depthWrite: false })
    );
    rain.frustumCulled = false;
    const fall = Array.from({ length: RAIN }, () => {
      const a = Math.random() * TAU, r = spec.radius * Math.sqrt(Math.random());
      return { x: Math.cos(a) * r, z: Math.sin(a) * r, y: Math.random() * CLOUD };
    });
    group.add(shadow, ring, rain);
    group.position.set(at.x, this.ground(at.x, at.z), at.z);
    g.scene.add(group);
    g.sfx.rumble(at);
    this.storms.push({ hive, x: at.x, z: at.z, t: 0, gap: 0, power, group, shadow, ring, rain, drops, fall, puff: 0 });
  }

  advanceStorms(dt) {
    const g = this.game, spec = SPEC.storm;
    for (let i = this.storms.length - 1; i >= 0; i--) {
      const s = this.storms[i], end = spec.telegraph + spec.seconds;
      s.t += dt;
      if (s.hive.dead) s.t = Math.max(s.t, end);              // the sky clears when its hive falls
      const over = s.t >= end, show = Math.min(1, s.t / spec.telegraph) * (over ? Math.max(0, 1 - (s.t - end) / 0.8) : 1);
      const list = this.exposed();
      if (!over) {                                            // it drifts after whoever is closest to it
        let near = null, best = spec.sight;
        for (const u of list) { const d = Math.hypot(u.x - s.x, u.z - s.z); if (d < best) { best = d; near = u; } }
        if (near && best > 0.2) {
          const step = Math.min(best, spec.speed * dt) / best;
          s.x += (near.x - s.x) * step; s.z += (near.z - s.z) * step;
        }
      }
      s.group.position.set(s.x, this.ground(s.x, s.z), s.z);
      s.shadow.material.opacity = 0.62 * show;
      s.ring.material.opacity = (0.4 + Math.sin(s.t * 8) * 0.12) * show;
      s.rain.material.opacity = 0.7 * show;
      s.fall.forEach((d, n) => {
        d.y -= 15 * dt;
        if (d.y < 0) d.y += CLOUD;
        s.drops.set([d.x, d.y, d.z, d.x + 0.08, d.y + 0.65, d.z], n * 6);
      });
      s.rain.geometry.attributes.position.needsUpdate = true;
      s.puff += dt * 18 * show;
      for (; s.puff >= 1; s.puff--) {                         // thin, so the troops stay readable below
        const a = Math.random() * TAU, r = spec.radius * 0.95 * Math.sqrt(Math.random());
        g.fx.spawn(s.x + Math.cos(a) * r, CLOUD + Math.random() * 0.6, s.z + Math.sin(a) * r, -Math.sin(a) * 0.9, 0, Math.cos(a) * 0.9,
          1.6, 2.3, [0.1, 0.12, 0.19], { dark: true, drag: 0.2, grow: 0.4, peak: 0.5, turb: 0.5 });
      }
      if (over) {
        if (show <= 0) { this.dropStorm(s); this.storms.splice(i, 1); }
        continue;
      }
      if (s.t < spec.telegraph) continue;
      s.gap -= dt;
      if (s.gap > 0) continue;
      s.gap += spec.every;
      const under = list.filter(u => Math.hypot(u.x - s.x, u.z - s.z) <= spec.radius);
      const prey = under[Math.floor(Math.random() * under.length)], a = Math.random() * TAU, r = spec.radius * Math.sqrt(Math.random());
      this.mark(s.hive, prey ? prey.x : s.x + Math.cos(a) * r, prey ? prey.z : s.z + Math.sin(a) * r, spec.splash, spec.warn, s.power, 0.75);
    }
  }

  /* ---------------- blood bath ---------------- */

  bleed(hive, at, power) {
    const g = this.game, spec = SPEC.blood, group = new THREE.Group();
    const ring = flat(ringShape, LOOK.blood.colour, { blending: THREE.AdditiveBlending });
    const pool = new THREE.Mesh(poolShape, new THREE.MeshStandardMaterial({
      color: 0x8a040c, emissive: 0x240002, roughness: 0.12, metalness: 0.1, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
    }));
    const ripple = flat(ringShape, 0xff5a5a);
    pool.rotation.y = Math.random() * TAU;
    ring.scale.setScalar(spec.radius);
    pool.scale.setScalar(0.01);
    ripple.position.y = 0.012;
    ring.position.y = 0.02;
    group.add(pool, ripple, ring);
    group.position.set(at.x, this.ground(at.x, at.z), at.z);
    g.scene.add(group);
    g.sfx.bloodfall(at);
    this.pools.push({ hive, x: at.x, z: at.z, t: 0, power, group, ring, pool, ripple, drip: 0 });
  }

  advancePools(dt) {
    const g = this.game, spec = SPEC.blood;
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i], end = spec.telegraph + spec.seconds;
      p.t += dt;
      if (p.hive.dead) p.t = Math.max(p.t, end);
      const over = p.t >= end, wet = Math.min(1, Math.max(0, p.t - spec.telegraph * 0.5) / (spec.telegraph * 0.5)), fade = over ? Math.max(0, 1 - (p.t - end) / 1.2) : 1;
      p.live = p.t >= spec.telegraph && !over;
      const y = p.group.position.y;
      p.pool.scale.setScalar(Math.max(0.01, spec.radius * wet * (0.98 + Math.sin(p.t * 2.2) * 0.02)));
      p.pool.material.opacity = 0.9 * fade * wet;
      const wave = p.t * 0.6 % 1;
      p.ripple.scale.setScalar(spec.radius * 0.85 * wave + 0.05);
      p.ripple.material.opacity = p.live ? 0.3 * (1 - wave) : 0;
      p.ring.material.opacity = (p.live ? 0.4 : 0.75) * fade + Math.sin(p.t * 12) * 0.12 * fade;
      p.drip += dt * (over ? 0 : p.live ? 26 : 90);
      for (; p.drip >= 1; p.drip--) {
        const a = Math.random() * TAU, r = spec.radius * 0.92 * Math.sqrt(Math.random()), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
        if (!p.live) g.fx.spawn(x, y + 4 + Math.random() * 2, z, 0, -9, 0, 0.5, 0.32, [0.95, 0.05, 0.08], { drag: 0, gravity: -8 });   // it rains in
        else if (Math.random() < 0.6) g.fx.spawn(x, y, z, 0, 1.1 + Math.random(), 0, 0.5, 0.22, [1, 0.1, 0.12], { drag: 0.6, gravity: -3 });
        else g.fx.spawn(x, y + 0.2, z, 0, 0.35, 0, 1.4, 1, [0.36, 0.02, 0.04], { dark: true, drag: 0.4, grow: 0.6, peak: 0.3, turb: 1 });
      }
      if (over && fade <= 0) { this.dropPool(p); this.pools.splice(i, 1); }
    }
  }

  /** One tick a second. Pools do not stack: the strongest one sets the dose, and it lingers after. */
  poison(dt) {
    const g = this.game, spec = SPEC.blood, live = this.pools.filter(p => p.live);
    const all = [...g.gunners, g.scv].filter(Boolean);
    for (const u of this.exposed(true)) {
      for (const p of live) {
        if (Math.hypot(u.x - p.x, u.z - p.z) > spec.radius) continue;
        u.venom = Math.max(u.venomT > 0 ? u.venom : 0, p.power);
        u.venomT = spec.linger;
        u.inBlood = true;
      }
    }
    const medics = all.filter(u => u.spec?.heals && !u.dead && !u.downed);
    this.poisonT += dt;
    const tick = this.poisonT >= spec.tick;
    if (tick) this.poisonT -= spec.tick;
    for (const u of all) {
      if (!(u.venomT > 0)) continue;
      const soaking = u.inBlood;
      u.inBlood = false;
      if (u.dead || u.downed || (!soaking && medics.some(m => Math.hypot(m.x - u.x, m.z - u.z) <= spec.cure))) { u.venomT = 0; continue; }
      if (Math.random() < dt * 7) {
        g.fx.spawn(u.x + (Math.random() - 0.5) * 0.4, (u.altitude || 0) + 0.7, u.z + (Math.random() - 0.5) * 0.4, 0, 0.3, 0, 0.6, 0.24, [1, 0.08, 0.12], { drag: 0.5, gravity: -3 });
      }
      if (tick) this.hurt(u, u.venom * spec.tick + (u.stats?.armor || 0) + (u.bunker ? 2 : 0), u.x, u.z);   // poison goes through armour
      u.venomT -= dt;
    }
  }

  /* ---------------- tidying ---------------- */

  drop(mesh) { this.game.scene.remove(mesh); mesh.material.dispose(); }

  dropStorm(s) {
    this.game.scene.remove(s.group);
    s.rain.geometry.dispose();
    for (const part of s.group.children) part.material.dispose();
  }

  dropPool(p) {
    this.game.scene.remove(p.group);
    for (const part of p.group.children) part.material.dispose();
  }

  clear() {
    for (const b of this.bolts) this.drop(b.ring);
    for (const s of this.storms) this.dropStorm(s);
    for (const p of this.pools) this.dropPool(p);
    this.bolts = [];
    this.storms = [];
    this.pools = [];
    this.quiet = 0;
    this.poisonT = 0;
    for (const u of [...(this.game.gunners || []), this.game.scv]) if (u) u.venomT = 0;
  }
}

export function installHiveStorm(game, ui) {
  game.hivestorm = new HiveStorm(game, ui);
  return game.hivestorm;
}
