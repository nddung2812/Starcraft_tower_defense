// The hero's sheet: levels, attributes, item and gem rolls, sockets, the forge and the save. No rendering, so
// node can test it (tests/hero-items.mjs). Tuning is `HERO` and `LOOT` in config.
import { HERO, HERO_INFO, HERO_TIERS, LOOT, UNITS, BASE_UPGRADE, applyBaseUpgrade } from './config.js';

export const HERO_KEY = 'td.hero.v1';
export const SLOTS = Object.keys(LOOT.slots);
export const ATTRS = Object.keys(HERO.attrs);
export const GEMS = Object.keys(LOOT.gemKinds);
export const FORGE_SIZE = 3;                       // three into one, for items and for gems
const RANKS = Object.keys(LOOT.rarity);
const TOP_GEM = LOOT.gemRanks.length - 1;
const GEM_STACK = 999;

/** XP from one level to the next. */
export const xpToNext = level => Math.round(HERO.xp.first * level ** HERO.xp.curve);

const zeroes = keys => Object.fromEntries(keys.map(k => [k, 0]));
const emptyPouch = () => Object.fromEntries(GEMS.map(g => [g, LOOT.gemRanks.map(() => 0)]));

export function newProfile() {
  return {
    v: 1, level: 1, xp: 0, found: 0, met: false, attrs: zeroes(ATTRS), gems: emptyPouch(), looted: [],
    worn: Object.fromEntries(SLOTS.map(s => [s, null])), bag: []
  };
}

/** Add experience and return how many levels that bought. The last level holds no XP. */
export function addXp(profile, amount) {
  let gained = 0;
  if (profile.level >= HERO.maxLevel) return 0;
  profile.xp += amount;
  while (profile.level < HERO.maxLevel && profile.xp >= xpToNext(profile.level)) {
    profile.xp -= xpToNext(profile.level);
    profile.level++;
    gained++;
  }
  if (profile.level >= HERO.maxLevel) profile.xp = 0;
  return gained;
}

/* ---------------- attributes ---------------- */

/** Points not spent yet. Derived from the level, so a hero saved before attributes existed gets them all. */
export const freePoints = profile => (profile.level - 1) * HERO.points - ATTRS.reduce((sum, id) => sum + profile.attrs[id], 0);

export function spendPoint(profile, id) {
  if (!ATTRS.includes(id) || freePoints(profile) <= 0) return false;
  profile.attrs[id]++;
  return true;
}

export function resetPoints(profile) { profile.attrs = zeroes(ATTRS); }

/* ---------------- rolls ---------------- */

const pick = (list, rng) => list[Math.floor(rng() * list.length) % list.length];

function rollRarity(odds, luck, rng) {
  const lift = 1 + Math.min(LOOT.luckCap, luck) / 100;
  const weights = Object.entries(odds).map(([rarity, weight]) => [rarity, rarity === 'magic' ? weight : weight * lift]);
  let roll = rng() * weights.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [rarity, weight] of weights) if ((roll -= weight) < 0) return rarity;
  return 'magic';
}

function rollSockets(slot, rarity, rng) {
  const most = LOOT.slots[slot].sockets;
  if (rarity === 'legendary') return most;
  if (rarity === 'rare') return Math.floor(rng() * (most + 1)) % (most + 1);
  return rng() < 0.35 ? 1 : 0;
}

/**
 * One item from a boss on round `round`. `floor` is the lowest rarity it may be and `luck` shifts the odds.
 * The forge fixes `rarity` and `slot`, and `avoid` lists legendary powers not to repeat if there is another.
 */
