// Browser test for the End dimension runtime (GAP-AUDIT G): the /dimension
// command switches to a live End ClientLevel with end_stone terrain, and back.
//
//   node scripts/test-end-dimension.mjs [--url http://127.0.0.1:5174]
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';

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

  const before = await ev(() => ({ dimension: window.__mc.dimension }));
  check('starts in the overworld', before.dimension === 'overworld', before);

  // Run the same command path the chat screen uses.
  const cmd = await ev(async () => {
    const m = window.__mc;
    const mod = await import('/src/client/ChatCommands.ts');
    const text = mod.runChatCommand('/dimension end', m.commandHost());
    return { text };
  });
  check('/dimension end is accepted', cmd.text === '正在切换到 end', cmd);

  await sleep(4000);
  const endState = await ev(() => {
    const m = window.__mc;
    let endStone = 0, solid = 0;
    const px = Math.floor(m.player.pos.x), pz = Math.floor(m.player.pos.z);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = m.level.getChunk((px >> 4) + dx, (pz >> 4) + dz);
        if (!c) continue;
        for (let y = 0; y < 128; y += 4) {
          for (let z = 0; z < 16; z += 2) {
            for (let x = 0; x < 16; x += 2) {
              const st = c.getBlockState(x, y, z);
              if (st === 0) continue;
              solid++;
              if (m.mc.blockOf(st).name === 'end_stone') endStone++;
            }
          }
        }
      }
    }
    return { dimension: m.dimension, y: Math.round(m.player.pos.y), endStone, solid };
  });
  check('switched to the End runtime', endState.dimension === 'end', endState);
  check('End terrain is end_stone', endState.solid > 0 && endState.endStone / endState.solid > 0.9, endState);

  // Switch back.
  await ev(async () => {
    const m = window.__mc;
    const mod = await import('/src/client/ChatCommands.ts');
    mod.runChatCommand('/dimension overworld', m.commandHost());
  });
  await sleep(4000);
  const back = await ev(() => ({ dimension: window.__mc.dimension }));
  check('can return to the overworld', back.dimension === 'overworld', back);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
