// The base's growing looks: the right pieces at every third level, the growth, the ceremony, and a game that does not need any of it.
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765/?seed=12345';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const errors = [];
  const open = async ({ block = false, still = false } = {}) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: still ? 'reduce' : 'no-preference' });
    page.on('pageerror', e => errors.push(e.message));
    if (block) await page.route('**/basetiers.js', r => r.abort());
    await page.goto(URL);
    await page.waitForFunction(b => window.game?.plasma && (b || window.game.baseTiers), block, { timeout: 90000 });   // software WebGL on a busy machine
    await page.locator('#introBtn').click();
    await page.evaluate(() => {
      const g = game; window.realRender = g.stage.render.bind(g.stage); g.stage.render = () => {};
      window.calm = () => { g.paused = false; g.state = 'build'; g.queue = []; g.minerals = 1e6; };
      window.research = () => { calm(); g.upgradeBase(); return g.completeBaseUpgrade(); };
      window.run = s => { for (let i = 0; i < Math.round(s / 0.05); i++) { g.update(0.05); g.fx.update(0.05, g.camera, { w: 1200, h: 800 }); } };
      window.rigs = () => g.world.children.filter(o => o.name === 'baseTiers').length;
    });
    return page;
  };
  try {
    const page = await open();
    const r = await page.evaluate(async () => {
      const { tierOf, scaleOf, GROWTH, CANNON_SWEEP } = await import('/src/basetiers.js');
      const { captureCheckpoint, restoreCheckpoint } = await import('/src/checkpoints.js');
      const g = game, b = g.baseTiers, out = {}, tiers = () => [...new Set(b.meshes.filter(m => m.visible).map(m => m.userData.piece.tier))].sort((p, q) => p - q);
      const fits = level => {
        const want = Array.from({ length: Math.min(5, Math.floor(level / 3)) }, (_, i) => i + 1);
        return JSON.stringify(tiers()) === JSON.stringify(want) && b.tier === Math.floor(level / 3) && b.rig.visible === level >= 3
          && new Set(b.features).size === b.features.length && rigs() === 1 && b.rig.children.length === b.meshes.length;
      };
      calm(); g.baseLevel = 0; g.loadLevel(); calm();
      // the base sends free Troopers out on a timer: only what is not a unit counts
      const strangers = () => g.world.children.filter(o => !g.gunners.some(u => u.obj === o)).length, children = strangers();

      // ---- levels 0 to 17, landing one after another ----
      out.levels = [fits(0)]; out.scales = [g.core.model.scale.x]; out.barClear = [];
      let falls = 0, last = g.core.model.scale.x;
      for (let level = 1; level <= 17; level++) {
        const upgraded = research();
        for (let i = 0; i < 52; i++) { g.update(0.05); const s = g.core.model.scale.x; if (s < last - 1e-9) falls++; last = s; }
        out.levels.push(upgraded && fits(level)); out.scales.push(g.core.model.scale.x);
        // the bar clears every solid piece at rest
        let top = 0;
        const m = b.rig.matrixWorld.clone(), at = m.clone();
        b.rig.updateWorldMatrix(true, true);
        for (const mesh of b.meshes) if (mesh.visible && !mesh.material.transparent) for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, at); at.premultiply(mesh.matrixWorld); mesh.geometry.computeBoundingBox();
          top = Math.max(top, mesh.geometry.boundingBox.clone().applyMatrix4(at).max.y);
        }
        out.barClear.push(g.core.bar.group.position.y > top);
      }
      out.falls = falls; out.cap = GROWTH.cap; out.far = scaleOf(60);
      out.expected = out.scales.every((s, i) => Math.abs(s - scaleOf(i)) < 1e-9);
      run(3);
      out.leftover = strangers() - children;
      // nothing solid of ours stands in the roof cannon's sweep
      let inSweep = 0;
      const v = g.core.obj.position.clone(), im = b.rig.matrix.clone();
      for (const mesh of b.meshes) if (!mesh.material.transparent) for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, im); const p = mesh.geometry.attributes.position;
        for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k).applyMatrix4(im); if (Math.hypot(v.x, v.z) < CANNON_SWEEP.radius && v.y > CANNON_SWEEP.low && v.y < CANNON_SWEEP.high) inSweep++; }
      }
      out.inSweep = inSweep;

      // ---- cost ----
      const info = g.stage.renderer.info.render, draw = () => { realRender(); return [info.calls, info.triangles]; };
      b.rig.visible = true; const on = draw(); b.rig.visible = false; const off = draw(); b.rig.visible = true;
      out.calls = on[0] - off[0]; out.triangles = on[1] - off[1];

      // ---- past the last design, something still arrives ----
      const count = () => b.meshes.find(m => m.name === 'shards').count, before = count();
      research(); run(3); out.shards = [before, count()];

      // ---- a new round's base comes back dressed, with no show ----
      const old = g.core; g.level++; g.loadLevel();
      out.newRound = { rebuilt: g.core !== old, tier: b.tier, show: b.show, scale: g.core.model.scale.x === scaleOf(18), placed: b.rig.position.x === g.core.x && b.rig.position.z === g.core.z, fits: fits(18) };

      // ---- a checkpoint round trip ----
      g.reset(777); calm(); out.newRun = { tier: b.tier, scale: g.core.model.scale.x, features: b.features.length, visible: b.rig.visible };
      for (let i = 0; i < 6; i++) { research(); run(0.1); }
      run(3);
      const save = JSON.parse(JSON.stringify(captureCheckpoint(g, { player: 'Tester', quickDeployment: true, guideDismissed: true })));
      g.reset(778); const bare = b.features.length;
      restoreCheckpoint(g, save);
      out.restored = { bare, level: g.baseLevel, fits: fits(6), show: b.show, scale: g.core.model.scale.x === scaleOf(6) };

      // ---- the ceremony of level 9 ----
      calm(); g.fx.clear(); research(); run(3); research(); run(3);
      const world = g.world.children.length, light = g.core.light.intensity;
      research();
      const show = { running: !!b.show, during: g.world.children.length - world, seen: false, flash: 0, queue: false };
      for (let i = 0; i < 60; i++) {
        g.update(0.05);
        if (b.show) { show.seen ||= b.show.extras.some(m => m.visible); show.flash = Math.max(show.flash, g.core.light.intensity); show.ended = b.show.t; }
        const ring = b.meshes.find(m => m.name === 'ring').instanceMatrix.array, size = i => Math.hypot(ring[i * 16], ring[i * 16 + 1], ring[i * 16 + 2]);
        if (size(0) > 0.9 && size(7) < 0.1) show.queue = true;     // the first plate is home before the last sets off
      }
      show.after = { show: b.show, left: g.world.children.length - world, light: Math.abs(g.core.light.intensity - (6 + 9 * 0.5)) < 1e-6 };
      show.brighter = show.flash > light + 20;
      for (let i = 0; i < 60; i++) g.fx.update(0.05, g.camera, { w: 1200, h: 800 });
      show.after.rings = g.fx.rings.length; show.after.sparks = g.fx.p.length;
      out.show = show;

      // ---- paused: nothing moves; interrupted: nothing is left ----
      research(); research(); research(); run(0.6);
      g.paused = true; const held = [b.time, b.show.t]; g.update(0.5); out.paused = b.time === held[0] && b.show.t === held[1]; g.paused = false;
      const mid = g.world.children.length; g.level++; g.loadLevel(); calm();
      out.interrupted = { show: b.show, fewer: g.world.children.length < mid, fits: fits(12) };

      // ---- several levels landing with no tick between them, then the base falls mid-ceremony ----
      research(); research(); research(); out.burst = fits(15);
      const strays = () => g.world.children.filter(o => o.isMesh && o.material.blending === 2).length;
      out.straysBefore = strays();
      g.state = 'wave'; g.onCoreDestroyed && (g.core.dead = true, g.onCoreDestroyed());
      out.fallen = { visible: b.rig.visible, show: b.show, strays: strays() };
      g.update(0.05); b.update(0.05);
      g.reset(5); calm(); out.again = { features: b.features.length, scale: g.core.model.scale.x };
      return out;
    });
    console.log(JSON.stringify(r));
    r.levels.forEach((ok, level) => assert(ok, `Wrong pieces at level ${level}`));
    assert(r.expected, 'The base must be the size its level says');
    assert.equal(r.falls, 0, 'The base must never shrink');
    assert(r.scales.every((s, i) => !i || s >= r.scales[i - 1]) && Math.max(...r.scales) <= r.cap && r.far <= r.cap, 'Growth must rise to its cap');
    assert(r.scales[1] > 1 && r.scales[3] - r.scales[2] > r.scales[2] - r.scales[1], 'A little every level, a step at each tier');
    assert(r.barClear.every(Boolean), 'The health bar must clear the tallest part');
    assert.equal(r.inSweep, 0, 'Nothing solid may stand in the cannon\'s sweep');
    assert.equal(r.leftover, 0, 'Upgrades must leave no objects behind');
    assert(r.calls > 0 && r.calls <= 18, `A full base may add at most 18 draw calls, not ${r.calls}`);
    assert(r.triangles < 6000, `Too many triangles: ${r.triangles}`);
    assert.equal(r.shards[1], r.shards[0] + 1, 'Level 18 must add a shard');
    assert.deepEqual(r.newRound, { rebuilt: true, tier: 6, show: null, scale: true, placed: true, fits: true });
    assert.deepEqual(r.newRun, { tier: 0, scale: 1, features: 0, visible: false });
    assert.deepEqual(r.restored, { bare: 0, level: 6, fits: true, show: null, scale: true });
    assert(r.show.running && r.show.seen && r.show.during === 4 && r.show.queue && r.show.brighter, 'A tier must land with a ceremony');
    assert(r.show.ended > 1.8 && r.show.ended < 2.6, 'The ceremony lasts about two seconds');
    assert.deepEqual(r.show.after, { show: null, left: 0, light: true, rings: 0, sparks: 0 });
    assert(r.paused, 'Pausing must hold the animation');
    assert(r.interrupted.show === null && r.interrupted.fewer && r.interrupted.fits, 'A new round must cut the ceremony short');
    assert(r.burst, 'Levels that land together must add up');
    assert(r.straysBefore > 0, 'The fall must interrupt a running ceremony');
    assert.deepEqual(r.fallen, { visible: false, show: null, strays: 0 });
    assert.deepEqual(r.again, { features: 0, scale: 1 });
    await page.close();

    const calmPage = await open({ still: true });
    const still = await calmPage.evaluate(() => {
      calm(); game.baseLevel = 0; game.loadLevel(); calm();
      const n = game.world.children.length; research(); research(); research();
      return { show: game.baseTiers.show, extra: game.world.children.length - n, tier: game.baseTiers.tier, features: game.baseTiers.features.length, scale: game.core.model.scale.x };
    });
    assert(still.show === null && still.extra === 0 && still.tier === 1 && still.features === 4 && Math.abs(still.scale - 1.04) < 1e-9, 'Reduced motion: the pieces appear, without the show');
    await calmPage.close();

    const bare = await open({ block: true });
    const without = await bare.evaluate(() => {
      const from = game.baseLevel; for (let i = 0; i < 3; i++) research(); run(1);
      const old = game.core; game.loadLevel(); run(0.2);
      return { layer: game.baseTiers, rose: game.baseLevel - from, scale: game.core.model.scale.x, rebuilt: old !== game.core, hp: game.core.hp === game.core.maxHp };
    });
    assert.deepEqual(without, { layer: null, rose: 3, scale: 1, rebuilt: true, hp: true }, 'The game must not need the layer');
    assert.deepEqual(errors, []);
    console.log(`Base tiers passed: ${r.calls} draw calls and ${r.triangles} triangles for a full base.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
