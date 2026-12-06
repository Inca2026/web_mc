// Browser regression for A9 experience-orb pickup (GAP-AUDIT A9).
//
// Root cause: the old tick applied ground friction (0.6) BEFORE the follow
// attraction, so a landed orb 7 blocks away had its tiny attraction eaten each
// tick and froze forever (reproduced: pos 260.54,240,-107.89, vel 0, age 153).
// Java ExperienceOrb.java:105-143 does gravity -> followNearbyPlayer -> move
// -> friction; this test pins that order by checking a landed orb reaches the
// player and is picked up.
//
//   node scripts/test-xp-orb.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, waitTicks } from './lib/stage.mjs';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const base = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5174';

const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 1100, height: 700 } })).newPage();
page.on('pageerror', (e) => console.log('PAGEERR', String(e).slice(0, 400)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
};

try {
  await page.goto(`${base}/?play&perf=0`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__mc?.running === true, null, { timeout: 120000 });
  await new Promise(r => setTimeout(r, 1500));
  const stage = await prepareStage(page, { radius: 12, floor: 'stone', time: 6000 });
  check('stage is built above the world', stage.floorY > 100, stage.floorY);

  // Place the orb on the ground 7 blocks away (inside the 8-block acquisition
  // range, outside the 1.5-block pickup radius), with zero velocity.
  const placed = await ev((s) => {
    const m = window.__mc;
    const p = m.player;
    p.pos.x = s.x + 0.5; p.pos.y = s.floorY; p.pos.z = s.z + 0.5;
    p.prevPos.x = p.pos.x; p.prevPos.y = p.pos.y; p.prevPos.z = p.pos.z;
    const O = m.entityManager.getEntities().find(e => e.type.name === 'experience_orb')?.constructor;
    // Spawn through the registry path used by the game.
    const orb = m.entityManager.spawn('experience_orb', p.pos.x, p.pos.y + 0.2, p.pos.z + 7);
    if (orb) { orb.value = 10; orb.vx = orb.vy = orb.vz = 0; }
    return { spawned: !!orb, name: orb?.getTypeName?.() ?? null };
  }, stage);
  check('XP orb spawned 7 blocks away', placed.spawned === true, placed);

  await waitTicks(page, 150);
  const after = await ev(() => {
    const m = window.__mc;
    const p = m.player.pos;
    const orbs = m.entityManager.getEntities().filter(e => e.type.name === 'experience_orb' && !e.isRemoved());
    return {
      count: orbs.length,
      detail: orbs.map(o => ({
        dist: Math.round(Math.sqrt(o.distanceToSqr(p.x, p.y, p.z)) * 100) / 100,
        age: o.age, vel: [o.vx, o.vy, o.vz].map(n => Math.round(n * 1000) / 1000),
      })),
    };
  });
  check('a landed orb is attracted back and picked up', after.count === 0, after);

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally { await browser.close(); }