export function rollItem(round, { hard = false, floor = null, luck = 0, rarity = null, slot = null, avoid = [], rng = Math.random } = {}) {
  rarity ||= rollRarity(hard ? LOOT.odds.hard : LOOT.odds.medium, luck, rng);
  if (floor && RANKS.indexOf(rarity) < RANKS.indexOf(floor)) rarity = floor;
  slot ||= pick(SLOTS, rng);
  let power = null;
  if (rarity === 'legendary') {
    const all = Object.keys(LOOT.legendaries).filter(id => LOOT.legendaries[id].slot === slot), fresh = all.filter(id => !avoid.includes(id));
    power = pick(fresh.length ? fresh : all, rng);
  }
  const pool = Object.keys(LOOT.affixes).filter(id => LOOT.affixes[id].slots.includes(slot));
  const mods = {};
  for (let i = 0; i < LOOT.rarity[rarity].mods && pool.length; i++) {
    const id = pool.splice(Math.floor(rng() * pool.length) % pool.length, 1)[0], a = LOOT.affixes[id], step = a.step || 1;
    const value = a.base * (1 + round * LOOT.growth) * (0.85 + rng() * 0.3);
    mods[id] = Math.min(a.cap, Math.max(step, Math.round(value / step) * step));
    mods[id] = Number(mods[id].toFixed(1));
  }
  const base = pick(LOOT.slots[slot].bases, rng);
  return {
    id: `i${Date.now().toString(36)}${Math.floor(rng() * 1e8).toString(36)}`,
    slot, rarity, power, round, mods,
    sockets: Array(rollSockets(slot, rarity, rng)).fill(null),
    name: power ? LOOT.legendaries[power].name : `${pick(LOOT.prefixes[rarity], rng)} ${base}`
  };
}

/** One gem from a boss: a rank for every 15 rounds, with a chance of one better (two chances from a hard boss). */
export function rollGem(round, { hard = false, luck = 0, rng = Math.random } = {}) {
  const kind = pick(GEMS, rng), chance = 0.25 * (1 + Math.min(LOOT.luckCap, luck) / 100);
  let rank = Math.floor(round / 15);
  if (rng() < chance) rank++;
  if (hard && rng() < chance) rank++;
  return { kind, rank: Math.min(LOOT.gemFindCap, rank) };
}

/* ---------------- gems ---------------- */

export const gemName = gem => `${LOOT.gemRanks[gem.rank].name} ${LOOT.gemKinds[gem.kind].name}`;

/** What a gem adds in a slot: [affix, amount]. */
export function gemMod(gem, slot) {
  const [id, base] = LOOT.gemKinds[gem.kind][LOOT.slots[slot].group];
  return [id, Number((base * LOOT.gemRanks[gem.rank].power).toFixed(1))];
}

export function addGem(profile, gem) {
  profile.gems[gem.kind][gem.rank] = Math.min(GEM_STACK, profile.gems[gem.kind][gem.rank] + 1);
}

const findItem = (profile, id) => profile.bag.find(i => i.id === id) || Object.values(profile.worn).find(i => i?.id === id) || null;

/** Set a gem from the pouch in a socket, or in the first empty one. A gem already there goes back to the pouch. */
export function setGem(profile, id, gem, at = -1) {
  const item = findItem(profile, id);
  if (!item || !(profile.gems[gem?.kind]?.[gem.rank] > 0)) return false;
  if (at < 0) at = item.sockets.indexOf(null);
  if (at < 0 || at >= item.sockets.length) return false;
  if (item.sockets[at]) addGem(profile, item.sockets[at]);
  profile.gems[gem.kind][gem.rank]--;
  item.sockets[at] = { kind: gem.kind, rank: gem.rank };
  return true;
}

/** Take a gem out. It is never lost. */
export function pullGem(profile, id, at) {
  const item = findItem(profile, id), gem = item?.sockets[at];
  if (!gem) return false;
  item.sockets[at] = null;
  addGem(profile, gem);
  return true;
}

function returnGems(profile, item) {
  for (const gem of item.sockets) if (gem) addGem(profile, gem);
  item.sockets = item.sockets.map(() => null);
}

/** Three of one gem make one of the next rank. */
export const canMergeGem = (profile, gem) => gem.rank < TOP_GEM && profile.gems[gem.kind][gem.rank] >= FORGE_SIZE;

export function mergeGem(profile, gem) {
  if (!canMergeGem(profile, gem)) return null;
  profile.gems[gem.kind][gem.rank] -= FORGE_SIZE;
  const made = { kind: gem.kind, rank: gem.rank + 1 };
  addGem(profile, made);
  return made;
}

/* ---------------- totals ---------------- */

