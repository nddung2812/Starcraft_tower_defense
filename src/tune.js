import { Color } from 'three';
import GUI from '../vendor/lil-gui-0.21.0.esm.min.js';

// The air and colour grade live in worldlight.js. Without that file their controls hide, like any other missing part.
const air = await import('./worldlight.js').catch(() => ({}));

/*
 * Developer panel for the look: sliders over the live scene, opened with ?tune in the address.
 * main.js imports this file only then, so players never download it or lil-gui.
 *
 * Nothing here is saved. "Copy values" puts the numbers on the clipboard so they can be written
 * into scene.js, atmosphere.js and biomes.js by hand.
 *
 * The game keeps writing some of these values itself: atmosphere.js lays down a new palette when
 * the time of day or the environment changes. So each control remembers what you chose (`mine`) and
 * what the game last wanted (`base`), and once a frame compares them with what is really there:
 *  - a control you have not touched simply shows the game's value;
 *  - one you have touched is put back after the game overwrites it while "Hold my values" is on,
 *    and lets go of it when that is off.
 * Reset goes to `base`: how it looked when the panel opened, or the current palette if it has turned.
 */

const DEG = 180 / Math.PI;
const same = (a, b) => (Array.isArray(a) ? a.every((v, i) => Math.abs(v - b[i]) < 1e-6) : Math.abs(a - b) < 1e-6);
const toHex = ([r, g, b]) => `#${new Color(r, g, b).getHexString()}`;
const fromHex = (hex) => new Color(hex).toArray();
const show = (raw) => (Array.isArray(raw) ? toHex(raw) : +raw.toFixed(4));

/* Every reader returns undefined when its light, pass or function is missing, which hides that control. */
const number = (owner, key) => ({
  read: () => (typeof owner()?.[key] === 'number' ? owner()[key] : undefined),
  write: (v) => { owner()[key] = v; }
});
const color = (owner, key = 'color') => ({
  read: () => (owner()?.[key]?.isColor ? owner()[key].toArray() : undefined),
  write: (rgb) => { owner()[key].fromArray(rgb); }
});
/** The colour half of one of worldlight.js's shared vectors; its w is a separate number. */
const tint = (vector) => ({
  read: () => (vector() ? [vector().x, vector().y, vector().z] : undefined),
  write: ([r, g, b]) => { Object.assign(vector(), { x: r, y: g, z: b }); }
});

