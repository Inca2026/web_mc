// Browser regression test for A10 player trident throwing (GAP-AUDIT A10).
//
//   * TridentItem.use starts a charge; releaseUsing needs >= 10 ticks;
//   * the thrown entity leaves the hand, flies at 2.5 blocks/tick;
//   * base damage is 8 (+2.5/level Impaling vs aquatic);
//   * Loyalty steers the trident back to the owner and restores the stack.
//
//   node scripts/test-trident.mjs [--url http://127.0.0.1:5174]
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

  const equip = (o) => ev((s) => {
    const m = window.__mc;
    const p = m.player;
    m.survival.gamemode = s.gamemode ?? 'survival';
    m.options.gamemode = s.gamemode ?? 'survival';
    p.pos.x = s.px; p.pos.y = s.py; p.pos.z = s.pz;
    p.prevPos.x = s.px; p.prevPos.y = s.py; p.prevPos.z = s.pz;
    p.yaw = 0; p.pitch = s.pitch ?? -6;
    p.vel = new p.pos.constructor(0, 0, 0);
    p.flying = false;
    m.survival.inventory.setSelectedSlot(0);
    const ItemStackCtor = m.survival.inventory.getItem(0).constructor;
    const def = m.survival.registry.byName('trident');
    const comps = { ...(s.comps ?? {}) };
    m.survival.inventory.setItem(0, new ItemStackCtor(def, 1, comps));
    m.useCooldown = 0;
    m.tridentCharging = false;
    m.tridentCharge = 0;
    if (s.use) m.useItem();
    return {
      count: m.survival.inventory.getItem(0).count,
      charging: m.tridentCharging,
      charge: m.tridentCharge,
    };
  }, { px: S.px, py: S.py, pz: S.pz, ...o });

  // ---- use starts the charge ---------------------------------------------
  const t1 = await equip({ use: true });
  check('right click starts a trident charge', t1.charging === true, t1);

  // ---- release below 10 ticks does nothing ------------------------------
  const short = await ev(() => {
    const m = window.__mc;
    m.mouseLocked = true;
    m.tridentCharge = 9;
    m.releaseTrident();
    return {
      types: m.entityManager.getEntities().map((e) => e.type.name),
      count: m.survival.inventory.getItem(0).count,
      charging: m.tridentCharging,
    };
  });
  check('release before 10 ticks throws nothing', !short.types.includes('trident') && short.count === 1, short);

  // ---- release at >= 10 ticks spawns the entity and consumes the stack ---
  const thrown = await ev(() => {
    const m = window.__mc;
    m.tridentCharging = true;
    m.tridentCharge = 12;
    m.mouseLocked = true;
    m.releaseTrident();
    return {
      types: [...m.entityManager.getEntities().map((e) => e.type.name),
        ...(m.entityManager.spawnQueue ?? []).map((e) => e.type.name)],
      count: m.survival.inventory.getItem(0).count,
      charging: m.tridentCharging,
    };
  });
  check('release at 12 ticks spawns a trident', thrown.types.includes('trident'), thrown);
  check('the thrown trident leaves the hand', thrown.count === 0, thrown.count);
  check('charging state is cleared after release', thrown.charging === false, thrown.charging);

  await waitTicks(page, 2);
  const flight = await ev(() => {
    const m = window.__mc;
    const t = m.entityManager.getEntities().find((e) => e.type.name === 'trident');
    return t ? { damage: t.damage, loyalty: t.loyalty, speed: Math.hypot(t.vx, t.vy, t.vz) } : null;
  });
  check('trident base damage is 8', flight?.damage === 8, flight);
  // Two ticks of 0.99 drag already decayed the launch speed; assert the initial
  // shot in the same evaluate as releaseTrident instead of after waitTicks.
  check('trident launches near 2.5 blocks/tick', flight?.speed > 2.3 && flight?.speed <= 2.5, flight);
  await clearEntities(page);
  const initialSpeed = await ev(() => {
    const m = window.__mc;
    const C = m.survival.inventory.getItem(0).constructor;
    const def = m.survival.registry.byName('trident');
    m.survival.inventory.setItem(0, new C(def, 1, {}));
    m.tridentCharging = true; m.tridentCharge = 12; m.mouseLocked = true;
    m.releaseTrident();
    const e = m.entityManager.getEntities().find((x) => x.type.name === 'trident')
      ?? m.entityManager.spawnQueue?.find?.((x) => x.type.name === 'trident');
    return e ? Math.hypot(e.vx, e.vy, e.vz) : null;
  });
  check('initial launch speed is exactly 2.5', Math.abs((initialSpeed ?? 0) - 2.5) < 1e-6, initialSpeed);

  // ---- Loyalty returns the stack ----------------------------------------
  await clearEntities(page);
  const loyal = await equip({
    use: false,
    comps: { enchantments: { loyalty: 1 } },
  });
  check('trident equipped with loyalty', loyal.count === 1, loyal);
  const returned = await ev(() => {
    const m = window.__mc;
    m.tridentCharging = true;
    m.tridentCharge = 12;
    m.mouseLocked = true;
    m.releaseTrident();
    // spawnEntity queues the entity; flush it through one game tick before reading.
    const queued = m.entityManager.spawnQueue?.find?.((e) => e.type.name === 'trident');
    const t = queued ?? m.entityManager.getEntities().find((e) => e.type.name === 'trident');
    if (!t) return { spawned: false, types: m.entityManager.getEntities().map((e) => e.type.name) };
    // Force the impact state, then tick the trident directly: the pull must move
    // it toward the owner and eventually hand the stack back.
    t.dealtDamage = true;
    const before = Math.hypot(t.x - m.player.pos.x, t.y - m.player.pos.y, t.z - m.player.pos.z);
    for (let i = 0; i < 200; i++) t.tick();
    const inv = m.survival.inventory;
    let returned = false;
    for (let i = 0; i < 40; i++) {
      if (inv.getItem(i)?.item?.name === 'trident') returned = true;
    }
    return { spawned: true, loyalty: t.loyalty, before, returned,
      removed: t.isRemoved(), eye: t.ownerEye ? t.ownerEye() : null };
  });
  check('loyalty is carried on the entity', returned.loyalty === 1, returned);
  check('loyalty delivers the trident back to the player', returned.returned === true, returned);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
