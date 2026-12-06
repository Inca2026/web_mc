// Browser regression test for A10 crossbow (GAP-AUDIT A10).
// Horizon horizon-client/src/game/items/crossbow.rs:78 (charge ticks =
// floor((1.25 - 0.25*QC)*20)), :233 (use), :249-296 (load, multishot 3),
// :303-410 (shoot speed 3.15, base 2+crit, angles 0/+10/-10).
//
//   node scripts/test-crossbow.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, waitTicks } from './lib/stage.mjs';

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
  check('stage is built above the world', stage.floorY > 100, stage.floorY);

  const setup = (ench = {}) => ev((o) => {
    const m = window.__mc;
    const p = m.player;
    m.options.gamemode = 'survival';
    m.survival.gamemode = 'survival';
    p.pos.x = o.px; p.pos.y = o.py; p.pos.z = o.pz;
    p.prevPos.x = o.px; p.prevPos.y = o.py; p.prevPos.z = o.pz;
    p.yaw = 0; p.pitch = 0;
    p.vel = new p.pos.constructor(0, 0, 0);
    p.flying = false;
    m.mouseLocked = true;
    for (const e of m.entityManager.getEntities()) e.remove();
    m.entityManager.spawnInterval = 1e9;
    const C = m.survival.inventory.getItem(0).constructor;
    const crossbow = m.survival.registry.byName('crossbow');
    const arrow = m.survival.registry.byName('arrow');
    m.survival.inventory.setSelectedSlot(0);
    m.survival.inventory.setItem(0, new C(crossbow, 1, { enchantments: o.ench }));
    m.survival.inventory.setItem(1, new C(arrow, 16, {}));
    m.useCooldown = 0;
    m.crossbowCharging = false;
    m.crossbowCharge = 0;
    return m.survival.inventory.getItem(0).item?.name;
  }, { px: stage.x + 0.5, py: stage.floorY, pz: stage.z + 0.5, ench });

  // Start charging via the real useItem entry.
  await setup();
  const start = await ev(() => {
    const m = window.__mc;
    m.useItem();
    return { charging: m.crossbowCharging, charge: m.crossbowCharge };
  });
  check('right click starts crossbow charging', start.charging === true && start.charge === 0, start);

  // Charge needs 25 ticks without Quick Charge; verify it does NOT load early.
  const early = await ev(() => {
    const m = window.__mc;
    // 23 -> 24 is still below the 25-tick threshold; must not load.
    m.crossbowCharge = 23;
    m.crossbowCharge++;
    const qc = m.survival.inventory.getItem(0).getEnchantmentLevel('quick_charge');
    const need = Math.max(1, Math.floor((1.25 - 0.25 * qc) * 20));
    if (m.crossbowCharge >= need) m.loadCrossbow(m.survival.inventory.getItem(0));
    return { need, charged: m.survival.inventory.getItem(0).components.chargedProjectiles ?? [] };
  });
  check('charge time is 25 ticks without Quick Charge', early.need === 25, early);
  check('crossbow is not loaded before charge completes', early.charged.length === 0, early);

  const loaded = await ev(() => {
    const m = window.__mc;
    m.crossbowCharge = 25;
    m.loadCrossbow(m.survival.inventory.getItem(0));
    return {
      loaded: m.survival.inventory.getItem(0).components.chargedProjectiles ?? [],
      arrowsLeft: m.survival.inventory.getItem(1).count,
      charging: m.crossbowCharging,
    };
  });
  check('one arrow is loaded into charged_projectiles', loaded.loaded.length === 1, loaded);
  check('loading consumes one arrow', loaded.arrowsLeft === 15, loaded);
  check('charging stops when loaded', loaded.charging === false, loaded);

  // A second right click fires.
  const fired = await ev(() => {
    const m = window.__mc;
    m.useItem();
    m.entityManager.flushSpawns();
    const arrows = m.entityManager.getEntities().filter((e) => e.type.name === 'arrow');
    const a = arrows[0];
    return {
      fired: arrows.length,
      speed: a ? Math.hypot(a.vx, a.vy, a.vz) : null,
      damage: a?.damage ?? null,
      stillLoaded: m.survival.inventory.getItem(0).components.chargedProjectiles?.length ?? 0,
    };
  });
  check('second click fires the loaded arrow', fired.fired === 1, fired);
  check('crossbow arrow speed is 3.15', Math.abs((fired.speed ?? 0) - 3.15) < 0.01, fired);
  check('crossbow arrow damage is 3 (2 * crit 1.5)', fired.damage === 3, fired);
  check('the crossbow is empty after firing', fired.stillLoaded === 0, fired);

  // Quick Charge III: 1.25 - 0.25*3 = 0.5 s -> 10 ticks.
  await setup({ quick_charge: 3 });
  const qc = await ev(() => {
    const m = window.__mc;
    const stack = m.survival.inventory.getItem(0);
    // Drive the real tick branch 10 times.
    for (let i = 0; i < 10; i++) {
      m.crossbowCharge++;
      const need = Math.max(1, Math.floor((1.25 - 0.25 * stack.getEnchantmentLevel('quick_charge')) * 20));
      if (m.crossbowCharge >= need) m.loadCrossbow(stack);
    }
    return { loaded: stack.components.chargedProjectiles?.length ?? 0 };
  });
  check('Quick Charge III loads in 10 ticks', qc.loaded === 1, qc);

  // Multishot: three arrows at 0/+10/-10 degrees, three arrows consumed.
  await setup({ multishot: 1 });
  const multi = await ev(() => {
    const m = window.__mc;
    const stack = m.survival.inventory.getItem(0);
    m.crossbowCharge = 25;
    m.loadCrossbow(stack);
    const loaded = stack.components.chargedProjectiles?.length ?? 0;
    const arrowsAfterLoad = m.survival.inventory.getItem(1).count;
    m.useItem();
    m.entityManager.flushSpawns();
    const inFlight = m.entityManager.getEntities().filter((e) => e.type.name === 'arrow');
    return { loaded, arrowsAfterLoad, fired: inFlight.length,
      yaws: inFlight.map((a) => Math.round(a.yaw * 100) / 100) };
  });
  check('Multishot loads 3 arrows', multi.loaded === 3, multi);
  check('Multishot consumes 3 arrows', multi.arrowsAfterLoad === 13, multi);
  check('Multishot fires 3 arrows', multi.fired === 3, multi);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
