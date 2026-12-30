// The hero's rules without a browser: old saves, attributes, sockets, gems, the forge and damaged data.
// node tests/hero-items.mjs
import assert from 'node:assert/strict';
import { HERO, LOOT } from '../src/config.js';
import * as H from '../src/heroitems.js';

const box = text => ({ getItem: () => text, setItem(_, v) { text = v; } });
const read = raw => H.readProfile(box(typeof raw === 'string' ? raw : JSON.stringify(raw)));
const seeded = (n = 1) => () => (n = (n * 16807) % 2147483647) / 2147483647;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} is not ${b}`);
const ranks = Object.keys(LOOT.rarity);

// ---- a hero saved before this update keeps everything, and gains points and sockets ----
const legacy = { id: 'a', slot: 'weapon', rarity: 'legendary', power: 'storm', round: 20, name: 'Stormcaller', mods: { damage: 22 } };
const old = read({ v: 1, level: 8, xp: 5, found: 9, met: true, worn: { weapon: legacy }, bag: [{ ...legacy, id: 'b', slot: 'armor', rarity: 'rare', power: null, mods: { hp: 20 } }] });
assert.equal(old.level, 8);
assert.equal(H.freePoints(old), 7 * HERO.points);
assert.deepEqual(old.worn.weapon.sockets, [null, null]);
assert.deepEqual(old.bag[0].sockets, [null]);
assert.equal(old.worn.ring, null);

// ---- every roll is legal: it survives the save's own checks unchanged ----
const rng = seeded(7), seen = new Set(), powers = new Set();
for (let i = 0; i < 4000; i++) {
  const item = H.rollItem(5 + i % 60, { hard: i % 2 === 0, luck: i % 120, rng });
  seen.add(item.slot);
  if (item.power) powers.add(item.power);
  assert.equal(Object.keys(item.mods).length, LOOT.rarity[item.rarity].mods);
  const p = H.newProfile(); p.bag = [item];
  assert.deepEqual(read(p).bag[0], item, 'A rolled item is a valid save');
  const gem = H.rollGem(5 + i % 60, { hard: i % 2 === 0, luck: 50, rng });
  assert.ok(gem.rank <= LOOT.gemFindCap, 'Perfect gems are only ever made');
}
assert.equal(seen.size, 8);
assert.equal(powers.size, Object.keys(LOOT.legendaries).length, 'Every legendary can drop');
const share = luck => { const r = seeded(3); let n = 0; for (let i = 0; i < 8000; i++) n += H.rollItem(10, { luck, rng: r }).rarity !== 'magic'; return n / 8000; };
assert.ok(share(100) > share(0) + 0.1, 'Luck finds better gear');

// ---- attributes ----
const p = H.newProfile();
assert.equal(H.spendPoint(p, 'might'), false, 'Level 1 has nothing to spend');
p.level = 6;
const bare = H.heroStats(p).stats.damage;
for (let i = 0; i < 10; i++) assert.ok(H.spendPoint(p, 'might'));
assert.equal(H.spendPoint(p, 'might'), false);
near(H.heroStats(p).stats.damage, bare * 1.15, 'Ten Might');
H.resetPoints(p);
assert.equal(H.freePoints(p), 10);
near(H.heroStats(p).stats.damage, bare, 'Points taken back');

// ---- sockets ----
const make = (id, slot, rarity, sockets = 0, power = null) => ({ id, slot, rarity, power, round: 10, name: id, mods: {}, sockets: Array(sockets).fill(null) });
const total = () => Object.values(p.gems).flat().reduce((a, b) => a + b, 0);
const ruby = { kind: 'ruby', rank: 0 }, topaz = { kind: 'topaz', rank: 1 };
p.worn.weapon = make('gun', 'weapon', 'rare', 1);
assert.equal(H.setGem(p, 'gun', ruby), false, 'A gem you do not own cannot be set');
H.addGem(p, ruby); H.addGem(p, topaz);
assert.ok(H.setGem(p, 'gun', ruby));
near(H.heroStats(p).stats.damage, bare * 1.04, 'A ruby in the rifle');
assert.equal(H.setGem(p, 'gun', topaz), false, 'No open socket left');
assert.ok(H.setGem(p, 'gun', topaz, 0), 'A gem can replace another');
assert.equal(p.gems.ruby[0], 1, 'and the old one comes back');
near(H.gearTotals(p.worn).crit, 2.4, 'Rough topaz');
assert.ok(H.pullGem(p, 'gun', 0));
assert.equal(H.pullGem(p, 'gun', 0), false);
assert.equal(total(), 2);

// ---- merging gems ----
assert.equal(H.mergeGem(p, ruby), null, 'One is not enough');
H.addGem(p, ruby); H.addGem(p, ruby);
assert.deepEqual(H.mergeGem(p, ruby), { kind: 'ruby', rank: 1 });
assert.deepEqual(p.gems.ruby, [0, 1, 0, 0, 0]);
p.gems.ruby[4] = 9;
assert.equal(H.mergeGem(p, { kind: 'ruby', rank: 4 }), null, 'Nothing is better than Perfect');
p.gems.ruby[4] = 0;

// ---- the forge ----
for (const [i, rarity] of ranks.entries()) {
  p.bag = ['x', 'y', 'z'].map(id => make(id, 'blade', rarity, 1, rarity === 'legendary' ? 'reaper' : null));
  assert.ok(H.setGem(p, 'x', topaz));
  const before = total(), made = H.forge(p, ['x', 'y', 'z'], rng);
  assert.equal(made.rarity, ranks[Math.min(2, i + 1)]);
  assert.equal(made.slot, 'blade', 'Three of a kind keep their kind');
  assert.equal(made.round, 10);
  assert.deepEqual(p.bag, [made]);
  assert.equal(total(), before + 1, 'Gems come back from the forge');
  if (rarity === 'legendary') assert.equal(made.power, 'ember', 'Three legendaries make a different one');
}
p.bag = [make('x', 'blade', 'magic'), make('y', 'boots', 'magic'), make('z', 'ring', 'rare')];
for (const bad of [['x', 'y', 'z'], ['x', 'x', 'y'], ['x', 'y'], ['x', 'y', 'gun']]) assert.equal(H.forge(p, bad), null, `${bad} must not forge`);
assert.equal(p.bag.length, 3, 'A refused forge uses nothing up');

// ---- wearing, taking off, scrapping: gems are never lost ----
assert.ok(H.equip(p, 'y') && p.worn.boots.id === 'y');
assert.ok(H.unequip(p, 'y') && !p.worn.boots && p.bag.at(-1).id === 'y');
p.bag = Array.from({ length: HERO.bag }, (_, i) => make('b' + i, 'weapon', 'rare', i ? 0 : 1));
assert.equal(H.unequip(p, 'gun'), false, 'A full bag cannot take worn gear');
H.setGem(p, 'b0', topaz);
const held = total();
assert.equal(H.scrap(p, 'b0'), LOOT.rarity.rare.scrapXp);
assert.equal(total(), held + 1);
p.bag.push(make('low', 'weapon', 'magic', 1)); H.setGem(p, 'low', topaz);
assert.equal(H.stash(p, make('new', 'weapon', 'rare')).scrapped.id, 'low');
assert.equal(total(), held + 1, 'A full bag returns the gems of what it scraps');

// ---- one button: never weaker, nothing lost, and nothing left to do afterwards ----
let seed = 11; const dice = () => (seed = seed * 16807 % 2147483647) / 2147483647;
for (let run = 0; run < 25; run++) {
  const q = H.newProfile(); q.level = 1 + run;
  for (let i = 0; i < 20; i++) H.stash(q, { ...H.rollItem(5 + run, { rng: dice }), id: `q${i}` });
  for (let i = 0; i < 30; i++) H.addGem(q, H.rollGem(run, { rng: dice }));
  for (const item of q.bag) if (item.sockets.length) H.setGem(q, item.id, { kind: 'ruby', rank: 0 });
  // A gem of rank r is worth 3^r of the lowest, so merging keeps this sum.
  const ids = () => [...q.bag, ...Object.values(q.worn).filter(Boolean)].map(i => i.id).sort().join();
  const worth = () => H.GEMS.reduce((s, k) => s + q.gems[k].reduce((a, n, r) => a + n * 3 ** r, 0), 0) + [...q.bag, ...Object.values(q.worn).filter(Boolean)].flatMap(i => i.sockets).filter(Boolean).reduce((a, g) => a + 3 ** g.rank, 0);
  const was = [ids(), worth()], strength = H.heroPower(q), did = H.optimize(q);
  assert.deepEqual([ids(), worth()], was, 'Equip best loses no item and no gem');
  assert.ok(H.heroPower(q) >= strength && did.to >= did.from);
  assert.equal(H.freePoints(q), 0);
  assert.ok(q.bag.every(i => H.itemGain(q, i) <= 0), 'Nothing better is left in the bag');
  const after = H.optimize(q);
  assert.deepEqual([after.items, after.gems, after.points], [0, 0, 0], 'A second press has nothing to do');
  const spares = H.forgeSpares(q).map(id => q.bag.find(i => i.id === id));
  assert.ok(!spares.length || (H.forgePlan(spares) && spares.every(i => i.rarity !== 'legendary' && H.itemGain(q, i) <= 0)), 'Suggested spares can be combined and are not upgrades');
}
// Changing gear by hand takes the gems along, and comparing changes nothing.
const c = H.newProfile(); c.worn.ring = make('old', 'ring', 'rare'); c.bag = [make('fresh', 'ring', 'rare')];
c.worn.ring.sockets = [{ kind: 'ruby', rank: 2 }]; c.bag[0].sockets = [null];
const asWas = JSON.stringify(c);
H.itemGain(c, c.bag[0]); H.compareWorn(c, c.bag[0]);
assert.equal(JSON.stringify(c), asWas);
H.equip(c, 'fresh');
assert.deepEqual([c.worn.ring.sockets, c.bag[0].sockets], [[{ kind: 'ruby', rank: 2 }], [null]]);

// ---- caps hold, and nothing in the save can break the sheet ----
for (const slot of H.SLOTS) p.worn[slot] = { ...make(slot, slot, 'legendary'), mods: Object.fromEntries(Object.entries(LOOT.affixes).filter(([, a]) => a.slots.includes(slot)).map(([id, a]) => [id, a.cap])) };
const most = H.heroTotals(p);
assert.ok(most.crit <= LOOT.critCap && most.leech <= LOOT.leechCap && most.recharge <= LOOT.rechargeCap && most.luck <= LOOT.luckCap);
const hostile = read({ v: 1, level: 3, xp: 1e99, attrs: { might: 500, vigor: -4 }, gems: { ruby: [-1, 1.5, 'x', 1e9], __proto__: { a: 1 } }, looted: [1, 'r:5', {}],
  worn: { ring: { ...make('r', 'ring', 'rare'), sockets: [{ kind: 'toString', rank: 0 }, null, null] }, helm: { ...make('h', 'helm', 'legendary'), power: 'constructor' } }, bag: 'no' });
assert.equal(H.freePoints(hostile), 4, 'Impossible points are handed back');
assert.deepEqual(hostile.gems.ruby, [0, 0, 0, 999, 0]);
assert.deepEqual(hostile.looted, ['r:5']);
assert.deepEqual(hostile.worn.ring.sockets, [null]);
assert.equal(hostile.worn.helm, null);
for (const bad of ['', '{', '[]', '{"v":2}']) assert.equal(read(bad).level, 1);
assert.ok(H.sheetRows(hostile).every(r => Number.isFinite(r.value)));
console.log('PASS: old saves, rolls, luck, attributes, sockets, gem merging, forge, scrap, Equip best and damaged data');
