// The hero's gear screen: a dialog that pauses the battle while it is open, so nothing sits over the
// fight. Every string goes in through textContent, because item names come back out of browser storage.
// Everything works by clicking (and so by keyboard and touch); dragging is a shortcut for the same actions.
import { HERO, LOOT } from './config.js';
import {
  ATTRS, FORGE_SIZE, GEMS, SLOTS, canMergeGem, compareWorn, forgePlan, freePoints, gearTotals, gemMod, gemName,
  modLine, sheetRows, xpToNext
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

const gemKey = gem => `${gem.kind}:${gem.rank}`;
const gemFrom = key => { const [kind, rank] = key.split(':'); return { kind, rank: Number(rank) }; };
const gemEffect = (gem, slot) => modLine(...gemMod(gem, slot));

export class HeroPanel {
  constructor(corps) {
    this.corps = corps;
    this.game = corps.game;
    this.picked = null;        // an item id
    this.gem = null;           // or a gem key; never both
    this.anvil = [];           // bag items waiting in the forge; they stay in the bag until it is used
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
      <div class="hero-board">
        <section class="hero-col hero-col--sheet" aria-label="Attributes and stats">
          <h3 id="heroPoints"></h3><div id="heroAttrs" class="hero-attrs"></div>
          <h3>Stats</h3><dl id="heroStats" class="hero-stats"></dl>
        </section>
        <section class="hero-col hero-col--doll" aria-label="Worn gear">
          <h3>Worn</h3><div id="heroWorn" class="hero-worn"></div>
          <div id="heroDetail" class="hero-detail" aria-live="polite"></div>
        </section>
        <section class="hero-col hero-col--bag" aria-label="Bag, gems and forge">
          <h3 id="heroBagTitle"></h3><div id="heroBag" class="hero-bag"></div>
          <h3>Gems</h3><div id="heroGems" class="hero-gems"></div>
          <h3>Forge</h3><div id="heroForge" class="hero-forge"></div>
        </section>
      </div>
      <section aria-label="Passive skills"><h3>Passive skills</h3><div id="heroSkills" class="hero-skills"></div></section>`;
    document.body.append(d);
    d.querySelector('#heroClose').addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      if (this.resume && this.game.paused && !this.game.ended) this.game.togglePause();
      this.resume = false;
    });
    d.addEventListener('click', event => this.onClick(event));
    d.addEventListener('dragstart', event => {
      const from = event.target.closest?.('[data-item], [data-gem]');
      if (!from) return;
      this.drag = from.dataset.item ? { item: from.dataset.item } : { gem: gemFrom(from.dataset.gem) };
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
    if (act) this.run(act, cell.dataset);
    else if (gem) { this.gem = gem; this.picked = null; }
    else if (event.shiftKey) this.toAnvil(item);
    else {
      this.picked = item;
      this.gem = null;
      if (event.detail === 2 && this.inBag(item)) this.corps.wear(item);     // a double click wears it
    }
    this.render();
    if (item || gem) this.dialog.querySelector('#heroDetail').scrollIntoView({ block: 'nearest' });   // on a phone the card is off screen
  }

  run(act, data) {
    const { corps } = this;
    if (act === 'equip') corps.wear(this.picked);
    if (act === 'takeoff') corps.takeOff(this.picked);
    if (act === 'scrap') { corps.breakDown(this.picked); this.picked = null; }
    if (act === 'spend') corps.spend(data.attr);
    if (act === 'respec') corps.respec();
    if (act === 'set') corps.socket(this.picked, gemFrom(data.set));
    if (act === 'pull') corps.unsocket(this.picked, Number(data.at));
    if (act === 'merge') { const made = corps.merge(gemFrom(this.gem)); if (made) this.gem = gemKey(made); }
    if (act === 'anvil') this.toAnvil(this.picked);
    if (act === 'unanvil') this.anvil = this.anvil.filter(id => id !== data.id);
    if (act === 'forge') {
      const made = corps.forge(this.anvil);
      if (made) { this.anvil = []; this.picked = made.id; this.gem = null; }
    }
  }

  inBag(id) { return this.corps.profile.bag.find(i => i.id === id) || null; }

  /** Whether a bag item may join what is already in the forge. */
  fitsAnvil(id) {
    const item = this.inBag(id), first = this.inBag(this.anvil[0]);
    return !!item && !this.anvil.includes(id) && this.anvil.length < FORGE_SIZE && (!first || first.rarity === item.rarity);
  }

  toAnvil(id) { if (this.fitsAnvil(id)) this.anvil.push(id); }

  /** What letting go of the drag over `target` would do, or null. */
  dropAction(target) {
    const { drag, corps } = this;
    if (!drag || !target.closest) return null;
    const over = target.closest('[data-item]')?.dataset.item;
    if (drag.gem) {
      const item = over && this.find(over);
      return item?.sockets.includes(null) ? () => { corps.socket(over, drag.gem); this.picked = over; this.gem = null; } : null;
    }
    const mine = this.inBag(drag.item), slot = target.closest('[data-slot]')?.dataset.slot;
    if (mine && slot === mine.slot) return () => { corps.wear(drag.item); this.picked = drag.item; this.gem = null; };
    if (mine && target.closest('#heroForge')) return this.fitsAnvil(drag.item) ? () => this.toAnvil(drag.item) : null;
    if (!mine && target.closest('#heroBag') && corps.profile.bag.length < HERO.bag) return () => corps.takeOff(drag.item);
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
      empty.setAttribute('aria-label', slot ? `${LOOT.slots[slot].name} slot, empty` : 'Empty bag slot');
      if (slot) empty.append(icon(ICONS[slot]));
      return empty;
    }
    const node = button(`hero-item is-${item.rarity}`, '', { item: item.id, key: item.id });
    const gems = item.sockets.filter(Boolean).length;
    node.draggable = true;
    node.title = item.name;
    node.setAttribute('aria-label', `${LOOT.rarity[item.rarity].name} ${LOOT.slots[item.slot].name}: ${item.name}${item.sockets.length ? `, ${gems} of ${item.sockets.length} sockets filled` : ''}`);
    node.setAttribute('aria-pressed', String(item.id === this.picked));
    node.classList.toggle('is-forging', this.anvil.includes(item.id));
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
    return node;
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
    this.anvil = this.anvil.filter(id => this.inBag(id));
    $('heroName').textContent = name;
    $('heroLevel').textContent = capped ? `Level ${profile.level} · maximum` : `Level ${profile.level}`;
    $('heroXpFill').style.width = capped ? '100%' : `${Math.min(100, profile.xp / need * 100)}%`;
    $('heroXpText').textContent = capped ? 'Fully trained' : `${Math.floor(profile.xp).toLocaleString()} / ${need.toLocaleString()} XP`;
    this.dialog.querySelector('.hero-xp').setAttribute('aria-valuenow', String(capped ? 100 : Math.round(profile.xp / need * 100)));

    this.renderAttrs($('heroPoints'), $('heroAttrs'));
    $('heroStats').replaceChildren(...sheetRows(profile, this.game.baseLevel).map(({ label, value, show }) => {
      const box = el('div');
      box.append(el('dt', '', label), el('dd', '', show(value)));
      return box;
    }));

    $('heroSkills').replaceChildren(...this.corps.skillSheet().map(skill => {
      const card = el('article', 'hero-skill'), head = el('div', 'hero-skill__head');
      head.append(el('strong', '', skill.name), el('span', skill.state === 'Ready' ? 'is-up' : '', skill.state));
      card.append(head, el('p', '', skill.text), el('small', '', `Automatic · resets in ${skill.every}s`));
      return card;
    }));

    $('heroWorn').replaceChildren(...SLOTS.map(slot => {
      const box = el('div', `hero-slot hero-slot--${slot}`);
      box.dataset.slot = slot;
      box.append(this.cell(profile.worn[slot], slot), el('span', '', LOOT.slots[slot].name));
      return box;
    }));
    $('heroBagTitle').textContent = `Bag ${profile.bag.length} / ${HERO.bag}`;
    $('heroBag').replaceChildren(...Array.from({ length: HERO.bag }, (_, i) => this.cell(profile.bag[i] || null)));
    this.renderGems($('heroGems'));
    this.renderForge($('heroForge'));
    $('heroDetail').replaceChildren(...(this.gem ? this.gemCard() : this.itemCard()));
    if (focus) [...this.dialog.querySelectorAll('[data-key]')].find(n => n.dataset.key === focus && !n.disabled)?.focus({ preventScroll: true });
  }

  renderAttrs(title, box) {
    const profile = this.corps.profile, free = freePoints(profile), gear = gearTotals(profile.worn);
    title.textContent = free ? `Attributes · ${free} to spend` : 'Attributes';
    title.classList.toggle('is-up', free > 0);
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

  renderGems(box) {
    const { gems } = this.corps.profile, chips = [];
    for (const kind of GEMS) {
      gems[kind].forEach((n, rank) => {
        if (!n) return;
        const gem = { kind, rank }, chip = this.gemChip(gem), key = gemKey(gem);
        chip.dataset.gem = chip.dataset.key = key;
        chip.draggable = true;
        chip.title = gemName(gem);
        chip.setAttribute('aria-label', `${gemName(gem)}, ${n} owned`);
        chip.setAttribute('aria-pressed', String(this.gem === key));
        chip.classList.toggle('can-merge', canMergeGem(this.corps.profile, gem));
        chip.append(el('span', 'hero-gem__rank', '◆'.repeat(rank + 1)), el('span', 'hero-gem__count', String(n)));
        chips.push(chip);
      });
    }
    box.replaceChildren(...(chips.length ? chips : [el('p', 'hero-detail__hint', 'Bosses drop gems.')]));
  }

  renderForge(box) {
    const items = this.anvil.map(id => this.inBag(id)), row = el('div', 'hero-forge__row');
    for (let i = 0; i < FORGE_SIZE; i++) {
      const item = items[i], cell = button(`hero-item${item ? ` is-${item.rarity}` : ' is-empty'}`, '', item ? { act: 'unanvil', id: item.id, key: `anvil:${i}` } : {});
      cell.disabled = !item;
      cell.setAttribute('aria-label', item ? `Take ${item.name} out of the forge` : 'Empty forge slot');
      if (item) cell.append(icon(ICONS[item.slot]));
      row.append(cell);
    }
    const plan = forgePlan(items), go = button('btn btn--primary', 'Forge', { act: 'forge', key: 'forge' });
    go.disabled = !plan;
    row.append(go);
    const first = items[0], makes = plan && `${LOOT.rarity[plan.rarity].name} ${plan.slot ? LOOT.slots[plan.slot].name : 'item of one of these kinds'}`;
    box.replaceChildren(row, el('p', 'hero-detail__hint', plan
      ? `Makes one new ${makes}. The three are used up; their gems come back.`
      : first ? `Add ${FORGE_SIZE - items.length} more ${LOOT.rarity[first.rarity].name} from the bag.`
        : 'Three bag items of one rarity make one of the next. Use Add to forge, shift-click or drag.'));
  }

  gemCard() {
    const gem = gemFrom(this.gem), n = this.corps.profile.gems[gem.kind][gem.rank], next = { kind: gem.kind, rank: gem.rank + 1 };
    const title = el('h3', '', gemName(gem)), list = el('ul', 'hero-detail__mods'), acts = el('div', 'hero-detail__acts');
    title.style.color = LOOT.gemKinds[gem.kind].color;
    for (const [group, where] of Object.entries(GROUPS)) {
      const slot = SLOTS.find(s => LOOT.slots[s].group === group);
      list.append(el('li', '', `${where}: ${gemEffect(gem, slot)}`));
    }
    const parts = [title, el('p', 'hero-detail__kind', `${n} owned · select an item with an open socket to set it`), list];
    if (LOOT.gemRanks[next.rank]) {
      const merge = button('btn btn--primary', `Merge 3 into 1 ${gemName(next)}`, { act: 'merge', key: 'merge' });
      merge.disabled = n < FORGE_SIZE;
      acts.append(merge);
      parts.push(acts);
    }
    return parts;
  }

  itemCard() {
    const item = this.picked && this.find(this.picked), { profile } = this.corps;
    if (!item) {
      const powers = [...gearTotals(profile.worn).powers].map(id => LOOT.legendaries[id]);
      return powers.length ? powers.map(p => el('p', 'hero-detail__hint', `${p.name}: ${p.text}`))
        : [el('p', 'hero-detail__hint', 'Bosses drop gear and gems. Walk your hero over them or click them. Select anything here to see what it does.')];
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
      const forge = button('btn', this.anvil.includes(item.id) ? 'In the forge' : 'Add to forge', { act: 'anvil', key: 'anvil' });
      forge.disabled = !this.fitsAnvil(item.id);
      acts.append(button('btn btn--primary', worn ? `Wear instead of ${worn.name}` : 'Wear', { act: 'equip', key: 'equip' }), forge,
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
        Object.assign(chip.dataset, { act: 'set', set: gemKey(gem), key: `set:${gem.kind}` });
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
