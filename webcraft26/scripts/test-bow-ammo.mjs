// Regression for the real bow path with arrows in inventory (user report
// 2026-12-06): right-click charge -> release -> find arrow in any slot ->
// consume it -> spawn the arrow entity -> damage a target. The existing
// test-combat.mjs uses creative mode and injects bowCharge directly, so it
// never exercises the ammo search/consumption path.
//
//   node scripts/test-bow-ammo.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, waitTicks, clearEntities } from './lib/stage.mjs';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const base = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5174';

const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 1100, height: 700 } })).newPage();
page.on('pageerror', (e) => console.log('PAGEERR', String(e).slice(0, 400)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, arg) => page.evaluate(fn, arg);
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
};

try {
  await page.goto(`${base}/?play&perf=0`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__mc?.running === true, null, { timeout: 120000 });
  await sleep(1500);

  const stage = await prepareStage(page, { radius: 12, floor: 'stone', time: 6000 });
  const S = { px: stage.x + 0.5, py: stage.floorY, pz: stage.z + 0.5 };
  check('stage is built above the world', Number.isFinite(stage.floorY) && stage.floorY > 100, stage);

  // Survival mode, bow in the selected slot, arrows in slot 1 (not the hand).
  const setup = await ev((s) => {
    const m = window.__mc;
    const p = m.player;
    m.options.gamemode = 'survival';
    m.survival.gamemode = 'survival';
    p.pos.x = s.px; p.pos.y = s.py; p.pos.z = s.pz;
    p.prevPos.x = s.px; p.prevPos.y = s.py; p.prevPos.z = s.pz;
    p.yaw = 0; p.pitch = 0;
    p.vel = new p.pos.constructor(0, 0, 0);
    p.flying = false;
    m.mouseLocked = true;
    if (m.screens?.close) m.screens.close();
    const C = m.survival.inventory.getItem(0).constructor;
    const bow = m.survival.registry.byName('bow');
    const arrow = m.survival.registry.byName('arrow');
    m.survival.inventory.setSelectedSlot(0);
    m.survival.inventory.setItem(0, new C(bow, 1, {}));
    m.survival.inventory.setItem(1, new C(arrow, 8, {}));
    m.useCooldown = 0;
    m.bowCharging = false;
    m.bowCharge = 0;
    return {
      hand: m.survival.inventory.getItem(0).item?.name,
      arrows: m.survival.inventory.getItem(1).count,
    };
  }, S);
  check('bow in hand and arrows in inventory', setup.hand === 'bow' && setup.arrows === 8, setup);

  // Right-click starts the charge through the real useItem() entry.
  const charged = await ev(() => {
    const m = window.__mc;
    m.useItem();
    return { charging: m.bowCharging, charge: m.bowCharge };
  });
  check('right click starts bow charging', charged.charging === true && charged.charge === 0, charged);

  // Accumulate via the real tick path.
  await waitTicks(page, 12);
  const mid = await ev(() => ({ charge: window.__mc.bowCharge }));
  check('bow charge accumulates on tick', mid.charge >= 10, mid);

  // Release through the real releaseBow() entry.
  const fired = await ev(() => {
    const m = window.__mc;
    m.releaseBow();
    const arrowsInHand = m.survival.inventory.getItem(0).count;
    const arrowsInSlot1 = m.survival.inventory.getItem(1).count;
    const q = m.entityManager.spawnQueue ?? [];
    const arrow = q.find((e) => e.type.name === 'arrow')
      ?? m.entityManager.getEntities().find((e) => e.type.name === 'arrow');
    return {
      arrowsInSlot1,
      spawned: !!arrow,
      damage: arrow?.damage ?? null,
      charging: m.bowCharging,
      charge: m.bowCharge,
    };
  });
  check('release spawns an arrow entity', fired.spawned === true, fired);
  check('one arrow is consumed from the inventory slot', fired.arrowsInSlot1 === 7, fired);
  check('bow charge resets after release', fired.charging === false && fired.charge === 0, fired);

  // The arrow must actually fly and damage a target.
  await clearEntities(page);
  const hit = await ev(() => {
    const m = window.__mc;
    const p = m.player;
    const zed = m.entityManager.spawn('zombie', p.pos.x, p.pos.y, p.pos.z + 4);
    for (let i = 0; i < zed.equipment.length; i++) zed.equipment[i] = null;
    m.entityManager.flushSpawns();
    m.bowCharging = true; m.bowCharge = 20; m.mouseLocked = true;
    m.releaseBow();
    m.entityManager.flushSpawns();
    const arrow = m.entityManager.getEntities().find((e) => e.type.name === 'arrow');
    if (!arrow) return { spawned: false };
    for (let i = 0; i < 12 && !arrow.isRemoved(); i++) arrow.tick();
    return { spawned: true, damage: 20 - zed.health, arrowsLeft: m.survival.inventory.getItem(1).count };
  });
  check('the fired arrow damages the zombie', hit.spawned === true && hit.damage > 0, hit);

  // No arrows: release must not fire. Flush and clear the previous shot first
  // so only a NEW arrow would make this fail.
  const noAmmo = await ev(() => {
    const m = window.__mc;
    m.entityManager.flushSpawns();
    for (const e of m.entityManager.getEntities()) e.remove();
    m.survival.inventory.setItem(1, null);
    m.bowCharging = true; m.bowCharge = 20; m.mouseLocked = true;
    m.releaseBow();
    const q = m.entityManager.spawnQueue ?? [];
    const live = m.entityManager.getEntities().filter((e) => e.type.name === 'arrow');
    return {
      fired: q.some((e) => e.type.name === 'arrow') || live.some((e) => !e.isRemoved()),
      gamemode: m.options.gamemode,
      slot1: m.survival.inventory.getItem(1)?.count ?? null,
      liveArrows: live.map((e) => ({ removed: e.isRemoved() })),
      queued: q.map((e) => e.type.name),
    };
  });
  check('empty inventory fires no arrow', noAmmo.fired === false, noAmmo);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
