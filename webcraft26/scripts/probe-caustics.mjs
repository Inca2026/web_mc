// Probe: C4 water caustics (Complementary Reimagined r5.9.3 program/shadow.glsl:114-142,
// WATER_CAUSTIC_STYLE 3) on a controlled stage: a platform with a 12x12 pool, two source-water
// blocks deep, clock frozen (renderer.waveTimeOverride) so two captures are comparable.
//
//   * no page / shader errors, no GL error;
//   * a dry view (platform only, no water above any fragment) is pixel-identical with caustics on
//     and off, in the normal render and in the uDebug 21 multiplier view;
//   * from inside the pool uDebug 21 changes on nearly every pixel (the pack chain replaces the
//     multiplier), and the normal render changes with it (A/B renderer.causticsEnabled);
//   * the pattern animates with frameTimeCounter (waveTimeOverride 0 vs 5);
//   * two captures 4 ticks apart with the clock frozen are identical, so the diffs above are
//     not frame noise.
//
//   node scripts/probe-caustics.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, frameCamera, capture, readPng, savePng, waitTicks, diffPng } from './lib/stage.mjs';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const base = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5174';

const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
page.on('console', (msg) => {
  if (msg.type() === 'error' && /shader|webgl|program|caustic/i.test(msg.text())) {
    errors.push(msg.text().slice(0, 400));
  }
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, arg) => page.evaluate(fn, arg);
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
};
const shot = async (path) => {
  const png = await capture(page);
  savePng(png, path);
  return readPng(png);
};
const changed = (a, b, threshold = 8) => {
  const d = diffPng(a, b, threshold);
  return { changed: d.changed, total: a.width * a.height, ratio: d.changed / (a.width * a.height) };
};
/** Settle a few frames after a state change so the capture shows the new state. */
const settle = async (ticks = 4, ms = 300) => {
  await waitTicks(page, ticks);
  await sleep(ms);
};