/** What the worn items and their gems add up to, and which legendary powers they grant. */
export function gearTotals(worn) {
  const sum = zeroes(Object.keys(LOOT.affixes));
  const powers = new Set();
  for (const item of Object.values(worn)) {
    if (!item) continue;
    for (const [id, value] of Object.entries(item.mods)) sum[id] += value;
    for (const gem of item.sockets || []) {
      if (!gem) continue;
      const [id, value] = gemMod(gem, item.slot);
      sum[id] += value;
    }
    if (item.power) powers.add(item.power);
  }
  return { ...sum, powers };
}

/** Gear plus attributes: every bonus the hero has. */
export function heroTotals(profile) {
  const sum = gearTotals(profile.worn);
  for (const id of ATTRS) {
    sum[id] += profile.attrs[id];
    for (const [bonus, each] of Object.entries(HERO.attrs[id].adds)) sum[bonus] += sum[id] * each;
  }
  if (sum.powers.has('watch')) sum.recharge += LOOT.legendaries.watch.recharge;
  sum.crit = Math.min(LOOT.critCap, sum.crit);
  sum.leech = Math.min(LOOT.leechCap, sum.leech);
  sum.recharge = Math.min(LOOT.rechargeCap, sum.recharge);
  sum.luck = Math.min(LOOT.luckCap, sum.luck);
  return sum;
}

/** The hero's numbers for a level, attributes, gear and base research. Level 1 with no gear is the Trooper in HERO_TIERS. */
export function heroStats(profile, baseLevel = 0) {
  const base = HERO_TIERS[0], gained = profile.level - 1, gear = heroTotals(profile), grow = HERO.perLevel;
  const stats = {
    hp: base.hp * (1 + gained * grow.hp) * (1 + gear.hp / 100),
    damage: base.damage * (1 + gained * grow.damage) * (1 + gear.damage / 100),
    attackSpeed: base.attackSpeed / (1 + gained * grow.haste) / (1 + gear.haste / 100),
    range: base.range + gear.range,
    armor: HERO_INFO.armor + Math.floor(profile.level / HERO.armorEvery) + gear.armor,
    moveSpeed: UNITS.hero.speed * (1 + gear.speed / 100)
  };
  // Kept exact so gear can be compared closely; hits and the character sheet round it.
  const damage = stats.damage * (1 + baseLevel * BASE_UPGRADE.bonus);
  applyBaseUpgrade(stats, baseLevel);
  stats.damage = damage;
  return { stats, gear, melee: HERO.melee.multiplier * (1 + gear.melee / 100) };
}

export const blastDamage = (profile, gear) => Math.round((HERO.skills.blast.base + HERO.skills.blast.perLevel * profile.level) * (1 + gear.skill / 100));

/** The character sheet: [label, number, text], in the order it is read. */
export function sheetRows(profile, baseLevel = 0) {
  const { stats, melee, gear } = heroStats(profile, baseLevel), whole = v => String(Math.round(v)), one = v => String(Number(v.toFixed(1)));
  return [
    ['Health', stats.hp, whole], ['Armor', stats.armor, one], ['Gun damage', stats.damage, whole], ['Melee damage', stats.damage * melee, whole],
    ['Attacks per second', 1 / stats.attackSpeed, v => v.toFixed(2)], ['Critical chance', gear.crit, v => `${one(v)}%`],
    ['Range', stats.range, one], ['Move speed', stats.moveSpeed, v => v.toFixed(2)],
    ['Life on melee hit', gear.leech, v => `${one(v)}%`], ['Health per second', gear.regen, one],
    ['Blade Blast', blastDamage(profile, gear), whole], ['Skill recharge', gear.recharge, v => `+${one(v)}%`], ['Luck', gear.luck, v => `+${one(v)}%`]
  ].map(([label, value, show]) => ({ label, value, show }));
}

/** The gems of `from` move into the open sockets of `to`; what does not fit stays where it is. */
function carryGems(from, to) {
  from?.sockets.forEach((gem, i) => {
    const at = to.sockets.indexOf(null);
    if (!gem || at < 0) return;
    to.sockets[at] = gem;
    from.sockets[i] = null;
  });
}

