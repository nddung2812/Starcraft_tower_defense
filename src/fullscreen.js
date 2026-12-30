/*
 * Full screen. Optional layer.
 *
 * Anything marked `data-fullscreen` (the toolbar button, the start screen's link) puts the whole
 * page into the browser's own full-screen mode, and so does Shift+V during a battle.
 *
 * Esc is the way back, and it is the browser's doing, not ours: while a page is full screen the
 * browser keeps Esc for itself and the page never sees the key. So that press only leaves full
 * screen; it does not also cancel a placement or clear the selection. The next one does.
 *
 * Where the browser has no full-screen mode for pages (an iPhone) the buttons stay hidden.
 */
const EXPAND = 'M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7';
const SHRINK = 'M20 4l-6 6m0-5v5h5M4 20l6-6m-5 0h5v5';

export function installFullscreen() {
  const root = document.documentElement;
  const enter = root.requestFullscreen || root.webkitRequestFullscreen;
  const leave = document.exitFullscreen || document.webkitExitFullscreen;
  if (!enter || !leave || !(document.fullscreenEnabled ?? document.webkitFullscreenEnabled)) return null;

  const active = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  function toggle() {
    try {
      // Refused (no key or click behind it, or a page that embeds us and forbids it): stay as we are.
      const asked = active() ? leave.call(document) : enter.call(root, { navigationUI: 'hide' });
      asked?.catch?.(() => {});
    } catch { /* an older browser threw instead of rejecting */ }
  }

  function sync() {
    const on = active();
    for (const el of document.querySelectorAll('[data-fullscreen]')) {
      el.hidden = false;
      el.setAttribute('aria-pressed', String(on));
      const icon = el.querySelector('path');
      if (icon) {
        icon.setAttribute('d', on ? SHRINK : EXPAND);
        el.title = on ? 'Leave full screen (Esc)' : 'Full screen (Shift+V)';
      } else {
        el.textContent = on ? 'Leave full screen' : 'Full screen';
      }
    }
  }

  // Delegated, so the copy of the start screen that menu.js makes for its doors needs no wiring.
  document.addEventListener('click', (ev) => {
    const button = ev.target instanceof Element && ev.target.closest('[data-fullscreen]');
    if (!button) return;
    toggle();
    button.blur();   // or Space, which pauses, would press this button again as well
  });

  window.addEventListener('keydown', (ev) => {
    if (!ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || ev.key.toLowerCase() !== 'v') return;
    // typing a name is not issuing orders, and no hotkey works behind the start screen or a dialog
    if (ev.target instanceof HTMLElement && ev.target.closest('input, textarea, [contenteditable]')) return;
    if (!document.getElementById('intro').hidden || document.querySelector('dialog[open]')) return;
    toggle();
  });

  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  sync();

  return { toggle, active };
}