try {
  await page.goto(`${base}/?play&perf=0`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__mc?.running === true, null, { timeout: 120000 });
  await sleep(1200);

  await ev(() => {
    const m = window.__mc;
    m.renderer.shadersEnabled = true;
    m.renderer.post.setQuality('high');
    m.renderer.swayEnabled = false;
    // Cloud drift and cloud shadows would move between captures; neither is under test here.
    m.renderer.post.cloudsStrength = 0;
    m.renderer.cloudShadowsEnabled = false;
    m.renderer.cloudShadowWind = 0;
    // frameTimeCounter: drives both the caustic wind and the water waves.
    m.renderer.waveTimeOverride = 0;
  });

  const stage = await prepareStage(page, {
    y: 240,
    radius: 16,
    water: { dx: -6, dz: -6, w: 12, d: 12 },
    camera: { yaw: 180, pitch: 55 },
  });
  // prepareStage's pool is one block deep; make it two so the floor sits well below the surface.
  await ev((s) => {
    const m = window.__mc;
    const water = m.mc.stateOf('water');
    const floor = m.mc.stateOf('smooth_stone');
    for (let dx = -6; dx < 6; dx++) {
      for (let dz = -6; dz < 6; dz++) {
        m.level.setBlockState(s.x + dx, s.floorY - 2, s.z + dz, water);
        m.level.setBlockState(s.x + dx, s.floorY - 3, s.z + dz, floor);
      }
    }
  }, stage);
  // Chunks keep streaming in the background, so the rebuild queue rarely reaches 0. The stage
  // sections are the nearest ones and are meshed first, so a bounded wait is enough.
  try {
    await page.waitForFunction(() => window.__mc.renderer.pendingRebuilds === 0, null, { timeout: 15000 });
  } catch {
    console.log(`rebuild backlog still ${await ev(() => window.__mc.renderer.pendingRebuilds)} after 15 s`);
  }
  await waitTicks(page, 10);
  await sleep(700);

  const info = await ev(() => {
    const m = window.__mc;
    return {
      glError: m.renderer.post.stats.lastGlError,
      caustics: m.renderer.causticsEnabled,
      rect: m.renderer.caustics.rect,
    };
  });
  check('caustics on by default, no GL error', info.caustics === true && info.glError === 0, info);

  // ---- dry view: straight down at the platform, no water above any fragment ----------------
  // The pool ends at x = stage.x + 6 and the platform at stage.x + 16; from 11 blocks out with a
  // ~3.1-block half-width at this height neither the pool nor the void beyond the platform is in
  // frame (a pool sliver would bleed into the hand through bloom).
  await frameCamera(page, { x: stage.x + 11, y: stage.floorY + 1.2, z: stage.z + 0.5, yaw: 0, pitch: 88 });
  await settle(10, 800);
  const dryOn = await shot('shots/c4/caustics-dry-on.png');
  await ev(() => { window.__mc.renderer.debugMode = 21; });
  await settle();
  const dryDebugOn = await shot('shots/c4/caustics-dry-debug21-on.png');
  await ev(() => { window.__mc.renderer.causticsEnabled = false; });
  await settle();
  const dryDebugOff = await shot('shots/c4/caustics-dry-debug21-off.png');
  await ev(() => { window.__mc.renderer.debugMode = 0; });
  await settle(6, 400);
  const dryOff = await shot('shots/c4/caustics-dry-off.png');
  await ev(() => { window.__mc.renderer.causticsEnabled = true; });
  await settle(6, 400);
  const dryOn2 = await shot('shots/c4/caustics-dry-on-again.png');
  const dryDiff = changed(dryOn, dryOff);
  check('dry view: caustics on/off are pixel-identical', dryDiff.changed === 0, dryDiff);
  const dryStable = changed(dryOn, dryOn2);
  check('dry view: on -> off -> on returns to the same frame (control for temporal residue)',
    dryStable.changed === 0, dryStable);
  const dryDebug = changed(dryDebugOn, dryDebugOff);
  check('dry view: uDebug 21 unchanged (no fragment under water)', dryDebug.changed === 0, dryDebug);

  // ---- inside the pool -------------------------------------------------------------------
  await frameCamera(page, { x: stage.x + 0.5, y: stage.floorY - 2 + 0.05, z: stage.z + 0.5, yaw: 180, pitch: 55 });
  await settle(6, 500);

  await ev(() => { window.__mc.renderer.debugMode = 21; });
  await settle();
  const poolDebugOn = await shot('shots/c4/caustics-pool-debug21-on.png');
  await ev(() => { window.__mc.renderer.causticsEnabled = false; });
  await settle();
  const poolDebugOff = await shot('shots/c4/caustics-pool-debug21-off.png');
  await ev(() => { window.__mc.renderer.debugMode = 0; window.__mc.renderer.causticsEnabled = true; });
  const poolDebug = changed(poolDebugOn, poolDebugOff);
  check('pool view: uDebug 21 takes the pack chain on the underwater terrain', poolDebug.ratio > 0.85, poolDebug);

  await settle();
  const poolOnA = await shot('shots/c4/caustics-pool-on.png');
  await settle();
  const poolOnB = await shot('shots/c4/caustics-pool-on-later.png');
  const stable = changed(poolOnA, poolOnB);
  check('pool view: frozen clock -> two captures identical (diffs are not frame noise)',
    stable.changed === 0, stable);

  await ev(() => { window.__mc.renderer.causticsEnabled = false; });
  await settle();
  const poolOff = await shot('shots/c4/caustics-pool-off.png');
  const onOff = changed(poolOnA, poolOff);
  check('pool view: caustics change the lit underwater terrain', onOff.ratio > 0.3, onOff);

  await ev(() => { window.__mc.renderer.causticsEnabled = true; window.__mc.renderer.waveTimeOverride = 5; });
  await settle();
  const poolT5 = await shot('shots/c4/caustics-pool-on-t5.png');
  const anim = changed(poolOnA, poolT5);
  check('pool view: the pattern animates with frameTimeCounter', anim.ratio > 0.3, anim);
  await ev(() => { window.__mc.renderer.waveTimeOverride = 0; });

  // ---- from above, for the record ---------------------------------------------------------
  await frameCamera(page, { x: stage.x + 0.5, y: stage.floorY + 0.05, z: stage.z + 4.5, yaw: 180, pitch: 35 });
  await settle(6, 400);
  await shot('shots/c4/caustics-above-on.png');
  await ev(() => { window.__mc.renderer.causticsEnabled = false; });
  await settle();
  await shot('shots/c4/caustics-above-off.png');
  await ev(() => { window.__mc.renderer.causticsEnabled = true; });

  check('no shader/page errors', errors.length === 0, errors.slice(0, 3));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close();
  if (failed > 0) process.exitCode = 1;
}