/** The profile as it would be with `item` worn, gems carried across. Nothing real is changed. */
function wearing(profile, item) {
  const copy = i => i && { ...i, sockets: [...i.sockets] }, on = copy(item);
  carryGems(copy(profile.worn[item.slot]), on);
  return { ...profile, worn: { ...profile.worn, [item.slot]: on } };
}

/**
 * One number for how strong the hero is, so gear can be compared at a glance: damage dealt times damage
 * survived, with a little for everything else. It only guides the gear screen; combat never reads it.
 */
export function heroPower(profile, baseLevel = 0) {
  const { stats, melee, gear } = heroStats(profile, baseLevel), skill = HERO.skills.blast;
  const crit = 1 + gear.crit / 100 * ((gear.powers.has('deadlight') ? LOOT.legendaries.deadlight.crit : HERO.critMultiplier) - 1);
  const deals = stats.damage / stats.attackSpeed * crit * (0.65 + 0.35 * melee) * (1 + stats.range / 40) + blastDamage(profile, gear) / skill.cooldown * (1 + gear.recharge / 100);
  const lasts = stats.hp * (1 + stats.armor * 0.06) * (1 + gear.regen * 0.02) * (1 + gear.leech * 0.015);
  return Math.sqrt(deals * lasts) * (1 + stats.moveSpeed * 0.05) * (1 + gear.recharge / 400) * (1 + gear.luck / 800) * (1 + gear.powers.size * 0.1) * 3;
}

/** How much power wearing `item` would add; negative when what is worn is better. */
export const itemGain = (profile, item, baseLevel = 0) => Math.round(heroPower(wearing(profile, item), baseLevel)) - Math.round(heroPower(profile, baseLevel));

/** What the sheet would change by if `item` were worn. */
export function compareWorn(profile, item, baseLevel = 0) {
  const now = sheetRows(profile, baseLevel), then = sheetRows(wearing(profile, item), baseLevel);
  return now.map((row, i) => ({ label: row.label, from: row.show(row.value), to: then[i].show(then[i].value), up: then[i].value > row.value }))
    .filter(row => row.from !== row.to);
}

/** One line per affix, for the item card. */
export const modLine = (id, value) => `${value > 0 ? '+' : ''}${value}${LOOT.affixes[id].label}`;

/* ---------------- the save ---------------- */

const cleanGem = raw => raw && typeof raw === 'object' && GEMS.includes(raw.kind) && Number.isInteger(raw.rank) && raw.rank >= 0 && raw.rank <= TOP_GEM
  ? { kind: raw.kind, rank: raw.rank } : null;

/** Whatever storage holds is untrusted: anything that is not a well-formed item is dropped. */
function cleanItem(raw, slot = raw?.slot) {
  if (!raw || typeof raw !== 'object' || raw.slot !== slot || !SLOTS.includes(slot) || !RANKS.includes(raw.rarity)) return null;
  if (typeof raw.id !== 'string' || raw.id.length > 40 || typeof raw.name !== 'string' || !raw.name || raw.name.length > 40) return null;
  if (!Number.isInteger(raw.round) || raw.round < 0 || !raw.mods || typeof raw.mods !== 'object' || Array.isArray(raw.mods)) return null;
  const power = raw.power ?? null;
  if ((raw.rarity === 'legendary') !== !!power || (power && (!Object.hasOwn(LOOT.legendaries, power) || LOOT.legendaries[power].slot !== slot))) return null;
  const mods = {};
  for (const [id, value] of Object.entries(raw.mods)) {
    const a = Object.hasOwn(LOOT.affixes, id) ? LOOT.affixes[id] : null;
    if (!a || !a.slots.includes(slot) || !Number.isFinite(value) || value <= 0 || value > a.cap) return null;
    mods[id] = value;
  }
  const most = LOOT.slots[slot].sockets;
  // Gear found before gems existed gets the sockets its rarity would have had.
  const sockets = Array.isArray(raw.sockets) ? raw.sockets.slice(0, most).map(cleanGem) : Array({ magic: 0, rare: 1, legendary: most }[raw.rarity]).fill(null);
  return { id: raw.id, slot, rarity: raw.rarity, power, round: raw.round, name: raw.name, mods, sockets };
}

