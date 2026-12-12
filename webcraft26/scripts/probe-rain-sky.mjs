// Probe: rain / thunder must darken the SKY, not only the ground (user report 2026-12-06).
//
// Noon: clear / rain / thunder, each with a sky view (looking up) and a ground view (looking
// down). Night: clear / rain. Every state is captured, its mean luma measured and the sky-side
// inputs dumped (starBrightness, skyColor, skyDarken, rain/thunder level, Complement uniforms).
//
//   node scripts/probe-rain-sky.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, frameCamera, waitTicks, capture, readPng, savePng } from './lib/stage.mjs';

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const base = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:5174';

const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 900, height: 600 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, arg) => page.evaluate(fn, arg);
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
};
/** Measurement window clear of the hand (bottom right) and the hotbar. */
const SKY = { x: 20, y: 20, width: 600, height: 300 };
const GROUND = { x: 20, y: 300, width: 500, height: 250 };
/** Band just above the horizon line (pitch 0 puts the horizon at the frame centre). */
const HORIZON = { x: 20, y: 170, width: 600, height: 70 };
function luma(buffer, rect) {
  const png = readPng(buffer);
  let sum = 0;
  let n = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = (y * png.width + x) * 4;
      sum += 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
      n++;
    }
  }
  return +(sum / n).toFixed(2);
}
const settle = async (ticks = 14, ms = 600) => {
  await waitTicks(page, ticks);
  await sleep(ms);
};
const dump = () => ev(() => {
  const m = window.__mc;
  const sky = m.sky ?? null;
  const gl = m.renderer.gl;
  const prog = m.renderer.terrain?.program;
  const u = (name) => {
    const loc = prog ? gl.getUniformLocation(prog, name) : null;
    if (!loc) return null;
    const v = gl.getUniform(prog, loc);
    return Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v).map((n) => +n.toFixed(3)) : +v.toFixed(3);
  };
  return {
    rain: m.level.getRainLevel?.() ?? null,
    thunder: m.level.getThunderLevel?.() ?? null,
    starBrightness: sky?.starBrightness ?? null,
    skyColor: sky?.skyColor?.map((v) => +v.toFixed(3)) ?? null,
    skyDarken: sky?.skyDarken ?? null,
    uRainFactor: u('uRainFactor'),
    uSkyDayUp: u('uSkyDayUp'),
    uSkyDayMid: u('uSkyDayMid'),
  };
});
const shoot = async (label, rect) => {
  const png = await capture(page);
  savePng(png, `shots/rain-sky/${label}.png`);
  return { luma: luma(png, rect), state: await dump() };
};

try {
  await page.goto(`${base}/?play&perf=0`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__mc?.running === true, null, { timeout: 120000 });
  await sleep(1200);
  const stage = await prepareStage(page, { radius: 8, floor: 'stone', time: 6000 });
  await ev(() => {
    const m = window.__mc;
    m.setShaders(true);
    m.setRain(0);
    m.level.setWeatherState({ raining: false, thundering: false });
    m.level.time = 6000;
    m.daylightCycle = false;
    m.renderer.swayEnabled = false;
  });
  const skyPose = { x: stage.x + 0.5, y: stage.floorY + 1, z: stage.z + 0.5, yaw: 0, pitch: -55 };
  const groundPose = { x: stage.x + 0.5, y: stage.floorY + 1, z: stage.z + 0.5, yaw: 0, pitch: 45 };
  const horizonPose = { x: stage.x + 0.5, y: stage.floorY + 1, z: stage.z + 0.5, yaw: 0, pitch: 0 };
  const measure = async (label) => {
    await frameCamera(page, skyPose);
    await settle();
    const sky = await shoot(`${label}-sky`, SKY);
    await frameCamera(page, groundPose);
    await settle();
    const ground = await shoot(`${label}-ground`, GROUND);
    await frameCamera(page, horizonPose);
    await settle();
    const horizon = await shoot(`${label}-horizon`, HORIZON);
    console.log(`${label}: sky=${sky.luma} ground=${ground.luma} horizon=${horizon.luma} ${JSON.stringify(sky.state)}`);
    return { sky: sky.luma, ground: ground.luma, horizon: horizon.luma, state: sky.state };
  };

  const clear = await measure('noon-clear');
  await ev(() => { window.__mc.setRain(1); });
  const rain = await measure('noon-rain');
  await ev(() => {
    const m = window.__mc;
    m.setRain(1);
    m.level.setWeatherState({ raining: true, thundering: true });
  });
  const thunder = await measure('noon-thunder');

  await ev(() => {
    const m = window.__mc;
    m.level.setWeatherState({ raining: false, thundering: false });
    m.setRain(0);
    m.level.thunderLevel = 0;
    m.level.time = 18000;
  });
  await settle();
  const nightClear = await measure('night-clear');
  await ev(() => { window.__mc.setRain(1); });
  const nightRain = await measure('night-rain');

  check('noon: rain darkens the sky', rain.sky < clear.sky * 0.85, { clear: clear.sky, rain: rain.sky });
  check('noon: rain darkens the ground', rain.ground < clear.ground * 0.95, { clear: clear.ground, rain: rain.ground });
  check('noon: rain darkens the horizon band', rain.horizon < clear.horizon * 0.9,
    { clear: clear.horizon, rain: rain.horizon });
  // Complementary clamps the sky colour during rain (skyColors.glsl:8 max(skyColorSqrt,
  // vec3(0.63,0.67,0.73)) blended by invRainStrength2), so thunder darkens the light and the fog
  // but not the sky colour further. Asserting that keeps a future change from breaking parity.
  check('noon: thunder darkens the ground further, sky stays at the pack floor',
    thunder.ground < rain.ground * 0.9 && thunder.sky > rain.sky * 0.9,
    { rainSky: rain.sky, thunderSky: thunder.sky, rainGround: rain.ground, thunderGround: thunder.ground });
  check('night: rain removes the stars', (nightRain.state.starBrightness ?? 1) <= 0.01,
    { clear: nightClear.state.starBrightness, rain: nightRain.state.starBrightness });
  check('no page errors', errors.length === 0, errors.slice(0, 3));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close();
  if (failed > 0) process.exitCode = 1;
}
