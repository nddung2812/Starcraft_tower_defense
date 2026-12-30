// The hero's gear screen: a dialog that pauses the battle while it is open, so nothing sits over the
// fight. Every string goes in through textContent, because item names come back out of browser storage.
// "Equip best" does everything at once; the tabs are for players who want to choose for themselves.
// Everything works by clicking (and so by keyboard and touch); dragging gear on and off is a shortcut.
import { HERO, LOOT } from './config.js';
import {
  ATTRS, FORGE_SIZE, GEMS, SLOTS, canMergeGem, compareWorn, forgePlan, forgeSpares, freePoints, gearTotals, gemMod, gemName,
  heroPower, itemGain, modLine, optimize, sheetRows, xpToNext
} from './heroitems.js';

const ICONS = {
  weapon: 'M2 13h13l2-3h5v3l-4 2h-5l-2 5h-3l1-5H2Z',
  blade: 'M20 2l2 2-11 11-2-2ZM6 12l6 6-2 2-2-2-3 3-1-1 3-3-2-2Z',
  armor: 'M12 2l8 3v6c0 6-8 11-8 11S4 17 4 11V5Z',
  relic: 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z',
  helm: 'M12 2c-5 0-8 4-8 9v8l5 3v-7H7v-3h10v3h-2v7l5-3v-8c0-5-3-9-8-9Z',
  gloves: 'M7 22v-6l-4-5 2-2 2 2V4h2v6h1V2h2v8h1V3h2v7h1V5h2v10l-2 3v4Z',
  boots: 'M7 2h7v11l7 4v4H6v-4l1-3Z',
  ring: 'M9 2h6l2 3-3 3a7 7 0 1 1-4 0L7 5Zm3 8a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z'
};
const GEM_ICON = 'M7 3h10l5 6-10 13L2 9Zm1 2-3 4h14l-3-4Z';
const TABS = { gear: 'Gear', gems: 'Gems', combine: 'Combine', stats: 'Stats' };
const GROUPS = { arms: 'Rifle or blade', guard: 'Armor, helm, gloves or boots', charm: 'Relic or ring' };

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function icon(d) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  return svg;
}

/** A button that names what it does in data attributes; one listener on the dialog reads them. */
function button(className, text, data = {}) {
  const node = el('button', className, text);
  node.type = 'button';
  Object.assign(node.dataset, data);
  return node;
}

const some = (n, word) => n ? [`${n} ${word}${n > 1 ? 's' : ''}`] : [];
const list = words => words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0];
const gemKey = gem => `${gem.kind}:${gem.rank}`;
const gemFrom = key => { const [kind, rank] = key.split(':'); return { kind, rank: Number(rank) }; };
const gemEffect = (gem, slot) => modLine(...gemMod(gem, slot));

