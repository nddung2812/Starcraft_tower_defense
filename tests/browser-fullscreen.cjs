// Full screen: the toolbar button, the start screen's link, Shift+V, the way back, and a missing layer.
//
// Chrome refuses full screen to a page a test is driving ("not granted", even for a real click on a
// bare page, headless or in a visible window; tried Dec 30, 2026 on Chrome 159). So this suite gives
// the page a stand-in for the browser's API: it only says yes inside a real click or key press, and
// `browserLeaves()` plays the browser ending full screen, which is what Esc does. The real Esc is
// the browser's own and has to be tried by hand.
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765';

function standIn() {
  let el = null;
  const changed = () => document.dispatchEvent(new Event('fullscreenchange'));
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el });
  Element.prototype.requestFullscreen = function () {
    if (!navigator.userActivation.isActive) return Promise.reject(new TypeError('not granted'));
    el = this; changed();
    return Promise.resolve();
  };
  document.exitFullscreen = () => { el = null; changed(); return Promise.resolve(); };
  window.browserLeaves = () => { el = null; changed(); };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(standIn);
    await page.goto(URL); await page.waitForFunction(() => window.game?.extras?.fullscreen);
    await page.evaluate(() => { game.stage.render = () => {}; });

    const full = () => page.evaluate(() => document.fullscreenElement === document.documentElement);
    const tool = page.locator('#btnFullscreen');
    const link = page.locator('#intro [data-fullscreen]');

    // ---- the start screen ----
    assert.equal(await link.isVisible(), true, 'the start screen offers full screen');
    assert.equal(await link.textContent(), 'Full screen');
    assert.equal(await link.getAttribute('type'), 'button', 'it must not submit the start form');
    await link.click();
    assert.equal(await full(), true, 'the whole page goes full screen, not just the canvas');
    assert.equal(await link.textContent(), 'Leave full screen');
    assert.equal(await page.locator('#intro').isVisible(), true, 'and the start screen is still open');
    await link.click();
    assert.equal(await full(), false);
    assert.equal(await link.textContent(), 'Full screen');

    // No hotkey behind the start screen, and typing a name never toggles anything.
    await page.keyboard.press('Shift+V');
    await page.locator('#playerName').focus();
    await page.keyboard.press('Shift+V');
    assert.equal(await full(), false, 'Shift+V does nothing on the start screen');
    await page.locator('#playerName').fill('');

    // ---- in a battle ----
    await page.locator('#introBtn').click();
    await page.waitForFunction(() => document.getElementById('intro').hidden);
    await page.evaluate(() => { game.paused = true; game.emit('change'); });
    await page.addStyleTag({ content: '#pauseMenu{display:none!important}' });
    assert.equal(await tool.isVisible(), true, 'the toolbar has the button');
    assert.equal(await tool.getAttribute('aria-pressed'), 'false');
    assert.match(await tool.getAttribute('title'), /^Full screen \(Shift\+V\)$/);
    const hud = () => page.evaluate(() => { const h = document.querySelector('.hud'); return { fits: h.scrollWidth <= h.clientWidth, rows: h.offsetHeight }; });
    const wide = await hud();
    assert.equal(wide.fits, true, 'the toolbar still fits at 1440');

    await tool.click();
    assert.equal(await full(), true);
    assert.equal(await tool.getAttribute('aria-pressed'), 'true');
    assert.match(await tool.getAttribute('title'), /^Leave full screen \(Esc\)$/);
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'the button lets go of focus, so Space only pauses');
    await page.keyboard.press('Space');
    assert.equal(await full(), true, 'Space did not press the button again');
    await page.evaluate(() => { game.paused = true; game.emit('change'); });

    // The browser ending full screen (Esc) puts the button back and leaves the game alone.
    await page.keyboard.press('q');
    assert.equal(await page.locator('.card--on').count(), 1);
    await page.evaluate(() => browserLeaves());
    assert.equal(await tool.getAttribute('aria-pressed'), 'false');
    assert.match(await tool.getAttribute('title'), /^Full screen \(Shift\+V\)$/);
    assert.equal(await page.locator('.card--on').count(), 1, 'leaving full screen does not cancel a placement');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.card--on').count(), 0, 'the next Esc does');

    // Shift+V goes in and comes back, and arms nothing on the way.
    await page.keyboard.press('Shift+V');
    assert.equal(await full(), true, 'Shift+V enters');
    assert.equal(await page.locator('.card--on').count(), 0, 'Shift+V builds nothing');
    await page.keyboard.press('Shift+V');
    assert.equal(await full(), false, 'Shift+V leaves');
    await page.keyboard.press('v');
    assert.equal(await full(), false, 'plain V is still the Vector');
    assert.equal(await page.locator('.card--on').getAttribute('data-build'), 'falcon');
    await page.keyboard.press('Escape');

    // Not behind a dialog.
    await page.evaluate(() => document.getElementById('careerDialog').showModal());
    await page.keyboard.press('Shift+V');
    assert.equal(await full(), false, 'no hotkey behind a dialog');
    await page.evaluate(() => document.getElementById('careerDialog').close());

    // ---- one row at the narrowest desktop width, and with the other settings below it ----
    await page.setViewportSize({ width: 901, height: 700 });
    const narrow = await hud();
    assert.equal(narrow.fits, true, 'the toolbar still fits at 901');
    assert.ok(narrow.rows <= wide.rows, `and stays one row (${narrow.rows}px against ${wide.rows}px)`);
    await page.setViewportSize({ width: 390, height: 760 });
    assert.equal(await tool.isVisible(), false);
    await page.locator('#btnMore').click();
    assert.equal(await tool.isVisible(), true, 'on a narrow screen it sits with the other settings');
    assert.deepEqual(errors, []);
    await page.close();

    // ---- a browser with no full-screen mode for pages (an iPhone): nothing is offered ----
    const phone = await browser.newPage({ viewport: { width: 390, height: 760 } });
    const phoneErrors = []; phone.on('pageerror', e => phoneErrors.push(e.message));
    await phone.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false }));
    await phone.goto(URL); await phone.waitForFunction(() => window.game?.extras && 'fullscreen' in game.extras);
    assert.equal(await phone.evaluate(() => game.extras.fullscreen), null);
    assert.equal(await phone.locator('[data-fullscreen]:visible').count(), 0, 'no button that cannot work');
    assert.deepEqual(phoneErrors, []);
    await phone.close();

    // ---- without the layer the buttons stay hidden and the game plays on ----
    const bare = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const bareErrors = []; bare.on('pageerror', e => bareErrors.push(e.message));
    await bare.addInitScript(standIn);
    await bare.route('**/src/fullscreen.js', r => r.abort());
    await bare.goto(URL); await bare.waitForFunction(() => window.game?.extras?.touch);
    await bare.waitForTimeout(300);
    assert.equal(await bare.locator('[data-fullscreen]:visible').count(), 0, 'no dead buttons');
    await bare.locator('#introBtn').click();
    await bare.waitForFunction(() => document.getElementById('intro').hidden);
    await bare.evaluate(() => { game.stage.render = () => {}; for (let i = 0; i < 40; i++) game.update(0.05); });
    await bare.keyboard.press('Shift+V');
    assert.equal(await bare.evaluate(() => !!document.fullscreenElement), false);
    assert.equal(await bare.locator('#btnFullscreen').isVisible(), false);
    assert.deepEqual(bareErrors, []);

    console.log('PASS: start screen link, toolbar button, Shift+V, the browser leaving, focus, dialogs, layout at 1440/901/390, no full-screen support and a missing layer');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
