/*
 * Hive spells: lightning, thunderstorm and blood bath. Serve the repo on port 8765, then
 *   node tests/browser-hivestorm.cjs [absolute path to playwright-core]
 * Checks when each spell is learned (and the slower pace of a match), the warnings, dodging, who can
 * be hit, the poison and its cure, growth, the shared pause, a hive's death, clean-up and a missing layer.
 */
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765/';

const open = async (browser, block) => {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  if (block) await page.route('**/src/hivestorm.js', route => route.abort());
  await page.addInitScript(() => { window.requestAnimationFrame = () => 1; });
  await page.goto(URL);
  await page.waitForFunction((block) => window.game?.extras?.skirmish && (block || game.hivestorm), block, { polling: 50 });
  await page.evaluate(() => { game.stage.render = () => {}; document.getElementById('intro').hidden = true; });
  return { page, errors };
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const { page, errors } = await open(browser);
    const rules = await page.evaluate(async () => {
      const c = await import('/src/config.js');
      const at = (slow) => [3, 4, 7, 8, 11, 12, 24, 35, 36].map(n => c.hiveSpells(n, slow).length);
      const grows = c.HIVE_STORM.order.map(k => [c.hiveSpellPower(k, c.HIVE_STORM[k].unlock, 5), c.hiveSpellPower(k, 500, 5), c.HIVE_STORM[k].damage, c.HIVE_STORM[k].max]);
      return { stand: at(1), match: at(3), rounds: [1, 5, 9, 40].map(n => +c.hiveSpellPower('lightning', 4, n).toFixed(1)), grows, gaps: [c.hiveCastGap(4), c.hiveCastGap(500), c.HIVE_STORM.gap, c.HIVE_STORM.minGap] };
    });
    assert.deepEqual(rules.stand, [0, 1, 1, 2, 2, 3, 3, 3, 3], 'lightning at 40 s, storms at 1:20, blood at 2:00');
    assert.deepEqual(rules.match, [0, 0, 0, 0, 0, 1, 2, 2, 3], 'slower in a match: 2, 4 and 6 minutes');
    assert.deepEqual(rules.rounds, [18, 30, 42, 42], 'gentler on the small armies of the first rounds');
    for (const [first, last, damage, max] of rules.grows) { assert.equal(first, damage); assert.equal(last, max); }
    assert.deepEqual(rules.gaps.slice(0, 2), rules.gaps.slice(2));

    const spells = await page.evaluate(() => {
      const g = game, s = g.hivestorm, out = {};
      g.reset(12345); g.state = 'wave';
      g.hives.slice(1).forEach(h => { h.dead = true; });
      const h = g.hives[0], c = g.grid.core;
      g.minerals = 5000; g.level = 5;
      const add = (kind) => {
        const spot = g.openNear(c.x, c.y); g.placeGunner(kind, spot.x, spot.y);
        const u = g.gunners.at(-1); u.update = () => {}; u.maxHp = u.hp = 5000; return u;
      };
      const u = add('marine'), scene = (g.fx.clear(), g.scene.children.length);
      const put = (e, x, z) => { e.x = x; e.z = z; };
      g.scv.dead = true;
      const run = (t) => { for (let i = 0; i < Math.round(t / 0.05); i++) s.update(0.05); };
      const fresh = () => { s.clear(); h.stormT = 1e9; u.hp = 5000; u.venomT = 0; put(u, 20, 20); };
      const lost = () => 5000 - u.hp, armour = u.stats.armor;

      // Too young, then the first bolt: it reaches across the map, warns, and can be dodged.
      fresh(); h.upgrades = 3; h.stormT = 0; run(3); out.young = [s.bolts.length, lost()];
      fresh(); h.upgrades = 4; h.stormT = 0; put(u, h.x + 40, h.z + 5); run(0.5);
      out.warned = [s.bolts.length, lost()];
      run(1); out.bolt = lost() + armour;
      fresh(); s.cast('lightning', h); run(0.5); put(u, 25, 20); run(1); out.dodged = lost();
      fresh(); u.bunker = {}; out.crewCast = s.cast('lightning', h); u.bunker = null;
      fresh(); u.flying = true; s.cast('lightning', h); run(1.5); out.air = lost() > 0;
      out.airBlood = s.cast('blood', h); u.flying = false;

      // The storm follows and strikes again and again.
      fresh(); h.upgrades = 8; s.cast('storm', h); put(u, 23, 20); const x0 = s.storms[0].x; run(5);
      out.storm = [s.storms[0].x > x0 + 1.5, Math.round(lost() / (20 - armour)) >= 2];
      run(5); out.stormEnds = s.storms.length + s.bolts.length;

      // Blood: warned, through armour, lingering, cured by a Medic only once out of the pool.
      fresh(); h.upgrades = 12; u.stats.armor = 4; s.cast('blood', h); run(1.5); out.bloodWarned = lost();
      run(4.1); const soaked = lost(); out.soaked = soaked;
      put(u, 30, 20); run(6); out.lingers = [lost() - soaked, u.venomT > 0];
      const medic = add('mender'); put(medic, 50, 50);
      medic.dead = true; fresh(); s.cast('blood', h); medic.dead = false; run(3); put(medic, 21, 20); run(1.1); const near = lost(); run(1.1); out.medicInPool = lost() > near;
      put(u, 30, 20); put(medic, 31, 20); run(0.1); const cured = lost(); run(3); out.cured = lost() - cured;
      put(medic, 50, 50);
      // Two pools on one spot are no worse than one.
      medic.dead = true; fresh(); s.cast('blood', h); s.cast('blood', h); run(5.65); out.stacked = lost();
      medic.dead = false; u.stats.armor = armour;

      // Several hives share one pause; the spells take turns.
      fresh(); const seen = [], cast = s.cast; s.cast = (k, hive) => { seen.push([k, g.time]); return cast.call(s, k, hive); };
      h.upgrades = 12; h.stormT = 0; h.stormTurn = -1;
      for (let i = 0; i < 4; i++) { h.stormT = 0; s.quiet = 0; s.update(0.05); }
      out.turns = seen.map(e => e[0]);
      seen.length = 0; s.clear();
      const twin = { ...h, dead: false, upgrades: 12, stormT: 0, x: h.x, z: h.z }; g.hives.push(twin); h.stormT = 0; run(3); out.shared = seen.length;
      g.hives.pop(); delete s.cast;

      // In a match the same bolt does a fifth of the damage and the pause is longer.
      const real = g.match; g.match = {}; s.clear(); h.upgrades = 12; h.stormT = 0; h.stormTurn = -1; u.hp = 5000; put(u, 20, 20); medic.dead = true;
      s.update(0.05); out.match = [s.bolts[0]?.damage, s.quiet]; medic.dead = false; g.match = real;

      // Killing the hive stops everything it had in the air.
      fresh(); s.cast('lightning', h); s.cast('storm', h); s.cast('blood', h); run(0.3); h.dead = true; run(2.5);
      out.dead = [s.bolts.length, s.storms.length, s.pools.length, lost()]; h.dead = false;

      fresh(); s.cast('lightning', h); s.cast('storm', h); s.cast('blood', h); run(2); g.state = 'brief'; s.update(0.05); g.fx.clear();
      out.cleared = [s.bolts.length, s.storms.length, s.pools.length, u.venomT];
      medic.obj && g.gunners.pop();
      out.leak = g.scene.children.length - scene;
      out.text = [3, 8, 12].map(n => { h.upgrades = n; return s.summary(h); });
      return out;
    });
    assert.deepEqual(spells.young, [0, 0]);
    assert.deepEqual(spells.warned, [1, 0], 'a ring warns first, anywhere on the map');
    assert.equal(spells.bolt, 30);
    assert.equal(spells.dodged, 0, 'leaving the ring is enough');
    assert.equal(spells.crewCast, false, 'a bunker crew is not a target');
    assert.ok(spells.air, 'lightning reaches aircraft');
    assert.equal(spells.airBlood, false, 'blood does not');
    assert.deepEqual(spells.storm, [true, true], 'the storm drifts after its prey and strikes repeatedly');
    assert.equal(spells.stormEnds, 0);
    assert.equal(spells.bloodWarned, 0);
    assert.equal(spells.soaked, 36, '9 a second for 4 seconds, whatever the armour');
    assert.deepEqual(spells.lingers, [36, false], 'four more seconds after leaving');
    assert.ok(spells.medicInPool, 'a Medic cannot cure a unit still standing in it');
    assert.equal(spells.cured, 0, 'outside, a Medic ends it');
    assert.equal(spells.stacked, 36, 'pools do not stack');
    assert.deepEqual(spells.turns, ['blood', 'storm', 'lightning', 'blood']);
    assert.equal(spells.shared, 1, 'two hives share one pause');
    assert.deepEqual(spells.match, [6, 14], 'a fifth of the damage and a longer pause in a match');
    assert.deepEqual(spells.dead, [0, 0, 0, 0], 'the spells die with the hive');
    assert.deepEqual(spells.cleared, [0, 0, 0, 0]);
    assert.equal(spells.leak, 0, 'nothing is left in the scene');
    assert.match(spells.text[0], /^It learns lightning at level 5\.$/);
    assert.match(spells.text[1], /lightning and thunderstorms\. It learns poison blood baths at level 13\.$/);
    assert.match(spells.text[2], /lightning, thunderstorms and poison blood baths\.$/);
    assert.deepEqual(errors, []);
    await page.close();

    const missing = await open(browser, true);
    assert.deepEqual(await missing.page.evaluate(() => {
      const g = game; g.reset(12345); g.state = 'wave'; g.hives[0].update(200, g); g.update(0.05);
      return [g.hivestorm, g.hives[0].upgrades];
    }), [null, 20]);
    assert.deepEqual(missing.errors, []);
    console.log('PASS: spells learned on time, warned, dodged, storm follows, poison lingers and is cured, no stacking, shared pause, die with the hive, no leaks, missing layer');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
