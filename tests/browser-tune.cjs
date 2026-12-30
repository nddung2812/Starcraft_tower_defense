// The ?tune panel: absent without the flag, drives the live look, copies and resets, and keeps its input out of the game.
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const errors = [];
    const open = async (query, viewport = { width: 1440, height: 900 }) => {
      const context = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
      const page = await context.newPage(); page.files = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', r => page.files.push(r.url()));
      await page.goto('http://127.0.0.1:8765/' + query);
      await page.waitForFunction(() => window.game?.extras?.atmosphere);
      return page;
    };
    const start = async (page) => {
      await page.locator('#introBtn').click();
      await page.waitForFunction(() => document.getElementById('intro').hidden && !document.querySelector('.menu-shell:not(#intro)'));
      await page.evaluate(() => { game.paused = true; });
    };

    // ---- a player's visit neither downloads nor shows it ----
    const plain = await open('');
    await plain.waitForLoadState('networkidle');
    assert.deepEqual(plain.files.filter(f => /lil-gui|tune\.js/.test(f)), []);
    assert.equal(await plain.locator('.lil-gui').count(), 0);
    assert.equal(await plain.evaluate(() => 'tune' in game.extras), false);
    await plain.context().close();

    // ---- ?tune: there, collapsed, folders closed, clear of the toolbar, minimap and dock ----
    const clear = async (page) => {
      const hit = await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect(), p = box('.tune-panel');
        return ['.hud', '#minimap', '.dock'].filter(s => { const b = box(s); return p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top; });
      });
      assert.deepEqual(hit, [], `Panel covers ${hit}`);
    };
    const phone = await open('?tune', { width: 390, height: 844 });
    await phone.waitForFunction(() => game.extras.tune);
    await start(phone); await clear(phone);
    await phone.locator('.tune-panel > .lil-title').click();
    await phone.waitForTimeout(400); await clear(phone);
    await phone.context().close();

    const page = await open('?tune');
    await page.waitForFunction(() => game.extras.tune);
    await start(page);
    const panel = page.locator('.tune-panel');
    assert.equal(await panel.count(), 1);
    assert.ok((await panel.boundingBox()).height < 40, 'Panel starts as its title bar');
    assert.equal(await panel.locator('.lil-gui:not(.lil-closed)').count(), 0);
    await clear(page);

    // ---- a second install is the same panel ----
    assert.equal(await page.evaluate(async () => (await import('/src/tune.js')).installTune(game, game.stage) === game.extras.tune), true);
    assert.equal(await page.locator('.lil-gui.lil-root').count(), 1);

    // ---- helpers: a control's row by label, typing into it, and what the game holds ----
    await panel.locator('> .lil-title').click();
    for (const name of ['Picture', 'Sun and rim', 'Air and colour grade']) await panel.getByRole('button', { name }).click();
    await page.waitForTimeout(400); await clear(page);
    const row = (label) => panel.locator('.lil-controller', { has: page.locator('.lil-name', { hasText: new RegExp(`^${label}$`) }) });
    const type = async (label, value) => { const f = row(label).locator('input[type=text], input[type=number]'); await f.fill(String(value)); await f.blur(); };
    const look = () => page.evaluate(async () => {
      const { WORLD } = await import('/src/worldlight.js'), s = game.stage;
      return { exposure: s.renderer.toneMappingExposure, sun: s.sun.intensity, sunColor: '#' + s.sun.color.getHexString(), at: s.sunOffset.toArray(),
        contrast: WORLD.grade[1].w, mist: WORLD.params[2].w, dust: WORLD.params[5].toArray() };
    });
    const before = await look();

    // ---- controls change the values they name ----
    await type('Exposure', 2.05); await type('Sun strength', 3.5); await type('Contrast', 0.6);
    await type('Mist', 0.8); await type('Sun colour', '#ff8800');
    await page.evaluate(() => { window.bakes = 0; const bake = game.relight; game.relight = function () { window.bakes++; return bake.call(this); }; });
    await type('Sun direction °', 40);
    let now = await look();
    assert.equal(now.exposure, 2.05); assert.equal(now.sun, 3.5); assert.equal(now.contrast, 0.6); assert.equal(now.mist, 0.8); assert.equal(now.sunColor, '#ff8800');
    assert.ok(Math.abs(Math.atan2(now.at[2], now.at[0]) * 180 / Math.PI - 40) < 1e-6 && Math.abs(Math.hypot(...now.at) - Math.hypot(...before.at)) < 1e-6, 'Sun turned, same distance');
    assert.equal(await page.evaluate(() => bakes), 1, 'Turning the sun redoes the baked shadows once');

    // ---- Copy values ----
    await panel.getByRole('button', { name: 'Copy values' }).click();
    await panel.getByRole('button', { name: 'Copied' }).waitFor();
    const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(copied.values.picture.exposure, 2.05); assert.equal(copied.values.sun.intensity, 3.5); assert.equal(copied.values.air.contrast, 0.6);
    assert.equal(copied.values.sun.color, '#ff8800'); assert.equal(copied.values.bloom.strength, null);
    assert.deepEqual(Object.keys(copied.changed).sort(), ['air.contrast', 'air.mistDensity', 'picture.exposure', 'sun.color', 'sun.direction', 'sun.intensity']);

    // ---- held through a change of time of day, while untouched controls follow it ----
    const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const turn = async (level) => { await page.evaluate((l) => game.extras.atmosphere.apply(l), level); await frames(); };
    const dusk = await page.evaluate(async () => {   // the numbers themselves are being tuned, so read them
      const p = (await import('/src/atmosphere.js')).phaseFor(4); return { rim: p.rim.toString(16).padStart(6, '0'), sunPower: p.sunPower };
    });
    await turn(4);
    now = await look();
    assert.equal(now.sun, 3.5); assert.equal(now.sunColor, '#ff8800'); assert.equal(now.mist, 0.8);
    assert.ok(Math.abs(Math.atan2(now.at[2], now.at[0]) * 180 / Math.PI - 40) < 1e-6);
    assert.equal(await row('Rim colour').locator('input[type=text]').inputValue(), dusk.rim);
    await turn(1);

    // ---- Reset ----
    await panel.getByRole('button', { name: 'Reset' }).click();
    const after = await look();
    for (const [key, was] of Object.entries(before)) {
      const flat = (v) => [v].flat();
      flat(was).forEach((v, i) => typeof v === 'number' ? assert.ok(Math.abs(v - flat(after[key])[i]) < 1e-6, `${key} was not restored`) : assert.equal(flat(after[key])[i], v));
    }

    // ---- with the hold off, the next palette wins ----
    await type('Sun strength', 3.5);
    await row('Hold my values').locator('input').uncheck();
    await turn(4);
    assert.equal((await look()).sun, dusk.sunPower);
    await row('Hold my values').locator('input').check();
    await turn(1);

    // ---- bloom comes and goes with High graphics, and a held value returns with it ----
    const bloom = panel.locator('.lil-gui', { has: page.locator('.lil-title', { hasText: /^Bloom/ }) });
    await bloom.locator('.lil-title').click();
    assert.equal(await row('Threshold').isVisible(), false);
    await page.evaluate(() => { game.stage.render = () => {}; game.stage.setQuality('high'); }); await frames();
    await type('Threshold', 0.5);
    assert.equal(await page.evaluate(() => game.stage.bloom.threshold), 0.5);
    await page.evaluate(() => game.stage.setQuality('low')); await frames();
    assert.equal(await row('Threshold').isVisible(), false);
    await page.evaluate(() => game.stage.setQuality('high')); await frames();
    assert.equal(await page.evaluate(() => game.stage.bloom.threshold), 0.5);
    await page.evaluate(() => { game.stage.setQuality('low'); delete game.stage.render; });

    // ---- dragging a slider (and off the panel, over the battlefield) or turning the wheel leaves the camera alone ----
    const camera = () => page.evaluate(() => { const s = game.stage; return [s.focus.toArray(), s.dist, s.yaw, s.pitch, document.getElementById('selbox').hidden]; });
    await row('Exposure').scrollIntoViewIfNeeded();
    const still = await camera(), slider = await row('Exposure').locator('.lil-slider').boundingBox();
    const strayed = () => page.evaluate(() => window.canvasMoves);
    await page.evaluate(() => { window.canvasMoves = 0; document.getElementById('game').addEventListener('pointermove', () => window.canvasMoves++); });
    const x = slider.x + slider.width / 2, y = slider.y + slider.height / 2, held = (await look()).exposure;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x - 20, y, { steps: 4 }); await page.mouse.move(x - 500, y + 150, { steps: 6 });
    assert.equal((await look()).exposure, 0.4, 'The drag reached the slider'); assert.notEqual(held, 0.4);
    assert.equal(await strayed(), 0);
    await page.mouse.up();
    await page.mouse.move(x, slider.y - 4); await page.mouse.wheel(0, 300);
    await panel.locator('> .lil-title').hover(); await page.mouse.wheel(0, 300);
    await page.waitForTimeout(100);
    assert.deepEqual(await camera(), still);

    // ---- a paused game redraws at once for a value typed in, with no mouse movement to wake it ----
    await page.waitForTimeout(600);
    const wait = await page.evaluate(() => new Promise(done => {
      const s = game.stage, draw = s.render.bind(s); let from = 0, drawn = 0;
      s.render = () => { draw(); if (from && s.renderer.toneMappingExposure === 1.7 && ++drawn === 3) { delete s.render; done(performance.now() - from); } };
      const field = [...document.querySelectorAll('.tune-panel .lil-controller')].find(c => c.textContent.startsWith('Exposure')).querySelector('input');
      from = performance.now(); field.value = '1.7'; field.dispatchEvent(new Event('input'));
    }));
    console.log(`Three frames after a change while paused: ${Math.round(wait)} ms (at the 4 fps idle rate they would take at least 500)`);
    assert.ok(wait < 450, `Three frames took ${wait} ms`);

    // ---- keys typed in the panel stay in it; afterwards the hotkeys work again ----
    const placing = () => page.locator('#buildBar .card--on').count();
    const state = () => page.evaluate(() => ({ paused: game.paused, yaw: game.stage.yaw, dist: game.stage.dist, panel: document.querySelector('.app').classList.contains('is-inspecting') }));
    const quiet = await state();
    await row('Exposure').locator('input').focus();
    for (const key of ['i', 'w', ',', '-', 'Space', 'ArrowUp']) await page.keyboard.press(key);
    await panel.getByRole('button', { name: 'Picture' }).focus();
    for (const key of ['i', 'w', ',', '-']) await page.keyboard.press(key);
    await frames();
    assert.deepEqual(await state(), quiet); assert.equal(await placing(), 0); assert.deepEqual((await camera())[0], still[0]);
    await panel.getByRole('button', { name: 'Fill light' }).click();   // a mouse click must not keep the keyboard
    await page.keyboard.press('i');
    assert.equal((await state()).panel, true);
    await page.keyboard.press('i');
    await row('Exposure').locator('input').click();
    await page.locator('#game').click({ position: { x: 700, y: 400 } });   // nor a field, once you are back on the map
    await page.keyboard.press('i');
    assert.equal((await state()).panel, true);

    assert.deepEqual(errors, []);
    console.log('PASS: no panel or download without ?tune, collapsed and out of the way, one panel, live controls, copy, hold, reset, bloom coming and going, camera and hotkeys untouched');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