function controls(stage) {
  const { scene } = stage;
  const light = (kind) => () => scene.children.find((o) => o[kind]);
  const sky = light('isHemisphereLight'), ambient = light('isAmbientLight');
  const sun = () => stage.sun, rim = () => stage.rim, bloom = () => stage.bloom;
  const params = (i) => () => air.WORLD?.params?.[i], grade = (i) => () => air.WORLD?.grade?.[i];

  // The sun's direction as compass angle and height, keeping its distance (the shadow box depends on it).
  const angles = () => {
    const s = stage.setSun && stage.sunOffset;
    return s ? { turn: Math.atan2(s.z, s.x) * DEG, height: Math.atan2(s.y, Math.hypot(s.x, s.z)) * DEG } : undefined;
  };
  const aim = (change) => {
    const { turn, height } = { ...angles(), ...change }, far = stage.sunOffset.length(), flat = far * Math.cos(height / DEG);
    stage.setSun(flat * Math.cos(turn / DEG), far * Math.sin(height / DEG), flat * Math.sin(turn / DEG));
  };
  const angle = (key) => ({ read: () => angles()?.[key], write: (v) => aim({ [key]: v }) });
  const baked = { relight: true };   // part of the baked light, which is redone when the slider is let go

  // [folder, group and key in the copied JSON, label, binding, min, max, step]; a colour has no range
  return [
    ['Picture', 'picture.exposure', 'Exposure', number(() => stage.renderer, 'toneMappingExposure'), 0.4, 3, 0.01],
    ['Picture', 'picture.environmentIntensity', 'Reflections', number(() => scene, 'environmentIntensity'), 0, 2, 0.01],
    ['Sun and rim', 'sun.intensity', 'Sun strength', number(sun, 'intensity'), 0, 6, 0.05],
    ['Sun and rim', 'sun.color', 'Sun colour', { ...color(sun), ...baked }],
    ['Sun and rim', 'sun.direction', 'Sun direction °', { ...angle('turn'), ...baked }, -180, 180, 1],
    ['Sun and rim', 'sun.height', 'Sun height °', { ...angle('height'), ...baked }, 10, 85, 1],
    ['Sun and rim', 'rim.intensity', 'Rim strength', number(rim, 'intensity'), 0, 3, 0.05],
    ['Sun and rim', 'rim.color', 'Rim colour', color(rim)],
    ['Fill light', 'sky.intensity', 'Sky strength', number(sky, 'intensity'), 0, 2, 0.01],
    ['Fill light', 'sky.color', 'Sky colour', color(sky)],
    ['Fill light', 'sky.groundColor', 'Ground colour', color(sky, 'groundColor')],
    ['Fill light', 'ambient.intensity', 'Ambient strength', number(ambient, 'intensity'), 0, 2, 0.01],
    ['Fill light', 'ambient.color', 'Ambient colour', color(ambient)],
    // named after setWorldAir()'s arguments; it needs all ten at once, so each is written where it puts them
    ['Air and colour grade', 'air.mistDensity', 'Mist', number(params(2), 'w'), 0, 1, 0.01],
    ['Air and colour grade', 'air.mist', 'Mist colour', tint(params(2))],
    ['Air and colour grade', 'air.glowPower', 'Sun glow', number(params(3), 'w'), 0, 1.5, 0.01],
    ['Air and colour grade', 'air.glow', 'Glow colour', tint(params(3))],
    ['Air and colour grade', 'air.dustAmount', 'Dust', number(params(5), 'w'), 0, 1.5, 0.01],
    ['Air and colour grade', 'air.dust', 'Dust colour', tint(params(5))],
    ['Air and colour grade', 'air.shadow', 'Shadow tint', tint(grade(0))],
    ['Air and colour grade', 'air.light', 'Highlight tint', tint(grade(1))],
    ['Air and colour grade', 'air.sat', 'Saturation', number(grade(0), 'w'), -1, 1, 0.01],
    ['Air and colour grade', 'air.contrast', 'Contrast', number(grade(1), 'w'), -0.5, 1, 0.01],
    ['Bloom', 'bloom.strength', 'Strength', number(bloom, 'strength'), 0, 2, 0.01],
    ['Bloom', 'bloom.radius', 'Radius', number(bloom, 'radius'), 0, 1, 0.01],
    ['Bloom', 'bloom.threshold', 'Threshold', number(bloom, 'threshold'), 0, 2, 0.01]
  ].map(([folder, id, label, bind, ...range]) => ({ folder, id, label, range, ...bind, base: bind.read(), mine: undefined }));
}

/* Right edge, under the boss bar and above the unit card; on a phone just above the dock, opening upwards. */
const CSS = `
.tune-panel.lil-root { position: absolute; z-index: 7; top: 112px; right: 12px; --width: 260px; max-height: calc(100% - 262px); border-radius: 6px; overflow: hidden; box-shadow: 0 6px 24px #0008; opacity: .94; }
.tune-panel.lil-root.lil-closed { width: auto; }
.tune-panel.lil-root.lil-closed > .lil-title { padding-right: 10px; }
@media (max-width: 1100px) { .tune-panel.lil-root { max-height: calc(100% - 390px); } }
@media (max-width: 760px) { .tune-panel.lil-root { top: auto; bottom: 112px; max-height: 45%; } }
`;

let tune = null;

