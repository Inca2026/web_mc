// node scripts/test-avatar.mjs — camera, skin UI, PNG validation and GPU integration.
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import assert from 'node:assert/strict';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, capture, savePng, readPng, waitTicks, diffPng } from './lib/stage.mjs';
const browser = await chromium.launch(launchOptions());
const page = await browser.newPage({ viewport: { width: 1080, height: 720 } });
const errors = [];
page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
page.on('console', m => { if (m.type() === 'error' && /shader|webgl/i.test(m.text())) errors.push(m.text()); });
const ev = (f, a) => page.evaluate(f, a);
const ready = () => page.waitForFunction(() => window.__mc?.running, null, { timeout: 60000 });
const shot = async name => {
  await page.waitForTimeout(240);
  const image = await capture(page); savePng(image, `shots/avatar/${name}.png`); return image;
};
const check = (value, label, detail = '') => { console.log(value ? 'PASS' : 'FAIL', label, detail); assert.ok(value, label); };
const state = () => ev(() => {
  const m = window.__mc, p = m.player, c = m.renderer.prevCameraForJitter;
  return { view: m.perspective, distance: Math.hypot(c.x - p.pos.x, c.y - p.eyeY, c.z - p.pos.z),
    yaw: c.yaw, pitch: c.pitch, z: c.z - p.pos.z, aim: [p.yaw, p.pitch], gl: m.renderer.post.stats.lastGlError };
});
const cycle = async () => { await page.keyboard.press('F5'); await waitTicks(page, 4); return state(); };
const click = async text => {
  const point = await ev(label => {
    const m = window.__mc, b = m.screens.current.children.find(c => String(c.message).includes(label));
    if (!b) throw Error(m.screens.current.children.map(c => c.message).join('|'));
    return [(b.x + b.width / 2) * m.guiScale, (b.y + b.height / 2) * m.guiScale];
  }, text);
  await page.mouse.click(...point);
};
const upload = async buffer => {
  const chooser = page.waitForEvent('filechooser', { timeout: 5000 });
  await click('PNG');
  await (await chooser).setFiles({ name: 'skin.png', mimeType: 'image/png', buffer });
  await page.waitForTimeout(300);
};
try {
  await page.goto('http://127.0.0.1:5174/?play&perf=0', { waitUntil: 'domcontentloaded' });
  await ready();
  const s = await prepareStage(page, { y: 240, radius: 12, time: 6000, camera: { y: 240, yaw: 0, pitch: 0, fov: 70 } });
  await ev(() => { const m = window.__mc; m.setShaders(true); m.renderer.swayEnabled = false; m.renderer.cloudShadowWind = 0; });
  await waitTicks(page, 12);
  const first = await shot('first');
  let c = await cycle();
  check(c.view === 'back' && Math.abs(c.z + 4) < 0.01, 'rear camera', c);
  const back = await shot('back');
  c = await cycle();
  check(c.view === 'front' && c.yaw === 180 && Math.abs(c.z - 4) < 0.01, 'front camera', c);
  const front = await shot('front');
  check(await ev(() => window.__mc.heldItemRenderer.lastHeldCount > 0), 'held grass block');
  check(diffPng(front, back).changed > 2000 && diffPng(front, first).changed > 2000, 'different frames');
  await ev(() => { const m = window.__mc; m.player.pitch = 17; m.player.yaw = 90; });
  await waitTicks(page, 4); c = await state();
  check(c.yaw === 270 && c.pitch === -17 && c.aim.join() === '90,17', 'front view does not rotate player', c);
  await ev(() => { const m = window.__mc; m.player.pitch = m.player.yaw = 0; });
  c = await cycle(); check(c.view === 'first' && c.distance < 0.01, 'return to first person');
  await ev(s => {
    const m = window.__mc;
    for(let y = 0; y < 4; y++) m.level.setBlockState(s.x, s.floorY + y, s.z + 2, m.mc.stateOf('stone'));
  }, s);
  c = await cycle(); check(c.distance > 1 && c.distance < 1.5, 'wall shortens camera', c);
  await ev(s => {
    const m = window.__mc;
    for(let y = 0; y < 4; y++) m.level.setBlockState(s.x, s.floorY + y, s.z + 2, 0);
  }, s);
  await waitTicks(page, 4);
  check((await state()).distance > 3.99, 'distance restored when clear');
  await cycle();
  await ev(() => window.__mc.screens.open('options'));
  await shot('options');
  await click('皮肤');
  await shot('skin');
  await click('Steve');
  await shot('alex');
  check(await ev(() => window.__mc.skin.current.slim), 'slim preset');
  await page.keyboard.press('ArrowRight');
  await shot('turned');
  await page.keyboard.press('ArrowLeft');
  await click('手臂');
  const png = new PNG({ width: 64, height: 64 });
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const body = y < 16 ? x < 32 : y < 32 || (y >= 48 && x >= 16 && x < 48);
    const hat = x >= 40 && x < 48 && y >= 8 && y < 12;
    const shirt = x >= 20 && x < 28 && y >= 36 && y <= 45;
    const sleeve = x >= 44 && x < 48 && y >= 36 && y < 46;
    if (body || hat || shirt || sleeve) png.data.set(body ? [0,210,225,255] : [250,0,166,255], (64*y+x)*4);
  }
  await upload(PNG.sync.write(png));
  const custom = await shot('custom');
  const pink = image => {
    const { data } = readPng(image); let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 80 && data[i+1] < 50 && data[i+2] > 50) n++;
    return n;
  };
  check(pink(custom) > 500, 'uploaded outer layer in UI', pink(custom));
  await click('外套'); const noJacket = await shot('no-jacket');
  check(pink(noJacket) < pink(custom) - 300, 'jacket toggles independently', pink(noJacket));
  await click('外套');
  await upload(Buffer.from('not a PNG'));
  check(await ev(() => window.__mc.skin.current.name === 'custom' && !!window.__mc.screens.current.status), 'invalid upload keeps skin');
  await page.keyboard.press('Escape'); await ev(() => window.__mc.screens.close());
  await waitTicks(page, 7);
  const world = await shot('custom-world');
  check(pink(world) > 300, 'same skin on world player', pink(world));
  await ev(async () => {
    const m = window.__mc;
    const { ItemStack } = await import('/src/vanilla/world/item/ItemStack.ts');
    m.survival.inventory.setItem(39, new ItemStack(m.survival.registry.byName('iron_helmet'), 1));
    m.player.flying = false;
  });
  await page.keyboard.down('ShiftLeft'); await waitTicks(page, 5);
  const armor = await shot('custom-crouch');
  check(await ev(() => window.__mc.player.sneaking) && diffPng(world, armor).changed > 1000, 'crouch and armor render');
  await page.keyboard.up('ShiftLeft');
  await ev(() => { const m = window.__mc; m.setShaders(false); m.screens.open('inventory'); });
  check(pink(await shot('custom-inventory')) > 100, 'inventory preview');
  await ev(() => { const m = window.__mc; m.screens.close(); m.handRenderer.debugHeldItem = ''; });
  await cycle(); const arm = await shot('custom-arm');
  check(pink(arm) > 100, 'custom sleeve visible on first-person arm', pink(arm));
  check(await ev(() => window.__mc.handRenderer.armMesh.count > 72), 'extruded right sleeve');
  check(!errors.length && (await state()).gl === 0, 'no WebGL errors', errors);
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  check(await ev(() => window.__mc.skin.current.name === 'custom' && !window.__mc.skin.current.slim), 'local skin restored');
  await ev(() => window.__mc.screens.open('skin'));
  await upload(PNG.sync.write(new PNG({width: 64, height: 32})));
  check(await ev(() => !window.__mc.screens.current.status && window.__mc.skin.current.name === 'custom'), 'legacy import');
  await click('恢复默认');
  await page.waitForFunction(() => window.__mc.skin.current.name === 'steve');
  check(errors.length === 0, 'restore default', errors);
} finally { await browser.close(); }
