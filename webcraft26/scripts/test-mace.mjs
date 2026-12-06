// Browser regression test for A10 mace smash attacks (GAP-AUDIT A10).
// Horizon horizon-client/src/game/items/mace.rs:101-124:
//   canSmash: fall > 1.5 && !flying
//   bonus: fall<=3 -> 4*fall; <=8 -> 12+2*(fall-3); else 22+fall-8
//   Density (smash_damage_per_fallen_block) adds level*fall.
//
//   node scripts/test-mace.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage } from './lib/stage.mjs';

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

  // One synchronous swing, mirroring test-combat.mjs's harness so no game tick
  // moves the target between aiming and damage.
  const swing = (opts) => ev((o) => {
    const m = window.__mc;
    const p = m.player;
    for (const e of m.entityManager.getEntities()) e.remove();
    m.survival.gamemode = 'survival';
    m.options.gamemode = 'survival';
    p.flying = false;
    p.sneaking = false;
    p.sprinting = false;
    p.pos.x = o.px; p.pos.y = o.py; p.pos.z = o.pz;
    p.prevPos.x = o.px; p.prevPos.y = o.py; p.prevPos.z = o.pz;
    p.yaw = 0; p.pitch = 0;
    p.vel = new p.pos.constructor(0, 0, 0);
    p.onGround = o.onGround !== false;
    p.fallDistance = o.fallDistance ?? 0;

    m.survival.inventory.setSelectedSlot(0);
    const C = m.survival.inventory.getItem(0).constructor;
    const def = m.survival.registry.byName('mace');
    const comps = { ...(o.enchant ? { enchantments: { ...o.enchant } } : {}) };
    m.survival.inventory.setItem(0, new C(def, 1, comps));
    m.player.attackStrengthTicker = 40;
    m.attackCooldown = 0;
    m.useCooldown = 0;

    const zed = m.entityManager.spawn('zombie', o.px, o.py, o.pz + 2);
    for (let i = 0; i < zed.equipment.length; i++) zed.equipment[i] = null;
    zed.activeEffects.clear();
    zed.hurtTime = 0;
    const health = zed.health;
    m.attack();
    return { damage: health - zed.health, smashFlag: m.maceSmashLanded };
  }, { px: stage.x + 0.5, py: stage.floorY, pz: stage.z + 0.5, ...opts });

  // Base mace damage is 6; a non-smash hit at full charge stays at 6.
  const normal = await swing({ fallDistance: 0, onGround: true });
  check('grounded mace hit deals base 6 (no smash)', Math.abs(normal.damage - 6) < 0.01, normal);

  // fall 2: bonus = 4*2 = 8 -> 6 + 8 = 14.
  const f2 = await swing({ fallDistance: 2, onGround: false });
  check('fall 2 smash deals 6 + 8 = 14', Math.abs(f2.damage - 14) < 0.01, f2);
  check('a smash hit sets the fall-damage cancel flag', f2.smashFlag === true, f2);

  // fall 5: bonus = 12 + 2*(5-3) = 16 -> 22.
  const f5 = await swing({ fallDistance: 5, onGround: false });
  check('fall 5 smash deals 6 + 16 = 22', Math.abs(f5.damage - 22) < 0.01, f5);

  // fall 10: bonus = 22 + 10 - 8 = 24 -> 30.
  const f10 = await swing({ fallDistance: 10, onGround: false });
  check('fall 10 smash deals 6 + 24 = 30', Math.abs(f10.damage - 30) < 0.01, f10);

  // Density III: +3*fall = 15 on top of the fall-5 bonus 16 -> 6+16+15 = 37.
  const dense = await swing({ fallDistance: 5, onGround: false, enchant: { density: 3 } });
  check('Density III adds 15 (3*5) to a fall-5 smash', Math.abs(dense.damage - 37) < 0.01, dense);

  // Falling while flying must not smash (Horizon can_smash's !fall_flying).
  const flying = await ev((s) => {
    const m = window.__mc;
    const p = m.player;
    for (const e of m.entityManager.getEntities()) e.remove();
    m.maceSmashLanded = false;
    p.flying = true;
    p.fallDistance = 5;
    const zed = m.entityManager.spawn('zombie', p.pos.x, p.pos.y, p.pos.z + 2);
    for (let i = 0; i < zed.equipment.length; i++) zed.equipment[i] = null;
    const before = zed.health;
    m.attack();
    const damage = before - zed.health;
    p.flying = false;
    return { flag: m.maceSmashLanded, damage };
  }, { px: stage.x + 0.5, py: stage.floorY, pz: stage.z + 0.5 });
  check('flying does not trigger a smash', flying.flag === false, flying);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
