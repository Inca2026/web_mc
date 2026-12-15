// Reproducible shoreline for inspecting the combined passes. Coordinates relative to prepareStage.
// node scripts/probe-reimagined.mjs
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, waitTicks, capture, savePng, readPng } from './lib/stage.mjs';
import assert from 'node:assert/strict';
const browser = await chromium.launch(launchOptions());
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 700 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && /shader|webgl/i.test(m.text())) errors.push(m.text()); });
  await page.goto('http://127.0.0.1:5174/?play&perf=0', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__mc?.running, null, { timeout: 90000 });
  const stage = await prepareStage(page, { y: 132, radius: 26, clear: 11, floor: 'grass_block',
    water: { dx: -15, dz: -19, w: 23, d: 39 }, camera: { yaw: -90, pitch: 3, fov: 74 } });
  await page.evaluate(s => {
    const { player: p, renderer: r, level, mc } = window.__mc;
    p.pos.x = p.prevPos.x = s.x + 6.5;
    p.pos.z = p.prevPos.z = s.z + 0.5;
    p.pos.y = p.prevPos.y = s.floorY + 0.35;
    r.swayEnabled = false; r.waveTimeOverride = 1; r.cloudShadowWind = 0;
    r.shadersEnabled = true; r.post.setQuality('high');
    const set = (x, y, z, name) => level.setBlockState(s.x+x, s.floorY+y, s.z+z, mc.stateOf(name));
    for (let z = -24; z <= 24; z++) {
      const bank = -15 + Math.round(2 * Math.sin(z * 0.55));
      for (let x = -25; x <= bank; x++) {
        const h = Math.floor((bank-x) * (0.45 + Math.sin(z * 0.32) * 0.23));
        for (let y = -1; y <= h; y++) set(x,y,z,y === h ? 'grass_block' : 'dirt');
      }
      if ((z+24)%5) continue;
      const height = 6 + (z+24)%4;
      for (let y = 1; y < height; y++) set(bank-1,y,z,'oak_log');
      for (let y = height-2; y <= height+1; y++) {
        const w = y < height ? 2 : 1;
        for (let dx=-w; dx<=w; dx++) for (let dz=-w; dz<=w; dz++) {
          if ((dx || dz || y >= height) && dx*dx+dz*dz <= w*w+1) set(bank-1+dx,y,z+dz,'oak_leaves');
        }
      }
    }
    for (const z of [-11, 9]) {
      for (let y=-1; y<=2; y++) set(-12,y,z,'oak_log');
      set(-12,3,z,'glowstone');
    }
  }, stage);
  console.log('shore', stage.x, stage.floorY, stage.z);
  await waitTicks(page, 16);
  for (const [name,time,pitch] of [['off',6000,3], ['day',6000,3], ['dusk',11000,3], ['night',18000,3], ['sky',18000,-46], ['cloud',6000,-33]]) {
    await page.evaluate(([n,t,a]) => {
      const m = window.__mc;
      m.level.time = t; m.player.pitch = a; m.setShaders(n !== 'off');
    }, [name,time,pitch]);
    await waitTicks(page, 12);
    const shot = await capture(page);
    savePng(shot, `shots/reimagined/${name}.png`);
    const { data, width, height } = readPng(shot);
    // Measure the reflection itself in the final image. The left lamp is at (-12,3,-11);
    // its warm mirror image must stand out from the adjacent cool water at midnight.
    if (name === 'night') {
      const warmPixels = (x) => {
        let count = 0;
        for (let j = 469; j < 532; ++j) for (let i = x; i < x + 44; ++i) {
          const p = 4 * (j * width + i);
          if (data[p] > data[p + 2]) ++count;
        }
        return count;
      };
      const lamp = warmPixels(308), adjacent = warmPixels(371);
      console.log('reflected lamp', { lamp, adjacent });
      assert.ok(lamp > adjacent + 44, 'missing warm reflection below the left lamp');
    }
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i + 1];
    const green = sum / (width * height);
    const stats = await page.evaluate(() => window.__mc.renderer.post.stats);
    console.log(name, green.toFixed(2), stats.clouds, stats.volumetric, stats.lastGlError);
    assert.ok(green > 0 && green < 255 && !stats.lastGlError);
    assert.equal(stats.clouds, name !== 'off');
    assert.equal(stats.volumetric, name !== 'off');
  }
  // Fixed held grass block, unoccluded sky behind it: shafts should change the sky,
  // not paint patches from the pre-hand world depth onto the near face of the block.
  await page.evaluate(() => {
    const m = window.__mc;
    m.player.pitch = -70;
    m.renderer.post.taaOff = true;
    m.renderer.post.volumetricStrength = 1;
  });
  // HandRenderer.tick damps pitch by half each tick. Wait for the held texture
  // itself to stop moving before comparing identical pixels across the A/B.
  await page.waitForFunction(() => {
    const m = window.__mc;
    return Math.abs(m.handRenderer.oXBob - m.player.pitch) < 0.0001;
  }, null, { timeout: 10000 });
  const on = readPng(await capture(page));
  savePng(on, 'shots/reimagined/hand-on.png');
  await page.evaluate(() => { window.__mc.renderer.post.volumetricStrength = 0; });
  await waitTicks(page, 6);
  const off = readPng(await capture(page));
  savePng(off, 'shots/reimagined/hand-off.png');
  function delta(x, y) {
    let energy = 0;
    for (let j = y; j < y + 50; ++j) for (let i = x; i < x + 100; ++i) {
      const p = 4 * (j * on.width + i) + 1;
      energy += Math.abs(on.data[p] - off.data[p]);
    }
    return energy / 5000;
  }
  const hand = delta(900, 580), sky = delta(450, 150);
  console.log('shaft delta', { hand, sky });
  assert.ok(sky > 1 && hand < 1, 'shafts must be occluded by the hand');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
