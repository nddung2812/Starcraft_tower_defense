const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
/* An army stops at UNIT_LIMIT: by hand, for free Troopers and on Redeploy. Bunker crews count; hero, walls and bunkers do not. */
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { window.requestAnimationFrame = () => 1; });
    await page.goto('http://127.0.0.1:8765/?seed=12345');
    await page.waitForFunction(() => window.game?.stage && window.game.hero, null, { polling: 50 });
    const r = await page.evaluate(async () => {
      const { UNIT_LIMIT } = await import('/src/config.js');
      const g = game, out = { limit: UNIT_LIMIT }; g.stage.render = () => {};
      document.getElementById('intro').hidden = true;
      g.reset(12345); g.state = 'build'; g.minerals = 1e6;
      const spots = g.layout.open.filter(([x, y]) => g.canBuildAt(x, y));
      const place = () => { while (spots.length) { const [x, y] = spots.shift(); if (g.canBuildAt(x, y)) return g.placeGunner('marine', x, y); } return null; };
      for (let i = 0; i < UNIT_LIMIT - 1; i++) if (!place()) throw Error('Could not place unit ' + i);
      const room = spots.find(([x, y]) => g.canBuildAt(x, y)); g.placeBunker(room[0], room[1]);
      out.garrisoned = g.garrison(g.gunners.find(u => !u.isHero), g.bunkers[0]) !== false && !!g.gunners.find(u => u.bunker);
      out.almost = [g.armySize, g.armyFull];
      out.last = place(); out.full = [g.armySize, g.armyFull];
      const before = g.minerals; out.over = place(); out.free = g.sendFreeTroopers(3); out.charged = before - g.minerals;
      out.wall = (() => { const s = spots.find(([x, y]) => g.canBuildAt(x, y)); return g.placeWall(s[0], s[1]); })();
      g.lastArmy = [{ kind: 'marine', tier: 0, invested: 60 }]; out.redeployed = g.redeployArmy(); out.waiting = g.lastArmy.length;
      g.emit('change');
      const card = document.querySelector('[data-build="marine"]'); out.card = [card.disabled, card.title];
      out.wallCard = document.querySelector('[data-build="wall"]').disabled;
      out.sold = g.sell(g.gunners.find(u => !u.isHero && !u.bunker)); out.after = [g.armySize, place(), g.armySize];
      return out;
    });
    assert.equal(r.limit, 50);
    assert.equal(r.garrisoned, true, 'a bunker crew is part of the fixture');
    assert.deepEqual(r.almost, [49, false]); assert.equal(r.last, true); assert.deepEqual(r.full, [50, true]);
    assert.equal(r.over, false, 'unit 51 is refused'); assert.equal(r.charged, 0, 'and costs nothing');
    assert.ok(!r.free, 'free Troopers stop at the limit'); assert.equal(r.redeployed, 0); assert.equal(r.waiting, 1);
    assert.notEqual(r.wall, false, 'walls do not count'); assert.equal(r.wallCard, false);
    assert.deepEqual(r.card, [true, 'Trooper · Army full, 50 units']);
    assert.deepEqual(r.after, [49, true, 50], 'salvage makes room');
    assert.deepEqual(errors, []);
    console.log('PASS: 50 units, crews counted, free Troopers and Redeploy held, walls free, salvage makes room');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
