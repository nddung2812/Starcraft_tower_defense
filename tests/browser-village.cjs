// The village round the base: how it grows, what brings it down, that it never touches the game's rules,
// and the free soldiers its barracks, fire station and clinic send out.
// Serve the repo on port 8765, then: node tests/browser-village.cjs [playwright-core dir]
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765/?seed=12345';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const errors = [];
  const open = async ({ block = false, still = false } = {}) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: still ? 'reduce' : 'no-preference' });
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/src/hero.js', r => r.abort());   // counts the army, so it runs without the hero
    if (block) await page.route('**/village.js', r => r.abort());
    await page.addInitScript(() => { window.requestAnimationFrame = () => 1; });
    await page.goto(URL);
    await page.waitForFunction(b => window.game?.plasma && game.minefield && game.baseTiers && (b || game.village), block, { timeout: 90000, polling: 50 });
    await page.locator('#introBtn').click();
    await page.evaluate(() => {
      const g = game; window.realRender = g.stage.render.bind(g.stage); g.stage.render = () => {};
      window.calm = (state = 'build') => { g.paused = false; g.pendingEvolution = null; g.state = state; g.queue = []; g.minerals = 1e6; };
      // a quiet battlefield: no hives, bugs, drops or spells, so a wave lasts as long as the check needs
      window.quiet = (state = 'build') => { calm(state); for (const h of g.hives) g.hatchGroup.remove(h.obj); g.hives = []; for (const u of [...g.gunners]) g.removeStructure(u); for (const z of g.zerglings) g.world.remove(z.obj); g.zerglings = []; g.assault.reset(); g.startRaid = () => {}; g.spawnCrate = () => {}; g.ambush.update = () => {}; };
      window.run = s => { for (let i = 0; i < Math.round(s / 0.05); i++) g.update(0.05); };
      window.fresh = (level = 1, research = 0, state = 'build') => { g.level = level; g.baseLevel = research; g.loadLevel(); quiet(state); };
      window.fieldSum = () => { const f = g.grid.field(); let n = 0; for (let i = 0; i < f.next.length; i++) n = (Math.imul(n, 31) + f.next[i] + (Number.isFinite(f.dist[i]) ? Math.round(f.dist[i] * 100) : 7)) | 0; return n; };
      window.mapPrint = () => [1, 3, 7, 16].map(level => { g.reset(4242); g.level = level; g.loadLevel(); return JSON.stringify([g.layout.open.length, g.layout.core, g.layout.spawns, g.layout.boulders, g.layout.peaks, g.grid.version - (window.lastVersion ?? g.grid.version), (window.lastVersion = g.grid.version, fieldSum())]); });
    });
    return page;
  };
  try {
    const page = await open();
    const r = await page.evaluate(async () => {
      const { VILLAGE, TRAINING, ORDER, countFor, layOut } = await import('/src/village.js');
      const { Zergling } = await import('/src/entities.js');
      const { captureCheckpoint, validateCheckpoint, restoreCheckpoint } = await import('/src/checkpoints.js');
      const g = game, v = g.village, out = {}, places = () => v.buildings.map(b => [b.tx, b.ty]);
      const bug = (x, z, extra = {}) => { const b = new Zergling(x, z, 'zergling', 1, 1); b.update = () => {}; Object.assign(b, extra); g.zerglings.push(b); g.world.add(b.obj); return b; };
      const drop = () => { for (const z of g.zerglings) g.world.remove(z.obj); g.zerglings = []; };

      // ---- the map is the same as without the layer (compared below), and how many buildings a level has ----
      out.map = mapPrint();
      g.reset(12345); fresh();
      out.counts = []; out.kinds = null;
      for (const level of [0, 1, 2, 4, 9, 13, 20, 60]) { fresh(1, level); out.counts.push([level, v.standing.length, countFor(level)]); if (level === 13) out.kinds = v.buildings.map(b => b.kind).join(); }
      out.order = ORDER.join(); out.most = VILLAGE.most;

      // ---- every place is open, near the base, apart, and free of the squad's ground, on many maps ----
      out.maps = 0; out.fewest = 99; out.bad = [];
      for (const seed of [1, 7, 99, 2026]) for (const level of [1, 4, 8, 16, 22]) {
        g.reset(seed); fresh(level, 13);
        const anchor = g.deployAnchor(), seen = new Set();
        for (const b of v.buildings) {
          const d = Math.hypot(b.tx + 0.5 - g.core.x, b.ty + 0.5 - g.core.z);
          if (!g.grid.buildable(b.tx, b.ty) || g.grid.occupant(b.tx, b.ty) || d < 2.9 || d > 7.5 || seen.has(b.tx + ',' + b.ty) || (Math.floor(anchor.x) === b.tx && Math.floor(anchor.y) === b.ty)) out.bad.push([seed, level, b.tx, b.ty]);
          seen.add(b.tx + ',' + b.ty);
        }
        out.maps++; out.fewest = Math.min(out.fewest, v.buildings.length);
        // a unit already on the field must not move the plan
        const plan = JSON.stringify(v.spots); g.placeGunner('marine', Math.floor(anchor.x), Math.floor(anchor.y));
        if (JSON.stringify(layOut(g)) !== plan) out.bad.push([seed, level, 'moved']);
      }

      // ---- nothing owned, nothing listed: the grid and the bugs' route do not know ----
      g.reset(12345); fresh(1, 13);
      const version = g.grid.version, sum = fieldSum(), lists = () => [g.gunners, g.zerglings, g.walls, g.bunkers, g.hives, g.combatTargets].map(l => l.length).join();
      const before = lists(); run(1);
      out.hands = { version: g.grid.version === version, route: fieldSum() === sum, lists: lists() === before, free: places().every(([x, y]) => g.canBuildAt(x, y)) };
      // a real bug walks the same line, at the same pace, with the village and without it
      const march = (keep) => {
        g.reset(12345); fresh(1, 13); if (!keep) { v.buildings = []; v.draw(); }
        const dice = Math.random; let n = 1; Math.random = () => (n = (n * 16807) % 2147483647) / 2147483647;
        const house = v.spots[0], z = new Zergling(house.tx + 0.5, house.ty + 0.5, 'zergling', 1, 1), line = [];
        z.phase = 0; g.zerglings.push(z); g.world.add(z.obj);
        for (let i = 0; i < 30; i++) { n = 1; z.update(0.05, g); line.push(z.x.toFixed(4), z.z.toFixed(4)); if (keep) v.update(0.05); }
        Math.random = dice; out.walked = Math.hypot(z.x - house.tx - 0.5, z.z - house.ty - 0.5); if (keep) out.walkHits = v.buildings[0].hits; return line.join();
      };
      out.sameWalk = march(true) === march(false);

      // ---- cost of a full village, standing and in every stage of ruin ----
      g.reset(12345); fresh(1, 13);
      const info = g.stage.renderer.info.render, draw = () => { g.stage.focus.set(g.core.x, 0, g.core.z); g.stage.updateCamera(); realRender(); return [info.calls, info.triangles]; };
      const cost = () => { v.rig.visible = true; const a = draw(); v.rig.visible = false; const b = draw(); v.rig.visible = true; return [a[0] - b[0], a[1] - b[1]]; };
      out.full = cost(); out.worst = [0, 0];
      for (const b of [...v.buildings]) { while (b.state === 'up') v.hit(b, { x: b.x - 1, z: b.z }); run(1.5); const c = cost(); out.worst = out.worst.map((n, i) => Math.max(n, c[i])); }
      out.inOneRig = g.world.children.filter(o => o.name === 'village').length;

      // ---- a building lands with a research level ----
      fresh(1, 0); const three = v.buildings.length;
      g.upgradeBase(); g.completeBaseUpgrade();
      const newest = v.buildings.at(-1), rising = newest.t < 0.01; run(1.5);
      out.grew = { three, four: v.buildings.length, rising, done: newest.t > VILLAGE.rise, still: v.buildings.slice(0, 3).every(b => b.t > VILLAGE.rise) };

      // ---- a passing bug; a flyer; a dead one; two hits are only damage ----
      const victim = v.buildings[0], calls = []; let kicks = 0;
      const cannon = g.sfx.cannonHit; g.sfx.cannonHit = at => { calls.push(at); };
      const flyer = bug(victim.x, victim.z, { flying: true }), corpse = bug(victim.x, victim.z, { dead: true, deathT: 0 });
      run(3); out.ignored = victim.hits; drop();
      // beside the house, out of reach of every other
      const side = Array.from({ length: 24 }, (_, i) => [victim.x + Math.cos(i / 24 * 6.283) * 0.7, victim.z + Math.sin(i / 24 * 6.283) * 0.7]).find(([x, z]) => v.buildings.every(b => b === victim || Math.hypot(b.x - x, b.z - z) > 0.9));
      const walker = bug(...side), hp = walker.hp; run(0.4);
      out.damaged = [victim.state, victim.hits > 0 && victim.hits < VILLAGE.hits];
      run(1.5);
      out.fallen = { state: victim.state, sound: calls.length, bug: walker.hp === hp && walker.target == null && !walker.dead };
      const burning = g.fx.p.length; drop(); run(2);
      out.ruin = { rubble: v.rubble.count, scraps: v.scrap.count, fire: burning > 0, body: v.meshes[victim.kind].body.count === v.standing.filter(b => b.kind === victim.kind).length, tile: g.canBuildAt(victim.tx, victim.ty) };
      run(30); out.ruin.stays = v.rubble.count === 1 && victim.state === 'ruin'; out.ruin.quiet = g.fx.p.length === 0;
      g.sfx.cannonHit = cannon;

      // ---- a fall says nothing: neither a toast nor a strip across the map ----
      document.getElementById('toasts').replaceChildren(); document.getElementById('callout').hidden = true;
      for (const b of v.standing) while (b.state === 'up') v.hit(b, { x: b.x - 1, z: b.z });
      run(0.5); out.messages = document.querySelectorAll('#toasts .toast').length + (document.getElementById('callout').hidden ? 0 : 1);

      // ---- the shield keeps what it covers ----
      fresh(1, 3); run(1);
      const kept = v.buildings.find(b => g.plasma.covers(b)), at = kept && bug(kept.x, kept.z);
      run(4); out.shield = [!!kept, kept?.hits];
      g.plasma.collapse(); run(4); out.unshielded = kept?.state; drop();

      // ---- the army comes first ----
      fresh(1, 2); run(0.1);
      const [a, b] = v.buildings, wall = g.placeWall(a.tx, a.ty), unit = g.placeGunner('marine', b.tx, b.ty), left = v.standing.length; run(0.1);
      out.yields = { placed: wall && unit, gone: [a.state, b.state], one: left - v.standing.length, rubble: v.rubble.count };
      fresh(1, 2); g.placeWall(v.buildings[0].tx, v.buildings[0].ty);       // before the first tick it simply stands elsewhere
      out.early = [v.standing.length, v.standing.some(x => g.grid.occupant(x.tx, x.ty))];

      // ---- a new round, the same round again, a new run ----
      fresh(1, 5); const one = JSON.stringify(places()); while (v.buildings[0].state === 'up') v.hit(v.buildings[0], { x: 0, z: 0 });
      fresh(2, 5); const two = JSON.stringify(places()); out.round = { all: v.standing.length === countFor(5) && v.rubble.count === 0, moved: one !== two, done: v.buildings.every(x => x.t >= VILLAGE.rise) };
      fresh(1, 5); out.round.again = JSON.stringify(places()) === one;
      g.reset(12345); out.newRun = [v.standing.length, v.level];

      // ---- a match has no rounds: an upgrade also repairs one ruin ----
      fresh(1, 1); g.match = { update() {}, hiveHit() {}, finish() {} };
      for (const x of v.buildings.slice(0, 2)) while (x.state === 'up') v.hit(x, { x: 0, z: 0 });
      g.upgradeBase(); g.completeBaseUpgrade();
      out.match = [v.buildings.filter(x => x.state === 'ruin').length, v.standing.length]; g.match = null;

      // ---- soldiers: each working building sends its own kind, on time, two at most ----
      const mine = (kind) => g.gunners.filter(u => u.kind === kind && u.free && !u.dead);
      out.troops = TRAINING.troops;
      // the base's own free Troopers are a different thing: hold them back here
      g.sendFreeTroopers = () => 0;
      fresh(4, 4, 'build'); run(20); out.peace = g.gunners.length;
      fresh(4, 4, 'wave'); const money = g.minerals, tiles = v.buildings.map(x => x.tx + ',' + x.ty);
      run(TRAINING.first - 0.5); const early = g.gunners.length; run(1);
      const kinds = () => g.gunners.map(u => u.kind).sort().join();
      out.first = { early, kinds: kinds(), free: g.gunners.every(u => u.free && u.invested === 0), placed: g.gunners.every(u => g.grid.occupant(u.tx, u.ty) === u && !tiles.includes(u.tx + ',' + u.ty)),
        near: Math.max(...g.gunners.map(u => { const h = v.buildings.find(x => x.troops.includes(u)); return Math.hypot(u.x - h.x, u.z - h.z); })), standing: v.standing.length === v.buildings.length, mines: g.minefield.mines.length, paid: g.minerals >= money };
      run(TRAINING.every - 2); const waiting = g.gunners.length; run(2); out.second = [waiting, kinds()];
      run(TRAINING.every * 2.5); out.cap = kinds();

      // ---- one dies: one replacement, a full training time later ----
      const lost = mine('scorcher')[0]; lost.dead = true; run(TRAINING.every - 1); const short = mine('scorcher').length; run(1.5);
      out.replaced = [short, mine('scorcher').length, kinds()];

      // ---- a ruin trains nobody ----
      const clinic = v.buildings.find(x => x.kind === 'clinic'); while (clinic.state === 'up') v.hit(clinic, { x: 0, z: 0 });
      for (const u of mine('mender')) u.dead = true;
      run(TRAINING.every * 1.5); out.ruined = mine('mender').length;

      // ---- they pay nothing back, and Redeploy does not copy them ----
      fresh(4, 4, 'wave'); run(TRAINING.first + 1);
      const bought = g.gunners.length; g.state = 'build'; const purse = g.minerals; g.sell(g.gunners.find(u => u.kind === 'mender')); out.sold = g.minerals - purse;
      const spot = v.spots.find(s => g.canBuildAt(s.tx, s.ty) && !v.buildings.some(x => x.spot === s)); g.placeGunner('marine', spot.tx, spot.ty);
      out.refund = [bought, g.recoverHardware()];
      fresh(4, 4, 'wave'); run(TRAINING.first + 1); g.state = 'build'; g.placeGunner('marine', spot.tx, spot.ty); g.state = 'wave';
      const start = g.startWave; g.startWave = () => {}; g.completeWave(); g.startWave = start;
      out.lastArmy = (g.lastArmy || []).map(u => u.kind); out.cleared = [g.gunners.length, v.buildings.every(x => !x.troops.length && x.wait === TRAINING.first)];
      quiet(); g.minerals = 1e6; out.redeployed = g.redeployArmy();

      // ---- a save with free soldiers in the field ----
      fresh(4, 4, 'wave'); run(TRAINING.first + 1); g.state = 'build';
      const save = JSON.parse(JSON.stringify(captureCheckpoint(g, { player: 'Tester', quickDeployment: true, guideDismissed: true }))), was = kinds(), valid = validateCheckpoint(save);
      g.reset(5); restoreCheckpoint(g, save);
      out.saved = { valid, same: kinds() === was, free: g.gunners.every(u => u.free && u.invested === 0), village: v.standing.length === countFor(4), clear: !v.standing.some(x => g.grid.occupant(x.tx, x.ty)), again: validateCheckpoint(JSON.parse(JSON.stringify(captureCheckpoint(g, { player: 'Tester', quickDeployment: true, guideDismissed: true })))) };

      // ---- locked kinds wait for their round; a drafted army decides in a duel ----
      g.reset(12345); fresh(1, 4, 'wave'); run(TRAINING.first + 1); out.round1 = kinds();
      fresh(3, 4, 'wave'); run(TRAINING.first + 1); out.round3 = kinds();
      fresh(1, 4, 'wave'); g.match = { roster: new Set(['mender']), update() {}, hiveHit() {}, finish() {} }; run(TRAINING.first + 1); out.duel = kinds(); g.match = null;

      // ---- paused, nothing moves; the fall of the base leaves the houses standing ----
      fresh(1, 0, 'wave'); run(1); g.paused = true; const held = [v.time, v.buildings[1].wait]; g.update(1); out.paused = v.time === held[0] && v.buildings[1].wait === held[1]; g.paused = false;
      g.core.dead = true; g.state = 'defeat'; g.emit('change'); g.update(0.05); out.defeat = v.standing.length;
      return out;
    });
    console.log(JSON.stringify({ ...r, map: undefined }));
    for (const [level, have, want] of r.counts) assert.equal(have, want, `Level ${level}`);
    assert.deepEqual(r.counts.map(c => c[2]), [3, 4, 5, 7, 12, 16, 16, 16]);
    assert.equal(r.kinds, r.order);
    assert.equal(r.order.split(',').indexOf('barracks') < 3 && r.order.split(',').indexOf('firehouse') === 4 && r.order.split(',').indexOf('clinic') === 6, true, 'Barracks at the start, fire station at level 2, clinic at level 4');
    assert.deepEqual(r.bad, [], 'A building stands where it must not');
    assert.ok(r.fewest >= 12, `Only ${r.fewest} buildings found room`);
    assert.deepEqual(r.hands, { version: true, route: true, lists: true, free: true });
    assert.ok(r.walked > 1 && r.walkHits > 0 && r.sameWalk, 'A bug must walk as if the village were not there');
    assert.ok(r.full[0] <= 16 && r.worst[0] <= 16, `Draw calls: ${r.full[0]} standing, ${r.worst[0]} at worst`);
    assert.ok(r.full[1] <= 5000 && r.worst[1] <= 5000, `Triangles: ${r.full[1]} standing, ${r.worst[1]} at worst`);
    assert.equal(r.inOneRig, 1);
    assert.deepEqual(r.grew, { three: 3, four: 4, rising: true, done: true, still: true });
    assert.equal(r.ignored, 0, 'Flyers and dead bugs do no harm');
    assert.deepEqual(r.damaged, ['up', true]);
    assert.deepEqual(r.fallen, { state: 'ruin', sound: 1, bug: true });
    assert.deepEqual(r.ruin, { rubble: 1, scraps: 5, fire: true, body: true, tile: true, stays: true, quiet: true });
    assert.ok(r.messages <= 1, 'At most one message a round');
    assert.deepEqual(r.shield, [true, 0]); assert.equal(r.unshielded, 'ruin');
    assert.deepEqual(r.yields, { placed: true, gone: ['gone', 'gone'], one: 2, rubble: 0 });
    assert.deepEqual(r.early, [5, false]);
    assert.deepEqual(r.round, { all: true, moved: true, done: true, again: true });
    assert.deepEqual(r.newRun, [3, 0]);
    assert.deepEqual(r.match, [1, 4]);
    assert.deepEqual(r.troops, { barracks: 'marine', firehouse: 'scorcher', clinic: 'mender' });
    assert.equal(r.peace, 0, 'Nobody is trained between fights');
    assert.ok(r.first.near < 2.6, `A soldier appeared ${r.first.near} tiles from its building`); delete r.first.near;
    assert.deepEqual(r.first, { early: 0, kinds: 'marine,mender,scorcher', free: true, placed: true, standing: true, mines: 0, paid: true });
    assert.deepEqual(r.second, [3, 'marine,marine,mender,mender,scorcher,scorcher']);
    assert.equal(r.cap, 'marine,marine,mender,mender,scorcher,scorcher', 'Two of its own at once');
    assert.deepEqual(r.replaced, [1, 2, 'marine,marine,mender,mender,scorcher,scorcher']);
    assert.equal(r.ruined, 0, 'A ruin trains nobody');
    assert.equal(r.sold, 0);
    assert.deepEqual(r.refund, [3, 60], 'Only the bought Trooper is paid back');
    assert.deepEqual(r.lastArmy, ['marine']); assert.deepEqual(r.cleared, [0, true]); assert.equal(r.redeployed, 1);
    assert.deepEqual(r.saved, { valid: true, same: true, free: true, village: true, clear: true, again: true });
    assert.equal(r.round1, 'marine'); assert.equal(r.round3, 'marine,scorcher'); assert.equal(r.duel, 'mender');
    assert.ok(r.paused); assert.equal(r.defeat, 3);
    await page.close();

    const calmPage = await open({ still: true });
    const still = await calmPage.evaluate(() => {
      const v = game.village; fresh(1, 0); game.stage.shake = 0; game.upgradeBase(); game.completeBaseUpgrade();
      const up = v.buildings.at(-1).t >= 1.1, b = v.buildings[0]; game.stage.shake = 0; while (b.state === 'up') v.hit(b, { x: b.x - 1, z: b.z });
      v.draw(); return { up, shake: game.stage.shake, rubble: v.rubble.count, rest: b.scraps.every(s => s.rest), body: v.meshes.house.body.count };
    });
    assert.deepEqual(still, { up: true, shake: 0, rubble: 1, rest: true, body: 1 }, 'Reduced motion: up or rubble, nothing between');
    await calmPage.close();

    const bare = await open({ block: true });
    const without = await bare.evaluate(() => {
      const map = mapPrint(); game.sendFreeTroopers = () => 0; game.reset(12345); fresh(4, 4, 'wave'); run(60);
      const troops = game.gunners.length; calm(); const level = game.baseLevel; game.upgradeBase(); game.completeBaseUpgrade(); game.loadLevel(); run(0.2);
      return { map, rest: { layer: game.village, troops, rose: game.baseLevel - level, core: !game.core.dead } };
    });
    assert.deepEqual(without.map, r.map, 'The layer must not change the map, the grid or the route');
    assert.deepEqual(without.rest, { layer: null, troops: 0, rose: 1, core: true }, 'The game must not need the layer');
    assert.deepEqual(errors, []);
    console.log(`Village passed: ${r.full[0]} draw calls and ${r.full[1]} triangles standing, ${r.worst[0]} and ${r.worst[1]} at worst; ${r.maps} maps, never fewer than ${r.fewest} buildings.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