export function readProfile(storage = localStorage) {
  const fresh = newProfile();
  try {
    const raw = JSON.parse(storage.getItem(HERO_KEY) || 'null');
    if (!raw || raw.v !== 1 || !Number.isInteger(raw.level) || raw.level < 1 || raw.level > HERO.maxLevel) return fresh;
    fresh.level = raw.level;
    fresh.xp = Number.isFinite(raw.xp) && raw.xp >= 0 && raw.xp < xpToNext(raw.level) ? raw.xp : 0;
    fresh.found = Number.isInteger(raw.found) && raw.found >= 0 ? raw.found : 0;
    fresh.met = raw.met === true;
    for (const id of ATTRS) if (Number.isInteger(raw.attrs?.[id]) && raw.attrs[id] >= 0) fresh.attrs[id] = raw.attrs[id];
    if (freePoints(fresh) < 0) resetPoints(fresh);
    for (const kind of GEMS) {
      fresh.gems[kind] = fresh.gems[kind].map((_, rank) => {
        const n = raw.gems?.[kind]?.[rank];
        return Number.isInteger(n) && n > 0 ? Math.min(GEM_STACK, n) : 0;
      });
    }
    // Which bosses have already paid out, so a round replayed from its checkpoint does not pay twice.
    fresh.looted = (Array.isArray(raw.looted) ? raw.looted : []).filter(x => typeof x === 'string' && x.length < 40).slice(-40);
    for (const slot of SLOTS) fresh.worn[slot] = cleanItem(raw.worn?.[slot], slot);
    fresh.bag = (Array.isArray(raw.bag) ? raw.bag : []).map(item => cleanItem(item)).filter(Boolean).slice(0, HERO.bag);
  } catch { /* unreadable: start over rather than stop the game */ }
  return fresh;
}

export function writeProfile(profile, storage = localStorage) {
  try { storage.setItem(HERO_KEY, JSON.stringify(profile)); return true; } catch { return false; }
}

/* ---------------- the bag ---------------- */

/** Into an empty slot if there is one, otherwise the bag. A full bag scraps its weakest item for XP. */
export function stash(profile, item) {
  profile.found++;
  if (!profile.worn[item.slot]) { profile.worn[item.slot] = item; return { equipped: true, scrapped: null }; }
  let scrapped = null;
  if (profile.bag.length >= HERO.bag) {
    const rank = i => RANKS.indexOf(i.rarity) * 1000 + i.round;
    scrapped = [...profile.bag, item].reduce((low, i) => rank(i) < rank(low) ? i : low);
    returnGems(profile, scrapped);
    if (scrapped !== item) profile.bag = profile.bag.filter(i => i !== scrapped);
  }
  if (scrapped !== item) profile.bag.push(item);
  return { equipped: false, scrapped };
}

/** Wear a bag item; whatever it replaces takes its place in the bag, and its gems move to the new item's open sockets. */
export function equip(profile, id) {
  const at = profile.bag.findIndex(i => i.id === id);
  if (at < 0) return false;
  const item = profile.bag[at], old = profile.worn[item.slot];
  carryGems(old, item);
  profile.bag.splice(at, 1, ...(old ? [old] : []));
  profile.worn[item.slot] = item;
  return true;
}

/** Take a worn item off, if the bag has room for it. */
export function unequip(profile, id) {
  const slot = SLOTS.find(s => profile.worn[s]?.id === id);
  if (!slot || profile.bag.length >= HERO.bag) return false;
  profile.bag.push(profile.worn[slot]);
  profile.worn[slot] = null;
  return true;
}

/** Break a bag item down for experience. Its gems go back to the pouch. Returns the XP it was worth. */
export function scrap(profile, id) {
  const item = profile.bag.find(i => i.id === id);
  if (!item) return 0;
  returnGems(profile, item);
  profile.bag = profile.bag.filter(i => i !== item);
  return LOOT.rarity[item.rarity].scrapXp;
}

/* ---------------- the forge ---------------- */

/** What three items of one rarity would make: { rarity, slot }, `slot` null when they are not all the same kind. */
export function forgePlan(items) {
  if (items.length !== FORGE_SIZE || new Set(items.map(i => i.id)).size !== FORGE_SIZE || items.some(i => i.rarity !== items[0].rarity)) return null;
  return {
    rarity: RANKS[Math.min(RANKS.length - 1, RANKS.indexOf(items[0].rarity) + 1)],
    slot: items.every(i => i.slot === items[0].slot) ? items[0].slot : null
  };
}

