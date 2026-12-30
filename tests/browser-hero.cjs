// The hero: Trooper stats plus health and armour, double-damage melee, levels and gear that persist, boss loot.
// Serve the repo on port 8765, then: node tests/browser-hero.cjs [playwright-core dir]
const { chromium } = require(process.argv[2] || 'playwright-core');
const assert = require('node:assert/strict');
const URL = process.env.TEST_URL || 'http://127.0.0.1:8765/?seed=12345';
const SHOTS = process.env.HERO_SHOTS || require('node:os').tmpdir();

async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.addInitScript(() => { window.requestAnimationFrame = () => 1; });
  await page.goto(URL);
  await page.waitForFunction(() => window.game?.stage && window.game.extras.hero, null, { polling: 50 });
  return page;
}
const start = async page => {
  await page.locator('#playerName').fill('Rico');
  await page.locator('#introBtn').click();
  await page.evaluate(() => { game.stage.render = () => {}; });
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await open(context);
    await start(page);

    const out = await page.evaluate(async () => {
      const { HERO, LOOT, UNITS, MARINE_TIERS, MARINE_INFO, milestonePlan } = await import('/src/config.js');
      const { Zergling } = await import('/src/entities.js');
      const { captureCheckpoint, validateCheckpoint } = await import('/src/checkpoints.js');
      const items = await import('/src/heroitems.js');
      const g = game, corps = g.hero, check = (ok, message) => { if (!ok) throw Error(message); };
      const hero = () => corps.unit;
      const bug = (x, z, breed = 'zergling', hp = 100000) => {
        const b = new Zergling(x, z, breed, 1, 1);
        b.hp = b.maxHp = hp; b.speed = 0; b.update = () => {};
        g.zerglings.push(b); g.world.add(b.obj); return b;
      };
      const clearBugs = () => { for (const z of g.zerglings) g.world.remove(z.obj); g.zerglings = []; };
      const fight = () => { g.state = 'wave'; g.paused = false; g.crateT = 1e9; g.queue = [{ at: 1e9, breed: 'zergling', hpScale: 1, speedScale: 1 }]; };
      const out = {};
      corps.cd = { blast: 1e9, shield: 1e9, robot: 1e9 };   // the skills get their own section below

      // ---- level 1 is a Trooper with extra health and armour ----
      const u = hero(), base = MARINE_TIERS[0];
      check(u?.isHero && g.gunners.includes(u), 'The hero is on the field from the first round');
      check(g.gunners.filter(m => m.isHero).length === 1, 'Exactly one hero');
      check(u.stats.damage === base.damage && u.stats.range === base.range, 'Gun matches a Recruit Trooper');
      check(u.stats.attackSpeed === HERO.attackSpeed && HERO.attackSpeed < base.attackSpeed, 'The hero fires a little faster than a Trooper');
      check(u.stats.moveSpeed === UNITS.marine.speed, 'Speed matches a Trooper');
      check(u.maxHp === base.hp + HERO.extraHp && HERO.extraHp > 0, 'Extra health');
      check(u.stats.armor === MARINE_INFO.armor + HERO.extraArmor && HERO.extraArmor > 0, 'Extra armour');
      check(UNITS.hero.info.name === 'Rico', 'The hero carries the commander name');

      // ---- the gun, and the blade at double damage ----
      fight(); clearBugs();
      const far = bug(u.x + 3, u.z), near = bug(u.x + 1, u.z);
      u.silenceT = 0; u.target = far; u.fire(g);
      for (let i = 0; i < 40 && g.tracers.length; i++) { for (const t of g.tracers) t.update(0.05, g); g.tracers = g.tracers.filter(t => !t.dead); }
      out.gun = far.maxHp - far.hp;
      u.target = near; u.fire(g);
      out.melee = near.maxHp - near.hp;
      check(out.gun === base.damage, `A shot deals gun damage, got ${out.gun}`);
      check(out.melee === base.damage * HERO.melee.multiplier && HERO.melee.multiplier === 2, `The blade deals double, got ${out.melee}`);
      const sky = bug(u.x + 1, u.z, 'skyhunter');
      check(!u.inReach(sky), 'Aircraft are out of blade reach');

      // ---- experience: nearby kills pay in full, levels raise stats and heal ----
      clearBugs();
      const p = corps.profile;
      const xpFor = (x, z) => { const before = p.xp, b = bug(x, z, 'zergling', 100); corps.killed(b); return p.xp - before; };
      p.xp = 0;
      const close = xpFor(u.x + 1, u.z), away = xpFor(u.x + HERO.xp.near + 5, u.z);
      check(Math.abs(away - close * HERO.xp.far) < 1e-6, `Distant kills pay ${HERO.xp.far}`);
      u.hp = 5;
      corps.gain(items.xpToNext(p.level));
      check(p.level === 2, 'XP buys a level');
      check(u.hp === u.maxHp && u.maxHp > base.hp + HERO.extraHp && u.stats.damage > base.damage, 'A level adds stats and heals');
      check(JSON.parse(localStorage.getItem(items.HERO_KEY)).level === 2, 'A level is saved at once');

      // ---- bosses drop loot; rounds 10-50 always include a rare ----
      p.found = 5; p.bag = []; for (const s of items.SLOTS) p.worn[s] = null;
      const realRandom = Math.random;
      const rolled = {}, gems = {};
      Math.random = () => 0;                     // every roll lands on the lowest rarity
      for (const round of [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]) {
        g.assault.plan = milestonePlan(round); g.assault.boss = { x: u.x + 3, z: u.z };
        corps.bossFell(round);
        rolled[round] = corps.drops.filter(d => d.item).map(d => d.item.rarity);
        gems[round] = corps.drops.filter(d => d.jewel).length;
        for (const d of corps.drops) g.world.remove(d.obj);
        corps.drops = [];
      }
      Math.random = realRandom;
      for (const round of LOOT.rareRounds) check(rolled[round].filter(r => r === 'rare').length === 1 && rolled[round].length === 3, `Round ${round} boss drops a rare: ${rolled[round]}`);
      for (const round of [5, 15, 25, 35, 45, 55, 60]) check(!rolled[round].includes('rare'), `Round ${round} has no guaranteed rare: ${rolled[round]}`);
      check(rolled[5].length === LOOT.drops.medium && rolled[60].length === LOOT.drops.hard, 'Drop counts follow the boss');
      check(gems[5] === LOOT.gems.medium && gems[60] === LOOT.gems.hard, 'Gems drop beside the items');
      out.rolled = rolled;
      p.found = 0;
      Math.random = () => 0;
      g.assault.plan = milestonePlan(5); g.assault.boss = { x: u.x + 3, z: u.z };
      corps.bossFell(5);
      Math.random = realRandom;
      check(corps.drops[0].item.rarity === 'rare', 'The very first find is at least rare');

      // ---- walking over a drop picks it up and wears it; a click works too; nothing is left behind ----
      const first = corps.drops[0], second = corps.drops[1];
      first.t = 1; first.x = u.x + 0.3; first.z = u.z;
      corps.update(0.05);
      check(!corps.drops.includes(first) && p.worn[first.item.slot] === first.item, 'Walking onto a drop wears it in an empty slot');
      second.t = 1; second.x = u.x + 40; second.z = u.z;
      check(corps.grabLoot({ x: second.x, z: second.z }) && !corps.drops.includes(second), 'A click collects a drop');
      g.assault.boss = { x: u.x + 3, z: u.z }; corps.bossFell(5);
      const jewel = corps.drops.find(d => d.jewel), pouch = () => Object.values(p.gems).flat().reduce((a, b) => a + b, 0), had = pouch();
      jewel.t = 1; jewel.x = u.x + 0.3; jewel.z = u.z;
      corps.update(0.05);
      check(!corps.drops.includes(jewel) && pouch() === had + 1 && p.gems[jewel.jewel.kind][jewel.jewel.rank] > 0, 'Walking onto a gem puts it in the pouch');
      const lying = corps.drops.filter(d => d.jewel).length;
      corps.collectAll();
      check(corps.drops.length === 0 && pouch() === had + 1 + lying, 'Leftovers are all picked up');
      check(/^Loot: \d+ items?, \d+ gems?$/.test(document.querySelector('.toast strong, .toast b, .toast')?.textContent.match(/Loot: \d+ items?, \d+ gems?/)?.[0] || ''), 'One message covers the lot');

      // ---- nobody has to fetch it: loot comes to the hero, or to the bag when the hero is down ----
      for (const down of [false, true]) {
        g.assault.boss = { x: u.x + 9, z: u.z }; corps.bossFell(5);
        u.downed = down;
        for (let i = 0; i < 20; i++) corps.update(0.05);
        check(corps.drops.length > 0, 'Loot is on show for a moment first');
        for (let i = 0; i < 62; i++) corps.update(0.05);
        check(corps.drops.length === 0, `Loot collects itself, hero down: ${down}`);
        u.downed = false; corps.fellAt = null;
      }

      // ---- gear changes the numbers and swaps cleanly ----
      p.bag = []; for (const s of items.SLOTS) p.worn[s] = null;
      corps.refit();
      const plain = u.stats.damage;
      const make = (slot, rarity, mods, power = null, id = slot + rarity) => ({ id, slot, rarity, power, round: 10, name: id, mods, sockets: [] });
      const old = make('weapon', 'magic', { damage: 10 }), better = make('weapon', 'rare', { damage: 40 });
      items.stash(p, old); items.stash(p, better);
      check(p.worn.weapon === old && p.bag[0] === better, 'A second item waits in the bag');
      corps.refit();
      check(Math.abs(u.stats.damage - plain * 1.1) < 1e-6, 'Worn damage applies');
      check(corps.wear(better.id) && p.worn.weapon === better && p.bag[0] === old, 'Wearing swaps the old item into the bag');
      check(Math.abs(u.stats.damage - plain * 1.4) < 1e-6, 'The new item applies');
      const lvl = p.level, xp = p.xp;
      check(corps.breakDown(old.id) === LOOT.rarity.magic.scrapXp && !p.bag.length && (p.level > lvl || p.xp > xp), 'Scrapping pays XP');
      for (let i = 0; i < HERO.bag; i++) items.stash(p, make('weapon', 'rare', { damage: 5 }, null, 'x' + i));
      const full = items.stash(p, make('weapon', 'magic', { damage: 1 }, null, 'junk'));
      check(p.bag.length === HERO.bag && full.scrapped?.id === 'junk', 'A full bag scraps the weakest');
      p.bag = [];

      // ---- every legendary power does what it says ----
      const wearOnly = (...list) => { for (const s of items.SLOTS) p.worn[s] = null; for (const i of list) p.worn[i.slot] = i; corps.refit(); };
      const legend = id => make(LOOT.legendaries[id].slot, 'legendary', {}, id, id);
      clearBugs(); u.hp = u.maxHp; u.shieldT = 0; u.aegisCd = 0;
      wearOnly(legend('reaper'));
      const a = bug(u.x + 1, u.z), b = bug(u.x - 1, u.z), c = bug(u.x, u.z + 1.2);
      u.target = a; u.fire(g);
      check(a.hp < a.maxHp && b.hp < b.maxHp && c.hp < c.maxHp, "Reaper's Arc hits all around");
      clearBugs(); wearOnly(legend('ember'));
      const e1 = bug(u.x + 1, u.z), e2 = bug(u.x + 3, u.z); u.yaw = 0; u.target = e1; u.fire(g);
      check(e2.hp < e2.maxHp, 'Emberfang burns past blade reach');
      clearBugs(); wearOnly(legend('storm')); u.shots = 3;
      const s1 = bug(u.x + 3, u.z), s2 = bug(u.x + 4, u.z); u.yaw = 0; u.target = s1; u.fire(g);
      check(s2.hp < s2.maxHp, 'Stormcaller arcs on the 4th shot');
      g.tracers.forEach(t => { t.dead = true; });
      clearBugs(); wearOnly(legend('cinder')); u.shots = 2;
      const shells = g.shells.length, c1 = bug(u.x + 3, u.z); u.target = c1; u.fire(g);
      check(g.shells.length === shells + 1, 'Cinder Repeater fires an explosive round');
      clearBugs(); wearOnly(legend('aegis')); u.hp = u.maxHp * 0.32;
      const a1 = bug(u.x + 2, u.z); u.takeDamage(u.maxHp * 0.1, g, 0);
      check(u.shieldT > 0 && a1.hp < a1.maxHp && u.hp === u.maxHp * 0.32, 'Aegis blocks the blow and answers with a shockwave');
      u.takeDamage(99999, g, 0);
      check(!u.downed, 'Aegis makes the hero untouchable while it lasts');
      u.shieldT = 0; u.hp = u.maxHp;
      clearBugs(); wearOnly(legend('static')); u.staticT = 0;
      const st = bug(u.x + 2, u.z); u.runPowers(0.05, g);
      check(st.hp < st.maxHp && u.staticT > 0, 'Static Mantle shocks nearby enemies');
      clearBugs(); wearOnly(legend('drone')); u.droneT = 0;
      const tracers = g.tracers.length, d1 = bug(u.x + 4, u.z); u.runPowers(0.05, g);
      check(g.tracers.length === tracers + 1 && !!u.droneMesh, 'The drone fires');
      g.tracers.forEach(t => { t.dead = true; });
      clearBugs(); wearOnly(legend('skyfall')); corps.nearKills = LOOT.legendaries.skyfall.kills - 1;
      const bombs = g.bombs.length; corps.killed(bug(u.x + 1, u.z, 'zergling', 10));
      check(g.bombs.length === bombs + LOOT.legendaries.skyfall.bombs, 'Skyfall Sigil calls a strike');
      clearBugs(); wearOnly(make('ring', 'rare', { crit: 100 }), legend('deadlight')); u.gear.crit = 100;
      const crit = bug(u.x + 1, u.z), oneBlow = Math.round(u.stats.damage * LOOT.legendaries.deadlight.crit);
      u.target = crit; u.fire(g);
      check(crit.maxHp - crit.hp === Math.round(oneBlow * HERO.melee.multiplier), `Deadlight Visor triples a critical hit, got ${crit.maxHp - crit.hp}`);
      clearBugs(); wearOnly(legend('frenzy')); u.frenzy = 0;
      for (let i = 0; i < 14; i++) corps.killed(bug(u.x + 1, u.z, 'zergling', 10));
      check(u.frenzy === LOOT.legendaries.frenzy.stacks, 'Frenzy Grips stack up to their limit');
      clearBugs(); u.target = null; u.cooldown = 1; u.update(0.1, g);
      check(Math.abs(u.cooldown - (1 - 0.1 * 1.4)) < 1e-6 || u.cooldown <= 0.1, 'and speed the trigger');
      for (let i = 0; i < LOOT.legendaries.frenzy.seconds * 20 + 2; i++) u.update(0.05, g);
      check(u.frenzy === 0, 'and wear off');
      wearOnly(legend('strider')); u.hp = u.maxHp;
      const blow = () => { const before = u.hp; u.takeDamage(20, g, 0); const lost = before - u.hp; u.hp = u.maxHp; return lost; };
      const still = blow(); u.driving = true; const moving = blow(); u.driving = false;
      check(still === 20 - u.stats.armor && moving === 12 - u.stats.armor, `Ashwalker Treads soften blows on the move: ${still}, ${moving}`);
      wearOnly(legend('watch'));
      corps.cd = { blast: 10, shield: 10, robot: 10 }; g.state = 'build'; corps.tickSkills(1); g.state = 'wave';
      check(['blast', 'shield', 'robot'].every(k => Math.abs(corps.cd[k] - 8.7) < 1e-6), 'Band of the Long Watch recharges skills 30% faster');
      corps.cd = { blast: 1e9, shield: 1e9, robot: 1e9 };
      wearOnly(...items.SLOTS.map(slot => ({ ...make(slot, 'rare', {}), sockets: [null] })));
      check(u.seats.length === 10, 'Every slot dresses the suit');
      clearBugs(); wearOnly();

      // ---- a boss already paid for is remembered between visits ----
      corps.save();
      check(p.looted.length > 0 && items.readProfile().looted.length === p.looted.length, 'Paid bosses are saved');

      // ---- passive skills: blade blast, plasma shield, War Robot ----
      const skills = HERO.skills, tick = (seconds, step = () => corps.tickSkills(0.05)) => { for (let i = 0; i < Math.round(seconds * 20); i++) step(); };
      fight(); clearBugs(); u.hp = u.maxHp; u.silenceT = 0;
      check(skills.blast.cooldown === 15 && skills.shield.cooldown === 30 && skills.robot.cooldown === 60, 'Skills reset in 15, 30 and 60 seconds');
      corps.cd = { blast: 0, shield: 1e9, robot: 1e9 };
      const { DEADEYE_TIERS } = await import('/src/config.js');
      check(skills.blast.range === DEADEYE_TIERS[0].range, 'The blast reaches as far as a Spectre');
      const tooFar = bug(u.x + skills.blast.range + 1, u.z);
      corps.tickSkills(0.05);
      check(corps.blasts.length === 0 && corps.cd.blast === 0, 'Nothing past Spectre range sets it off');
      g.world.remove(tooFar.obj); g.zerglings = g.zerglings.filter(b => b !== tooFar);
      const blastA = bug(u.x + 8, u.z), blastB = bug(u.x + 8.8, u.z), blastFar = bug(u.x + 8, u.z + 5);
      corps.tickSkills(0.05);
      check(corps.blasts.length === 1 && corps.cd.blast === 15, 'The blade blast goes off by itself and starts its timer');
      check(blastA.hp === blastA.maxHp, 'The blast has to travel before it hits');
      tick(8 / skills.blast.speed + 0.2);
      check(corps.blasts.length === 0, 'The blast bursts where it lands');
      const blast = 100 + 10 * p.level;
      check(blastA.maxHp - blastA.hp === blast && blastB.maxHp - blastB.hp === blast, `A blast deals 100 + 10 per level in its radius (${blast})`);
      check(blastFar.hp === blastFar.maxHp, 'Bugs outside the radius are untouched');
      check(corps.shocks.length === 1, 'The impact opens a shockwave');
      tick(skills.blast.shock + 0.1);
      check(corps.shocks.length === 0, 'The shockwave clears itself away');

      clearBugs(); corps.cd = { blast: 1e9, shield: 0, robot: 1e9 };
      const buddy = g.gunners.find(m => !m.isHero && !m.flying), guardFoe = bug(u.x + 2, u.z);
      buddy.x = u.x + 1; buddy.z = u.z + 1; buddy.hp = buddy.maxHp * 0.5;
      corps.tickSkills(0.05);
      check(corps.shielded(buddy) && corps.shielded(u), 'The shield covers allied units nearby');
      const guarded = buddy.hp; buddy.takeDamage(500, g, 0);
      check(buddy.hp === guarded && !buddy.downed, 'A shielded unit takes no damage');
      tick(skills.shield.seconds - 0.5);
      check(corps.shielded(buddy), 'The shield is still up before 7 seconds');
      tick(0.6);
      check(!corps.shielded(buddy) && corps.cd.shield > 29, 'It drops after 7 seconds and starts its 30 second reset');
      buddy.hp = buddy.maxHp;

      clearBugs(); corps.cd = { blast: 1e9, shield: 1e9, robot: 0 };
      const groundDamage = u.stats.damage, groundSpeed = u.stats.moveSpeed, groundCooldown = u.stats.attackSpeed, tileX = u.tx, tileY = u.ty;
      const r1 = bug(u.x + 3, u.z), r2 = bug(u.x + 3, u.z + 1), r3 = bug(u.x + 3, u.z - 1);
      corps.tickSkills(0.05);
      check(u.robotT === skills.robot.seconds && u.flying, 'A crowd brings out the War Robot');
      check(g.grid.occupant(tileX, tileY) !== u, 'In the air the hero owns no ground tile');
      check(Math.abs(u.stats.damage - groundDamage * 1.5) < 1e-6 && Math.abs(u.stats.moveSpeed - groundSpeed * 1.5) < 1e-6 && Math.abs(u.stats.attackSpeed - groundCooldown / 1.5) < 1e-6, 'Speed, attack speed and damage all rise');
      check(u.robot.visible && !u.model.visible && u.robot.userData.tips.length === 2 && u.robot.userData.wings.length === 2, 'Twin guns and wings replace the suit');
      const shotsBefore = g.tracers.length; u.target = r1; u.fire(g);
      check(g.tracers.length === shotsBefore + 2, 'Both guns fire');
      g.tracers.forEach(t => { t.dead = true; });
      check(!u.inReach(r1), 'The robot shoots rather than using the blade');
      u.hp = 3; u.takeDamage(99999, g, 0);
      check(u.robotT === 0 && !u.flying && !u.dead && !u.downed && u.hp > 3 && u.isPlaced(g), 'A lethal hit breaks the robot and leaves the hero standing');
      check(corps.cd.robot === skills.robot.cooldown, 'Losing the robot starts its reset');
      corps.cd.robot = 0; corps.tickSkills(0.05);
      check(u.robotT > 0, 'The robot can return');
      for (let i = 0; i < (skills.robot.seconds + 1) * 20; i++) u.update(0.05, g);
      g.tracers.forEach(t => { t.dead = true; });
      check(u.robotT === 0 && !u.flying && u.isPlaced(g) && g.grid.occupant(u.tx, u.ty) === u, 'After 15 seconds the hero lands on open ground');
      check(corps.cd.robot === skills.robot.cooldown && Math.abs(u.stats.damage - groundDamage) < 1e-6, 'Stats return to normal and the 60 second reset starts');
      clearBugs(); u.hp = u.maxHp; corps.cd = { blast: 1e9, shield: 1e9, robot: 1e9 };

      // ---- the hero is not army hardware ----
      g.state = 'build';
      check(!g.sell(u) && g.gunners.includes(u), 'The hero cannot be salvaged');
      g.state = 'brief'; g.briefT = 3;
      const save = captureCheckpoint(g, { player: 'Rico', quickDeployment: true, guideDismissed: false });
      check(save.units.every(x => x.kind !== 'hero') && save.units.length === g.gunners.length - 1, 'The hero stays out of the round checkpoint');
      check(validateCheckpoint(save), 'The checkpoint is valid');

      // ---- a new round brings the same hero back with the same level ----
      fight(); clearBugs();
      const level = p.level, round = g.level;
      g.completeWave();
      check(g.level === round + 1 && hero() && hero() !== u && g.gunners.includes(hero()), 'The hero musters on the next round');
      check(p.level === level && g.gunners.filter(m => m.isHero).length === 1, 'Level kept, one hero');
      check(!(g.lastArmy || []).some(x => x.kind === 'hero'), 'Redeploy never buys the hero');

      // ---- death: back after the timer, nothing lost ----
      fight(); clearBugs();
      const fallen = hero();
      fallen.hp = 1; fallen.takeDamage(9999, g, 0);
      check(fallen.downed, 'The hero goes down');
      fallen.finishDeath(g);
      for (let i = 0; i < 60; i++) g.update(0.05);
      check(!corps.present && corps.respawnT > 0 && corps.respawnT < HERO.respawn, 'A fallen hero waits out the timer');
      for (let i = 0; i < (HERO.respawn + 1) * 20; i++) g.update(0.05);
      check(corps.present && hero() !== fallen && p.level === level, 'The hero returns with the same level');
      return out;
    });
    console.log('  gun', out.gun, 'melee', out.melee);

    // ---- the gear screen pauses the battle, and leaves it as it was ----
    await page.evaluate(async () => {
      const g = game, p = g.hero.profile;
      g.state = 'wave'; g.paused = false; g.queue = [{ at: 1e9, breed: 'zergling', hpScale: 1, speedScale: 1 }];
      p.bag = [{ id: 'b1', slot: 'weapon', rarity: 'legendary', power: 'storm', round: 20, name: 'Stormcaller', mods: { damage: 22, crit: 8 }, sockets: [null, null] },
        { id: 'b2', slot: 'armor', rarity: 'rare', power: null, round: 10, name: 'Outpost Ridge Harness', mods: { hp: 20, armor: 2 }, sockets: [null] },
        ...['m1', 'm2', 'm3'].map(id => ({ id, slot: 'ring', rarity: 'magic', power: null, round: 10, name: 'Honed Coil Ring', mods: { luck: 9 }, sockets: [] }))];
      p.gems = Object.fromEntries(Object.keys(p.gems).map(k => [k, [0, 0, 0, 0, 0]]));
      p.gems.ruby = [4, 1, 0, 0, 0]; p.gems.topaz = [1, 0, 0, 0, 0];
      p.worn.blade = { id: 'w1', slot: 'blade', rarity: 'rare', power: null, round: 10, name: 'Veteran Mono Sabre', mods: { melee: 30, leech: 4 }, sockets: [] };
      g.hero.refit();
    });
    await page.keyboard.press('Shift+C');
    assert.equal(await page.locator('#heroDialog').evaluate(d => d.open), true, 'Shift+C opens the gear screen');
    assert.equal(await page.evaluate(() => game.paused), true, 'The battle pauses');
    const tab = name => page.locator(`[data-tab="${name}"]`).first().click();
    const worn = slot => page.evaluate(s => game.hero.profile.worn[s]?.id ?? null, slot);
    // The bag says in words what each item does, best first, and one click wears it.
    assert.match(await page.locator('.hero-row').first().innerText(), /▲ \+\d+/, 'The best item comes first and says how much it adds');
    await page.getByRole('button', { name: 'Wear Stormcaller' }).click();
    assert.equal(await worn('weapon'), 'b1', 'Wear puts the item on');
    assert.equal(await page.evaluate(() => game.hero.unit.gear.powers.has('storm')), true, 'The unit gains the power');
    // Gems: set the best ruby, take it out again, merge three into one, and put one in from the gem's own card.
    const pouch = () => page.evaluate(() => game.hero.profile.gems.ruby.join());
    const held = () => page.evaluate(() => game.hero.profile.worn.weapon.sockets.map(g => g && `${g.kind}:${g.rank}`).join());
    await page.getByRole('button', { name: /^Set Rough Ruby/ }).click();
    assert.equal(await held(), 'ruby:1,', 'A gem goes in the first open socket');
    const hot = await page.evaluate(() => game.hero.unit.stats.damage);
    await page.getByRole('button', { name: /^Take out Rough Ruby/ }).click();
    assert.equal(await held(), ',');
    assert.ok(await page.evaluate(() => game.hero.unit.stats.damage) < hot, 'The gem was adding damage');
    await tab('gems');
    await page.locator('[data-gem="ruby:0"]').click();
    await page.getByRole('button', { name: 'Merge 3 into 1 Rough Ruby' }).click();
    assert.equal(await pouch(), '1,2,0,0,0', 'Three gems merge into one better');
    await page.getByRole('button', { name: /^Put in rifle/ }).click();
    assert.equal(await held(), 'ruby:1,', 'A gem can be put in from the gem screen');
    // Combining: click three of one color; another rarity does not fit.
    await tab('combine');
    await page.locator('.hero-bag [data-item="m1"]').click();
    await page.locator('.hero-bag [data-item="m2"]').click();
    assert.equal(await page.locator('[data-act="forge"]').isDisabled(), true, 'Two items are not enough');
    assert.equal(await page.locator('.hero-bag [data-item="b2"]').isDisabled(), true, 'Another rarity does not fit');
    await page.locator('.hero-bag [data-item="m2"]').click();
    assert.equal(await page.locator('[data-act="unanvil"]').count(), 1, 'A second click takes it out again');
    await page.locator('.hero-bag [data-item="m2"]').click();
    await page.locator('.hero-bag [data-item="m3"]').click();
    await page.screenshot({ path: `${SHOTS}/hero-combine-1440.png` });
    await page.locator('[data-act="forge"]').click();
    const forged = await page.evaluate(() => game.hero.profile.bag.map(i => `${i.slot}:${i.rarity}`));
    assert.deepEqual(forged, ['armor:rare', 'ring:rare'], 'Three magic rings become one rare ring');
    assert.equal(await page.locator('#heroDetail').getByRole('button', { name: 'Wear' }).count(), 1, 'What was made is shown, ready to wear');
    // Wear by dragging, take off by button, then spend a point.
    await tab('gear');
    await page.locator('[data-item="b2"]').dragTo(page.locator('[data-slot="armor"]'));
    assert.equal(await worn('armor'), 'b2', 'Dragging onto the slot wears it');
    await page.getByRole('button', { name: 'Take off' }).click();
    assert.equal(await worn('armor'), null);
    await tab('stats');
    const life = await page.evaluate(() => game.hero.unit.maxHp);
    await page.getByRole('button', { name: /^Add a point to Vigor/ }).click();
    assert.ok(await page.evaluate(() => game.hero.unit.maxHp) > life, 'Vigor adds health');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'attr:vigor', 'Focus stays on the button for the next point');
    await page.screenshot({ path: `${SHOTS}/hero-stats-1440.png` });
    // Equip best: one press does all of it, and then there is nothing left to do.
    await page.evaluate(async () => {
      const { rollItem, rollGem, addGem, addXp } = await import('/src/heroitems.js'), p = game.hero.profile;
      let seed = 7; const rng = () => (seed = seed * 16807 % 2147483647) / 2147483647;
      for (let i = 0; i < 12; i++) p.bag.push({ ...rollItem(5 + i, { rng }), id: `r${i}` });
      for (let i = 0; i < 9; i++) addGem(p, rollGem(12, { rng }));
      addXp(p, 2500); game.hero.save();
    });
    await tab('gear');
    await page.screenshot({ path: `${SHOTS}/hero-panel-1440.png` });
    assert.equal(await page.evaluate(() => { game.hero.syncHud(); return document.getElementById('btnHero').classList.contains('has-points'); }), true, 'The toolbar button has a dot');
    await page.locator('#heroBest').click();
    assert.match(await page.locator('#heroBestText').innerText(), /^Done: .*Power \d+ → \d+$/);
    assert.equal(await page.locator('#heroBest').isDisabled(), true, 'Nothing better is left');
    assert.equal(await page.locator('.hero-row.is-better').count(), 0, 'No bag item is still better');
    assert.equal(await page.evaluate(() => { game.hero.syncHud(); return document.getElementById('btnHero').classList.contains('has-points'); }), false, 'The dot goes out');
    await page.locator('.hero-row__pick').first().click();
    await page.screenshot({ path: `${SHOTS}/hero-best-1440.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    const fit = await page.locator('#heroDialog').evaluate(d => ({ w: d.getBoundingClientRect().width, scroll: d.scrollWidth - d.clientWidth }));
    assert.ok(fit.w <= 390 && fit.scroll <= 0, `The screen fits a phone: ${JSON.stringify(fit)}`);
    await page.screenshot({ path: `${SHOTS}/hero-panel-390.png` });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#heroClose').click();
    await page.waitForFunction(() => !game.paused, null, { polling: 50, timeout: 3000 });   // a dialog's close event arrives a moment later
    for (const width of [390, 800, 900, 1100]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(200);
      const edge = await page.evaluate(() => Math.max(...['btnPause', 'btnMore'].map(id => document.getElementById(id).getBoundingClientRect().right)));
      assert.ok(edge <= width, `The toolbar fits at ${width}px: its right edge is ${edge}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Shift+W');
    assert.equal(await page.evaluate(() => game.selected === game.hero.unit), true, 'Shift+W selects the hero');
    assert.deepEqual(page.errors, []);

    // ---- levels and gear survive a reload ----
    const before = await page.evaluate(() => { game.hero.save(); return { level: game.hero.profile.level, weapon: game.hero.profile.worn.weapon?.id }; });
    const again = await open(context);
    assert.deepEqual(await again.evaluate(() => ({ level: game.hero.profile.level, weapon: game.hero.profile.worn.weapon?.id })), before, 'The hero is kept between visits');
    await again.close();

    // ---- a damaged save starts over; a missing layer costs only the hero ----
    const fresh = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await fresh.addInitScript(() => localStorage.setItem('td.hero.v1', '{"v":1,"level":9999,"worn":{"weapon":{"slot":"weapon","mods":{"damage":1e9}}}}'));
    const damaged = await open(fresh);
    assert.deepEqual(await damaged.evaluate(() => ({ level: game.hero.profile.level, weapon: game.hero.profile.worn.weapon })), { level: 1, weapon: null }, 'A damaged save is ignored');
    await fresh.close();

    const bare = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await bare.route('**/src/hero.js', route => route.abort());
    const without = await bare.newPage();
    without.errors = []; without.on('pageerror', e => without.errors.push(e.message));
    await without.addInitScript(() => { window.requestAnimationFrame = () => 1; });
    await without.goto(URL);
    await without.waitForFunction(() => window.game?.stage && window.game.extras.mines, null, { polling: 50 });
    await without.locator('#introBtn').click();
    const alone = await without.evaluate(() => { game.stage.render = () => {}; for (let i = 0; i < 80; i++) game.update(0.05); return { hero: game.hero, units: game.gunners.length, button: !!document.getElementById('btnHero') }; });
    assert.deepEqual(alone, { hero: null, units: 3, button: false }, 'The game plays on without the layer');
    assert.deepEqual(without.errors, []);
    await bare.close();

    console.log('PASS: Trooper start, gun and double melee, XP and levels, boss loot with rares on rounds 10-50, gear, all 12 legendaries, gems, sockets, forge, attributes, rounds, death, gear screen, saves, missing layer');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
