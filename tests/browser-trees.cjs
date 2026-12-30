// The trees: several low-poly shapes of each kind, picked by where a tree stands, the same every time, at a bounded cost.
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765/?seed=12345';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(URL, { timeout: 90000 });
    await page.waitForFunction(() => window.game?.stage && window.game.zoneMesh, null, { timeout: 90000 });   // software WebGL on a busy machine
    const maps = await page.evaluate(async () => {
      const { biomeFor, BIOME_IDS } = await import('/src/biomes.js');
      const g = game; g.stage.render = () => {}; g.paused = true;
      const look = () => {
        const trees = g.zoneMesh.children.find(o => o.name === 'dressing').children.filter(o => o.name === 'tree'), sections = {}, spots = [];
        for (const m of trees) for (let i = 0; i < m.count; i++) {
          const a = m.instanceMatrix.array, x = a[i * 16 + 12], z = a[i * 16 + 14], k = [Math.floor(x / 24), Math.floor(z / 24)].join();
          (sections[k] ??= new Set()).add(m.uuid); spots.push([x, z, m.geometry.attributes.position.count].join());
        }
        const shapes = [...new Set(trees.map(m => m.geometry))];
        return {
          count: spots.length, shapes: shapes.length, spots: spots.sort().join('|'),
          triangles: Math.max(0, ...shapes.map(s => s.attributes.position.count / 3)),
          sound: shapes.every(s => ['position', 'normal', 'color'].every(n => s.attributes[n].array.every(Number.isFinite))),
          flat: trees.every(m => m.material.flatShading && m.material.vertexColors && !m.material.map),
          perSection: Math.max(0, ...Object.values(sections).map(s => s.size))
        };
      };
      return BIOME_IDS.map(id => {
        let seed = 1; while (biomeFor(seed, 1).id !== id) seed++;
        g.reset(seed); const first = look();
        g.reset(seed); const again = look();
        return { id, ...first, spots: undefined, same: first.spots === again.spots };
      });
    });
    console.log(JSON.stringify(maps));
    for (const m of maps) {
      if (!['highland', 'frost', 'redrock', 'ember'].includes(m.id)) { assert.equal(m.count, 0, `${m.id} has no trees`); continue; }
      assert(m.count > 15, `${m.id}: only ${m.count} trees`);
      assert(m.shapes >= (m.id === 'highland' ? 5 : 3), `${m.id}: only ${m.shapes} shapes`);
      assert(m.triangles <= 300, `${m.id}: a tree of ${m.triangles} triangles`);
      assert(m.perSection <= 4, `${m.id}: ${m.perSection} draw calls in one section`);
      assert(m.sound && m.flat, `${m.id}: broken or smooth-shaded trees`);
      assert(m.same, `${m.id}: the same seed must grow the same trees`);
    }
    assert.deepEqual(errors, []);
    console.log('Trees passed.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