/** Three bag items of one rarity become one of the next; three legendaries become a different legendary. */
export function forge(profile, ids, rng = Math.random) {
  const items = ids.map(id => profile.bag.find(i => i.id === id));
  if (items.some(i => !i)) return null;
  const plan = forgePlan(items);
  if (!plan) return null;
  const made = rollItem(Math.max(...items.map(i => i.round)), {
    rarity: plan.rarity, slot: plan.slot || pick(items, rng).slot, avoid: items.map(i => i.power).filter(Boolean), rng
  });
  for (const item of items) returnGems(profile, item);
  profile.bag = profile.bag.filter(i => !items.includes(i));
  profile.bag.push(made);
  return made;
}

/** Three spare items to combine: the weakest of the lowest rarity that has three. Never an upgrade, never a legendary. */
export function forgeSpares(profile, baseLevel = 0) {
  for (const rarity of RANKS.filter(r => r !== 'legendary')) {
    const spare = profile.bag.filter(i => i.rarity === rarity).map(item => ({ item, gain: itemGain(profile, item, baseLevel) }))
      .filter(s => s.gain <= 0).sort((a, b) => a.gain - b.gain);
    if (spare.length >= FORGE_SIZE) return spare.slice(0, FORGE_SIZE).map(s => s.item.id);
  }
  return [];
}

/* ---------------- all of it at once ---------------- */

/**
 * Wear the strongest gear, set and merge the gems, and spend the free points. Points already spent stay where the
 * player put them, and no item is used up. Returns what was done.
 */
export function optimize(profile, baseLevel = 0) {
  const done = { items: 0, gems: 0, merged: 0, points: 0, from: Math.round(heroPower(profile, baseLevel)), to: 0 };
  const power = () => heroPower(profile, baseLevel), swapped = new Set();
  const setGems = () => Object.values(profile.worn).flatMap(i => i?.sockets || []).filter(Boolean).map(g => `${g.kind}:${g.rank}`), before = setGems();
  for (let again = true, turn = 0; again && turn < 12; turn++) {
    again = false;
    for (const slot of SLOTS) {
      let best = null, most = power() + 0.01;
      for (const item of profile.bag) {
        if (item.slot !== slot) continue;
        const value = heroPower(wearing(profile, item), baseLevel);
        if (value > most) { most = value; best = item; }
      }
      if (best && equip(profile, best.id)) { swapped.add(slot); again = true; }
    }
    // Loose gems, and the ones left behind in the bag, go wherever they add the most.
    for (const item of profile.bag) returnGems(profile, item);
    for (let step = 0; step < 60; step++) {
      let best = null, most = power() + 0.01;
      for (const item of Object.values(profile.worn)) for (let at = 0; at < (item?.sockets.length || 0); at++) {
        const held = item.sockets[at];
        for (const kind of GEMS) {
          const rank = profile.gems[kind].findLastIndex(n => n > 0);
          if (rank < 0) continue;
          item.sockets[at] = { kind, rank };
          const value = power();
          if (value > most) { most = value; best = { id: item.id, at, gem: { kind, rank } }; }
        }
        item.sockets[at] = held;
      }
      if (!best) break;
      setGem(profile, best.id, best.gem, best.at);
      again = true;
    }
    for (const kind of GEMS) for (let rank = 0; rank < TOP_GEM; rank++) while (mergeGem(profile, { kind, rank })) { done.merged++; again = true; }
    while (freePoints(profile) > 0) {
      const worth = id => heroPower({ ...profile, attrs: { ...profile.attrs, [id]: profile.attrs[id] + 1 } }, baseLevel);
      spendPoint(profile, ATTRS.reduce((a, b) => worth(b) > worth(a) ? b : a));
      done.points++;
      again = true;       // new points can change which gear and gems are best
    }
  }
  done.items = swapped.size;
  done.gems = setGems().filter(gem => { const at = before.indexOf(gem); if (at >= 0) before.splice(at, 1); return at < 0; }).length;
  done.to = Math.round(power());
  return done;
}