export class HeroPanel {
  constructor(corps) {
    this.corps = corps;
    this.game = corps.game;
    this.picked = null;        // an item id
    this.gem = null;           // or a gem key; never both
    this.tab = 'gear';
    this.did = '';             // what Equip best just did
    this.anvil = [];           // bag items waiting to be combined; they stay in the bag until then
    this.drag = null;
    this.resume = false;
    const d = this.dialog = el('dialog', 'career-dialog hero-dialog');
    d.id = 'heroDialog';
    d.setAttribute('aria-labelledby', 'heroName');
    d.innerHTML = `
      <header class="hero-sheet__head">
        <div><h2 id="heroName"></h2><p id="heroLevel" class="hero-sheet__level"></p></div>
        <button id="heroClose" class="btn btn--primary" type="button">Return to battlefield</button>
      </header>
      <div class="hero-xp" role="progressbar" aria-label="Experience" aria-valuemin="0" aria-valuemax="100"><i id="heroXpFill"></i><span id="heroXpText"></span></div>
      <div class="hero-best">
        <button id="heroBest" class="btn btn--primary" type="button" data-act="best" data-key="best">Equip best</button>
        <p id="heroBestText" aria-live="polite"></p>
      </div>
      <nav id="heroTabs" class="hero-tabs" aria-label="Hero screens"></nav>
      <div id="heroBoard" class="hero-board">
        <div id="heroView" class="hero-view"></div>
        <div id="heroDetail" class="hero-detail" aria-live="polite"></div>
      </div>`;
    document.body.append(d);
    d.querySelector('#heroClose').addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      if (this.resume && this.game.paused && !this.game.ended) this.game.togglePause();
      this.resume = false;
    });
    d.addEventListener('click', event => this.onClick(event));
    d.addEventListener('dragstart', event => {
      const from = event.target.closest?.('[data-item]');
      if (!from) return;
      this.drag = from.dataset.item;
      event.dataTransfer.setData('text/plain', '');
      event.dataTransfer.effectAllowed = 'move';
    });
    d.addEventListener('dragover', event => { if (this.dropAction(event.target)) event.preventDefault(); });
    d.addEventListener('drop', event => {
      const act = this.dropAction(event.target);
      if (!act) return;
      event.preventDefault();
      act();
      this.drag = null;
      this.render();
    });
    d.addEventListener('dragend', () => { this.drag = null; });
  }

  open() {
    const g = this.game;
    if (this.dialog.open || g.ended || g.pendingEvolution || !document.getElementById('intro').hidden) return false;
    this.resume = !g.paused;
    if (this.resume) g.togglePause();
    this.picked = this.gem = null;
    this.tab = 'gear';
    this.did = '';
    this.anvil = [];
    this.render();
    this.dialog.showModal();
    return true;
  }

  /* ---------------- input ---------------- */

  onClick(event) {
    const cell = event.target.closest('[data-item], [data-gem], [data-act]');
    if (!cell) return;
    const { item, gem, act } = cell.dataset;
    if (act !== 'best') this.did = '';
    if (act) this.run(act, cell.dataset);
    else if (gem) { this.gem = gem; this.picked = null; }
    else if (this.tab === 'combine') this.toAnvil(item);
    else {
      this.picked = item;
      this.gem = null;
      if (event.detail === 2 && this.inBag(item)) this.corps.wear(item);     // a double click wears it
    }
    this.render();
    if (gem || (item && this.tab === 'gear')) this.dialog.querySelector('#heroDetail').scrollIntoView({ block: 'nearest' });   // on a phone the card is off screen
  }

  run(act, data) {
    const { corps } = this;
    if (act === 'best') {
      const done = corps.equipBest(), did = [...some(done.items, 'item'), ...some(done.gems, 'gem'), ...some(done.points, 'point')];
      this.did = `Done${did.length ? `: ${list(did)} put to use` : ''}. Power ${done.from} → ${done.to}`;
      this.picked = this.gem = null;
    }
    if (act === 'tab') { this.tab = data.tab; this.picked = this.gem = null; }
    if (act === 'equip') { this.picked = data.id; corps.wear(data.id); }
    if (act === 'takeoff') corps.takeOff(this.picked);
    if (act === 'scrap') { corps.breakDown(this.picked); this.picked = null; }
    if (act === 'spend') corps.spend(data.attr);
    if (act === 'respec') corps.respec();
    if (act === 'set') corps.socket(data.id, gemFrom(data.set));
    if (act === 'pull') corps.unsocket(this.picked, Number(data.at));
    if (act === 'merge') { const made = corps.merge(gemFrom(this.gem)); if (made) this.gem = gemKey(made); }
    if (act === 'spares') this.anvil = forgeSpares(corps.profile, this.game.baseLevel);
    if (act === 'unanvil') this.anvil = this.anvil.filter(id => id !== data.id);
    if (act === 'forge') {
      const made = corps.forge(this.anvil);
      if (made) { this.anvil = []; this.picked = made.id; this.gem = null; }
    }
  }

  inBag(id) { return this.corps.profile.bag.find(i => i.id === id) || null; }

  /** Whether a bag item may join what is already waiting to be combined. */
  fitsAnvil(id) {
    const item = this.inBag(id), first = this.inBag(this.anvil[0]);
    return !!item && !this.anvil.includes(id) && this.anvil.length < FORGE_SIZE && (!first || first.rarity === item.rarity);
  }

  toAnvil(id) {
    if (this.fitsAnvil(id)) this.anvil.push(id);
    else this.anvil = this.anvil.filter(other => other !== id);       // a second click takes it out again
    this.picked = null;
  }

  /** What letting go of the drag over `target` would do, or null. */
  dropAction(target) {
    const { drag, corps } = this;
    if (!drag || !target.closest) return null;
    const mine = this.inBag(drag), slot = target.closest('[data-slot]')?.dataset.slot;
    if (mine && slot === mine.slot) return () => { corps.wear(drag); this.picked = drag; };
    if (!mine && target.closest('.hero-list') && corps.profile.bag.length < HERO.bag) return () => corps.takeOff(drag);
    return null;
  }

  find(id) {
    return Object.values(this.corps.profile.worn).find(i => i?.id === id) || this.inBag(id);
  }

  /* ---------------- drawing ---------------- */

  cell(item, slot) {
    if (!item) {
      const empty = button('hero-item is-empty', '');
      empty.disabled = true;
      empty.setAttribute('aria-label', `${LOOT.slots[slot].name} slot, empty`);
      empty.append(icon(ICONS[slot]));
      return empty;
    }
    const node = button(`hero-item is-${item.rarity}`, '', { item: item.id, key: item.id });
    const gems = item.sockets.filter(Boolean).length;
    node.draggable = true;
    node.title = item.name;
    node.setAttribute('aria-label', `${LOOT.rarity[item.rarity].name} ${LOOT.slots[item.slot].name}: ${item.name}${item.sockets.length ? `, ${gems} of ${item.sockets.length} sockets filled` : ''}`);
    node.setAttribute('aria-pressed', String(item.id === this.picked));
    node.classList.toggle('is-forging', this.anvil.includes(item.id));
    this.face(node, item);
    return node;
  }

  /** An item's picture: its kind, its rarity's colour and its sockets. */
  face(node, item) {
    node.append(icon(ICONS[item.slot]));
    if (item.sockets.length) {
      const pips = el('span', 'hero-pips');
      for (const gem of item.sockets) {
        const pip = el('i');
        if (gem) pip.style.background = LOOT.gemKinds[gem.kind].color;
        pips.append(pip);
      }
      node.append(pips);
    }
  }

  /** A bag item in words: what it is, what it does, how much stronger it makes the hero, and a button to wear it. */
  row({ item, gain }) {
    const row = el('div', `hero-row${gain > 0 ? ' is-better' : ''}`), pick = button('hero-row__pick', '', { item: item.id, key: item.id });
    const face = el('span', `hero-item is-${item.rarity}`), words = el('span', 'hero-row__words');
    this.face(face, item);
    words.append(el('strong', `is-${item.rarity}`, item.name),
      el('small', '', item.power ? LOOT.legendaries[item.power].text : Object.entries(item.mods).map(([id, value]) => modLine(id, value)).join(', ')));
    pick.draggable = true;
    pick.setAttribute('aria-pressed', String(item.id === this.picked));
    pick.append(face, words, el('b', gain > 0 ? 'is-up' : '', `${gain > 0 ? '▲ +' : gain < 0 ? '−' : ''}${Math.abs(gain)}`));
    pick.lastChild.title = 'Power if you wear it';
    const wear = button(`btn${gain > 0 ? ' btn--primary' : ''}`, 'Wear', { act: 'equip', id: item.id, key: `wear:${item.id}` });
    wear.setAttribute('aria-label', `Wear ${item.name}`);
    row.append(pick, wear);
    return row;
  }

  gemChip(gem, className = 'hero-gem') {
    const node = button(className, '');
    node.style.setProperty('--tone', LOOT.gemKinds[gem.kind].color);
    node.append(icon(GEM_ICON));
    return node;
  }

  render() {
    const { profile, name } = this.corps, $ = id => this.dialog.querySelector('#' + id);
    const focus = this.dialog.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const capped = profile.level >= HERO.maxLevel, need = xpToNext(profile.level);
    const base = this.game.baseLevel, level = capped ? `Level ${profile.level} · maximum` : `Level ${profile.level}`;
    this.anvil = this.anvil.filter(id => this.inBag(id));
    $('heroName').textContent = name;
    $('heroLevel').textContent = `${level} · Power ${Math.round(heroPower(profile, base))}`;
    $('heroXpFill').style.width = capped ? '100%' : `${Math.min(100, profile.xp / need * 100)}%`;
    $('heroXpText').textContent = capped ? 'Fully trained' : `${Math.floor(profile.xp).toLocaleString()} / ${need.toLocaleString()} XP`;
    this.dialog.querySelector('.hero-xp').setAttribute('aria-valuenow', String(capped ? 100 : Math.round(profile.xp / need * 100)));

    // Equip best says beforehand what it would do, worked out on a copy.
    const plan = optimize(structuredClone(profile), base), todo = [...some(plan.items, 'better item'), ...some(plan.gems, 'gem'), ...some(plan.points, 'point')];
    const useful = plan.to > plan.from || todo.length > 0;
    $('heroBest').disabled = !useful;
    $('heroBestText').textContent = this.did || (useful ? `${todo.length ? `${list(todo)} to use. ` : ''}Power ${plan.from} → ${plan.to}` : 'You are wearing the best you have.');
    $('heroBestText').classList.toggle('is-up', !!this.did);

    const free = freePoints(profile), marks = { gear: profile.bag.length, gems: GEMS.reduce((sum, kind) => sum + profile.gems[kind].reduce((a, b) => a + b, 0), 0), stats: free };
    $('heroTabs').replaceChildren(...Object.entries(TABS).map(([id, text]) => {
      const tab = button('hero-tab', marks[id] ? `${text} · ${marks[id]}${id === 'stats' ? ' to spend' : ''}` : text, { act: 'tab', tab: id, key: `tab:${id}` });
      if (id === this.tab) tab.setAttribute('aria-current', 'true');
      return tab;
    }));
    const view = $('heroView'), scroll = view.querySelector('.hero-list')?.scrollTop || 0;
    $('heroBoard').dataset.tab = this.tab;
    view.replaceChildren(...{ gear: () => this.gearView(), gems: () => this.gemView(), combine: () => this.combineView(), stats: () => this.statsView() }[this.tab]());
    if (scroll && view.querySelector('.hero-list')) view.querySelector('.hero-list').scrollTop = scroll;
    $('heroDetail').hidden = this.tab === 'stats';
    $('heroDetail').replaceChildren(...(this.gem ? this.gemCard() : this.itemCard()));
    if (focus) [...this.dialog.querySelectorAll('[data-key]')].find(n => n.dataset.key === focus && !n.disabled)?.focus({ preventScroll: true });
  }

  gearView() {
    const { profile } = this.corps, worn = el('div', 'hero-worn'), bag = el('div', 'hero-list');
    worn.append(...SLOTS.map(slot => {
      const box = el('div', `hero-slot hero-slot--${slot}`);
      box.dataset.slot = slot;
      box.append(this.cell(profile.worn[slot], slot), el('span', '', LOOT.slots[slot].name));
      return box;
    }));
    const rows = profile.bag.map(item => ({ item, gain: itemGain(profile, item, this.game.baseLevel) })).sort((a, b) => b.gain - a.gain);
    const better = rows.filter(r => r.gain > 0), spare = rows.filter(r => r.gain <= 0);
    if (better.length) bag.append(el('h3', 'is-up', 'Better than what you wear'), ...better.map(r => this.row(r)));
    if (spare.length) bag.append(el('h3', '', 'Spare'), ...spare.map(r => this.row(r)));
    if (!rows.length) bag.append(el('p', 'hero-hint', 'Your bag is empty. Beat a boss (every 5 rounds) and its loot flies to you.'));
    return [worn, bag];
  }

  statsView() {
    const { profile } = this.corps, free = freePoints(profile), points = el('section'), stats = el('section'), skills = el('section', 'hero-wide');
    const box = el('div', 'hero-attrs'), sheet = el('dl', 'hero-stats'), cards = el('div', 'hero-skills');
    this.renderAttrs(box, free);
    points.append(el('h3', free ? 'is-up' : '', free ? `${free} points to spend` : 'Points'), box);
    sheet.append(...sheetRows(profile, this.game.baseLevel).map(({ label, value, show }) => {
      const line = el('div');
      line.append(el('dt', '', label), el('dd', '', show(value)));
      return line;
    }));
    stats.append(el('h3', '', 'Stats'), sheet);
    cards.append(...this.corps.skillSheet().map(skill => {
      const card = el('article', 'hero-skill'), head = el('div', 'hero-skill__head');
      head.append(el('strong', '', skill.name), el('span', skill.state === 'Ready' ? 'is-up' : '', skill.state));
      card.append(head, el('p', '', skill.text), el('small', '', `Automatic · resets in ${skill.every}s`));
      return card;
    }));
    skills.append(el('h3', '', 'Skills that fire by themselves'), cards);
    return [points, stats, skills];
  }

  renderAttrs(box, free) {
    const profile = this.corps.profile, gear = gearTotals(profile.worn);
    const rows = ATTRS.map(id => {
      const spec = HERO.attrs[id], row = el('div', 'hero-attr'), words = el('div');
      const add = button('hero-attr__add', '+', { act: 'spend', attr: id, key: `attr:${id}` });
      add.disabled = !free;
      add.setAttribute('aria-label', `Add a point to ${spec.name}: ${spec.text}`);
      words.append(el('strong', '', spec.name), el('small', '', spec.text));
      const total = el('b', gear[id] ? 'is-up' : '', String(Number((profile.attrs[id] + gear[id]).toFixed(1))));
      if (gear[id]) total.title = `${profile.attrs[id]} from points, ${Number(gear[id].toFixed(1))} from gear`;
      row.append(words, total, add);
      return row;
    });
    if (ATTRS.some(id => profile.attrs[id])) rows.push(button('hero-link', 'Take all points back', { act: 'respec', key: 'respec' }));
    box.replaceChildren(...rows);
  }

  gemView() {
    const box = el('div', 'hero-gems');
    const { gems } = this.corps.profile, chips = [];
    for (const kind of GEMS) {
      gems[kind].forEach((n, rank) => {
        if (!n) return;
        const gem = { kind, rank }, chip = this.gemChip(gem), key = gemKey(gem);
        chip.dataset.gem = chip.dataset.key = key;
        chip.title = gemName(gem);
        chip.setAttribute('aria-label', `${gemName(gem)}, ${n} owned`);
        chip.setAttribute('aria-pressed', String(this.gem === key));
        chip.classList.toggle('can-merge', canMergeGem(this.corps.profile, gem));
        chip.append(el('span', 'hero-gem__rank', '◆'.repeat(rank + 1)), el('span', 'hero-gem__count', String(n)));
        chips.push(chip);
      });
    }
    box.append(...chips);
    return [el('p', 'hero-hint', chips.length ? 'Gems go in the sockets of your gear. Equip best places them for you, or pick one to place it yourself.' : 'No loose gems. Bosses drop them.'), box];
  }

  combineView() {
    const { profile } = this.corps, items = this.anvil.map(id => this.inBag(id)), row = el('div', 'hero-forge'), grid = el('div', 'hero-bag');
    for (let i = 0; i < FORGE_SIZE; i++) {
      const item = items[i], cell = button(`hero-item${item ? ` is-${item.rarity}` : ' is-empty'}`, '', item ? { act: 'unanvil', id: item.id, key: `anvil:${i}` } : {});
      cell.disabled = !item;
      cell.setAttribute('aria-label', item ? `Take ${item.name} out` : `Empty place ${i + 1} of ${FORGE_SIZE}`);
      if (item) cell.append(icon(ICONS[item.slot]));
      row.append(cell);
    }
    const plan = forgePlan(items), go = button('btn btn--primary', 'Combine', { act: 'forge', key: 'forge' });
    const spares = button('btn', 'Pick 3 spares for me', { act: 'spares', key: 'spares' });
    go.disabled = !plan;
    spares.disabled = !forgeSpares(profile, this.game.baseLevel).length;
    row.append(go, spares);
    const first = items[0], makes = plan && `${LOOT.rarity[plan.rarity].name} ${plan.slot ? LOOT.slots[plan.slot].name.toLowerCase() : 'item'}`;
    grid.append(...profile.bag.map(item => {
      const cell = this.cell(item);
      cell.draggable = false;
      cell.disabled = !this.anvil.includes(item.id) && !this.fitsAnvil(item.id);
      return cell;
    }));
    return [el('p', 'hero-hint', '3 items of the same color become 1 better item. The 3 are used up; their gems come back to you.'), row,
      el('p', plan ? 'is-up' : 'hero-hint', plan ? `Makes 1 new ${makes}.` : first ? `Pick ${FORGE_SIZE - items.length} more ${LOOT.rarity[first.rarity].name}.` : profile.bag.length ? 'Click 3 items below.' : 'Your bag is empty.'), grid];
  }

  gemCard() {
    const gem = gemFrom(this.gem), n = this.corps.profile.gems[gem.kind][gem.rank], next = { kind: gem.kind, rank: gem.rank + 1 };
    const title = el('h3', '', gemName(gem)), list = el('ul', 'hero-detail__mods'), acts = el('div', 'hero-detail__acts');
    title.style.color = LOOT.gemKinds[gem.kind].color;
    for (const [group, where] of Object.entries(GROUPS)) {
      const slot = SLOTS.find(s => LOOT.slots[s].group === group);
      list.append(el('li', '', `${where}: ${gemEffect(gem, slot)}`));
    }
    const parts = [title, el('p', 'hero-detail__kind', `${n} owned`), list];
    const open = Object.values(this.corps.profile.worn).filter(item => item?.sockets.includes(null));
    if (n) for (const item of open) {
      const set = button('btn', `Put in ${LOOT.slots[item.slot].name.toLowerCase()}: ${gemEffect(gem, item.slot)}`, { act: 'set', id: item.id, set: this.gem, key: `put:${item.id}` });
      acts.append(set);
    }
    if (!open.length) parts.push(el('p', 'hero-detail__hint', 'No worn item has an open socket.'));
    parts.push(acts);
    if (LOOT.gemRanks[next.rank]) {
      const merge = button('btn btn--primary', `Merge 3 into 1 ${gemName(next)}`, { act: 'merge', key: 'merge' });
      merge.disabled = n < FORGE_SIZE;
      acts.append(merge);
    }
    return parts;
  }

  itemCard() {
    const item = this.picked && this.find(this.picked), { profile } = this.corps;
    if (!item) {
      if (this.tab === 'gems') return [el('p', 'hero-detail__hint', 'Pick a gem to see what it does.')];
      if (this.tab === 'combine') return [el('p', 'hero-detail__hint', 'The new item will show here.')];
      const powers = [...gearTotals(profile.worn).powers].map(id => LOOT.legendaries[id]);
      return [el('p', 'hero-detail__hint', 'Pick an item to see what it does.'), ...powers.map(p => el('p', 'hero-detail__hint', `${p.name}: ${p.text}`))];
    }
    const worn = profile.worn[item.slot], wearing = worn?.id === item.id;
    const list = el('ul', 'hero-detail__mods');
    for (const [id, value] of Object.entries(item.mods)) list.append(el('li', '', modLine(id, value)));
    const parts = [el('h3', `is-${item.rarity}`, item.name),
      el('p', 'hero-detail__kind', `${LOOT.rarity[item.rarity].name} ${LOOT.slots[item.slot].name} · from round ${item.round}${wearing ? ' · worn' : ''}`), list];
    if (item.power) parts.push(el('p', 'hero-detail__power', LOOT.legendaries[item.power].text));
    if (item.sockets.length) parts.push(this.socketRow(item));
    if (!wearing) {
      const change = el('ul', 'hero-detail__change');
      for (const row of compareWorn(profile, item, this.game.baseLevel)) {
        const line = el('li', '', `${row.label} `);
        line.append(el('span', row.up ? 'is-up' : 'is-down', `${row.from} → ${row.to}`));
        change.append(line);
      }
      if (change.childElementCount) parts.push(el('h4', '', 'If you wear it'), change);
      if (worn?.power && worn.power !== item.power) parts.push(el('p', 'is-down', `Loses ${worn.name}: ${LOOT.legendaries[worn.power].text}`));
    }
    const acts = el('div', 'hero-detail__acts');
    if (wearing) {
      const off = button('btn', 'Take off', { act: 'takeoff', key: 'takeoff' });
      off.disabled = profile.bag.length >= HERO.bag;
      acts.append(off);
    } else {
      acts.append(button('btn btn--primary', 'Wear', { act: 'equip', id: item.id, key: 'equip' }),
        button('btn', `Scrap · +${LOOT.rarity[item.rarity].scrapXp} XP`, { act: 'scrap', key: 'scrap' }));
    }
    parts.push(acts);
    return parts;
  }

  /** The item's sockets, and the gems that would fit an open one with what each would add here. */
  socketRow(item) {
    const box = el('div', 'hero-sockets');
    item.sockets.forEach((gem, at) => {
      if (!gem) { box.append(el('span', 'hero-socket', 'Open socket')); return; }
      const set = this.gemChip(gem, 'hero-socket is-set'), text = `${gemName(gem)} ${gemEffect(gem, item.slot)}`;
      Object.assign(set.dataset, { act: 'pull', at: String(at), key: `pull:${at}` });
      set.append(el('span', '', text));
      set.title = 'Take this gem out';
      set.setAttribute('aria-label', `Take out ${text}`);
      box.append(set);
    });
    if (!item.sockets.includes(null)) return box;
    const { gems } = this.corps.profile, best = GEMS.map(kind => ({ kind, rank: gems[kind].findLastIndex(n => n > 0) })).filter(g => g.rank >= 0);
    if (best.length) {
      const row = el('div', 'hero-sockets__choices');
      row.append(el('small', '', 'Set your best:'));
      for (const gem of best) {
        const chip = this.gemChip(gem, 'hero-socket is-choice');
        Object.assign(chip.dataset, { act: 'set', id: item.id, set: gemKey(gem), key: `set:${gem.kind}` });
        chip.append(el('span', '', gemEffect(gem, item.slot)));
        chip.title = gemName(gem);
        chip.setAttribute('aria-label', `Set ${gemName(gem)}: ${gemEffect(gem, item.slot)}`);
        row.append(chip);
      }
      box.append(row);
    }
    return box;
  }
}
