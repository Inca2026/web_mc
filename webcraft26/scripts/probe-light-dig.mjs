// Probe: the sky-light fixes must reach the RENDERED frame, not only the stored values
// (test-light-dig.mts covers the data layer).
//
//  1. A stone mass with a shaft open to the sky and a 3-high side tunnel. With the tunnel cells
//     still solid the frame is dark; after digging it the frame must be lit, and it must get
//     darker with distance from the shaft (sky light 14, 13, 12 ... per block).
//  2. A 3-deep water pool: digging one floor block must not flash the frame brighter (the old
//     column re-seed gave the new cell a fresh 15 and lifted the water around it).
//
//   node scripts/probe-light-dig.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, frameCamera, waitTicks, capture, readPng, savePng } from './lib/stage.mjs';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const base = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5174';

const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 900, height: 640 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, arg) => page.evaluate(fn, arg);
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
};
const CLIP = { x: 250, y: 160, width: 400, height: 300 };
function meanLuma(buffer) {
  const png = readPng(buffer);
  let sum = 0;
  let n = 0;
  for (let y = 0; y < CLIP.height; y++) {
    for (let x = 0; x < CLIP.width; x++) {
      const i = (y * png.width + x) * 4;
      sum += 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
      n++;
    }
  }
  return sum / n;
}
const settle = async (ticks = 8, ms = 400) => {
  await waitTicks(page, ticks);
  await sleep(ms);
};
const lumaAt = async (pose, path) => {
  await frameCamera(page, pose);
  await settle();
  const png = await capture(page, CLIP);
  if (path) savePng(png, path);
  return meanLuma(png);
};

try {
  await page.goto(`${base}/?play&perf=0`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__mc?.running === true, null, { timeout: 120000 });
  await sleep(1200);
  const stage = await prepareStage(page, { y: 240, radius: 12, floor: 'stone', time: 6000 });
  await ev(() => {
    const m = window.__mc;
    // Vanilla lightmap only: the rendered brightness then follows the stored light level directly.
    m.setShaders(false);
    m.renderer.swayEnabled = false;
  });

  // ---- 1. stone mass, shaft, tunnel -----------------------------------------------------
  // The mass spans dx -5..8 so the 6-long tunnel (dx 1..6) stays inside it: a tunnel end that
  // pokes out of the mass would read open sky and break the distance check.
  await ev((s) => {
    const m = window.__mc;
    const stone = m.mc.stateOf('stone');
    for (let dy = 0; dy <= 8; dy++) {
      for (let dx = -5; dx <= 8; dx++) {
        for (let dz = -5; dz <= 5; dz++) m.level.setBlockState(s.x + dx, s.floorY + dy, s.z + dz, stone);
      }
    }
    m.level.flush?.();
  }, stage);
  await settle(8, 500);

  // Tunnel pose: feet just above the platform, eye inside the 3-high tunnel, looking down +x.
  const pose = (d) => ({ x: stage.x + d + 0.5, y: stage.floorY + 0.2, z: stage.z + 0.5, yaw: 90, pitch: 0 });
  const solid = await lumaAt(pose(3), 'shots/light-dig/tunnel-solid.png');

  await ev((s) => {
    const m = window.__mc;
    for (let y = s.floorY + 8; y >= s.floorY; y--) m.level.setBlockState(s.x, y, s.z, 0);
    for (let dx = 1; dx <= 6; dx++) {
      for (let dy = 0; dy <= 2; dy++) m.level.setBlockState(s.x + dx, s.floorY + dy, s.z, 0);
    }
    m.level.flush?.();
  }, stage);
  await settle(8, 500);

  const l1 = await lumaAt(pose(1), 'shots/light-dig/tunnel-d1.png');
  const l3 = await lumaAt(pose(3), 'shots/light-dig/tunnel-d3.png');
  const l5 = await lumaAt(pose(5), 'shots/light-dig/tunnel-d5.png');
  check('tunnel is lit once dug (brighter than the solid reference)', l3 > solid + 8,
    { solid: +solid.toFixed(2), d3: +l3.toFixed(2) });
  check('tunnel gets darker with distance from the shaft', l1 > l3 + 3 && l3 > l5 + 3,
    { d1: +l1.toFixed(2), d3: +l3.toFixed(2), d5: +l5.toFixed(2) });

  // ---- 2. water pool: digging a floor block must not flash the frame ----------------------
  await ev((s) => {
    const m = window.__mc;
    const water = m.mc.stateOf('water');
    const stone = m.mc.stateOf('stone');
    for (let dx = -11; dx <= -7; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 1; dy <= 3; dy++) m.level.setBlockState(s.x + dx, s.floorY - dy, s.z + dz, water);
        m.level.setBlockState(s.x + dx, s.floorY - 4, s.z + dz, stone);
        m.level.setBlockState(s.x + dx, s.floorY - 5, s.z + dz, stone);
      }
    }
    m.level.flush?.();
  }, stage);
  await settle(8, 500);
  const waterPose = { x: stage.x - 9 + 0.5, y: stage.floorY - 2.8, z: stage.z + 0.5, yaw: 180, pitch: 70 };
  const before = await lumaAt(waterPose, 'shots/light-dig/water-before.png');
  const dug = await ev((s) => {
    const m = window.__mc;
    m.level.setBlockState(s.x - 9, s.floorY - 4, s.z, 0);
    m.level.flush?.();
    return {
      dug: m.level.getSkyLight(s.x - 9, s.floorY - 4, s.z),
      above: m.level.getSkyLight(s.x - 9, s.floorY - 3, s.z),
    };
  }, stage);
  const after = await lumaAt(waterPose, 'shots/light-dig/water-after.png');
  check('digging under water does not flash the frame brighter', after <= before * 1.15,
    { before: +before.toFixed(2), after: +after.toFixed(2), ...dug });

  check('no page errors', errors.length === 0, errors.slice(0, 3));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close();
  if (failed > 0) process.exitCode = 1;
}