export function installTune(game, stage) {
  if (tune) return tune;
  const list = controls(stage), view = {}, folders = {};
  const settings = { hold: true };

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const gui = new GUI({ title: 'Tune look', container: document.querySelector('.stage') || document.body, closeFolders: true });
  const root = gui.domElement;
  root.classList.add('tune-panel');
  gui.close();

  // main.js draws a paused game at 4 fps until it hears input on the document. Typing in a field and
  // the browser's colour picker send none, so say so ourselves. Only that listener hears this event.
  const wake = () => document.dispatchEvent(new Event('pointermove'));
  // About 60 ms of work, so it waits for the slider to be let go.
  const relight = () => { game.relight?.(); wake(); };

  /** Bring every control in line with the scene (see the top of the file). */
  function sync() {
    let bake = false;
    for (const c of list) {
      let live = c.read();
      if (live !== undefined && c.mine === undefined) c.base = live;
      else if (live !== undefined && !same(live, c.mine)) {
        c.base = live;
        if (settings.hold) { c.write(c.mine); live = c.mine; bake ||= !!c.relight; } else c.mine = undefined;
      }
      c.widget.show(live !== undefined);
      if (live === undefined || (c.shown !== undefined && same(live, c.shown))) continue;
      c.shown = live;
      view[c.id] = Array.isArray(live) ? toHex(live) : live;
      c.widget.updateDisplay();
    }
    const title = stage.bloom ? 'Bloom' : 'Bloom (High graphics only)';
    if (folders.Bloom._title !== title) folders.Bloom.title(title);
    if (bake) relight();
  }

  for (const c of list) {
    const folder = folders[c.folder] ||= gui.addFolder(c.folder);
    const [min, max, step] = c.range;
    view[c.id] = c.base === undefined ? (step ? min : '#000000') : show(c.base);
    c.widget = (step ? folder.add(view, c.id, min, max, step).decimals(step < 1 ? 2 : 0) : folder.addColor(view, c.id)).name(c.label);
    c.widget.onChange((v) => {
      if (c.read() === undefined) return;
      c.mine = c.shown = step ? v : fromHex(v);
      c.write(c.mine);
      wake();
    });
    if (c.relight) c.widget.onFinishChange(relight);
  }

  /** Everything as plain data: colours as hex, names as the code has them, and what differs from the game. */
  function values() {
    sync();
    const out = {
      seen: { round: game.level, timeOfDay: game.extras?.atmosphere?.phase?.id, environment: game.biome?.id, graphics: stage.quality },
      changed: {}, values: {}
    };
    for (const c of list) {
      const now = c.read() ?? c.mine, [group, key] = c.id.split('.');
      out.values[group] ||= {};
      out.values[group][key] = now === undefined ? null : show(now);
      if (c.mine !== undefined && !same(c.mine, c.base)) out.changed[c.id] = { from: show(c.base), to: show(c.mine) };
    }
    const s = stage.sunOffset;
    if (s) out.values.sun.at = [s.x, s.y, s.z].map((v) => +v.toFixed(2));   // the form PHASES uses in atmosphere.js
    return out;
  }

  async function copy() {
    const text = JSON.stringify(values(), null, 2);
    console.log(text);
    try { await navigator.clipboard.writeText(text); copyButton.name('Copied'); }
    catch { copyButton.name('Clipboard blocked: see the console'); }
    setTimeout(() => copyButton.name('Copy values'), 2000);
    return text;
  }

  function reset() {
    sync();
    let bake = false;
    for (const c of list) {
      if (c.mine === undefined) continue;
      c.mine = undefined;
      if (c.read() === undefined) continue;   // bloom in Eco: the next one starts from the game's numbers
      c.write(c.base);
      bake ||= !!c.relight;
    }
    sync();
    if (bake) relight(); else wake();
  }

  gui.add(settings, 'hold').name('Hold my values');
  const copyButton = gui.add({ copy }, 'copy').name('Copy values');
  gui.add({ reset }, 'reset').name('Reset');

  // The game listens for the mouse on its canvas and for keys on the window. Keys typed here stop here.
  root.addEventListener('keydown', (ev) => ev.stopPropagation());
  // A drag that wanders off the panel still belongs to its slider, not to the canvas underneath.
  root.addEventListener('pointerdown', (ev) => ev.target.closest('.lil-slider')?.setPointerCapture(ev.pointerId));
  // A clicked button would keep the focus and swallow the next hotkey, or press itself again on Space.
  root.addEventListener('click', (ev) => {
    const el = document.activeElement;
    if (ev.detail && root.contains(el) && el.matches('button, [type="checkbox"]')) el.blur();
  });
  // The canvas cancels its mouse presses, so clicking the map would leave a field here holding the keyboard.
  document.addEventListener('pointerdown', (ev) => {
    if (!root.contains(ev.target) && root.contains(document.activeElement)) document.activeElement.blur();
  }, { capture: true, passive: true });

  (function tick() { sync(); requestAnimationFrame(tick); })();
  tune = { gui, values, copy, reset, settings };
  return tune;
}
