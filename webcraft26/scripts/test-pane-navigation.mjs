// node scripts/test-pane-navigation.mjs. Real block shapes and ticks, deterministic goals.
import { chromium } from 'playwright';
import { launchOptions } from './lib/browser.mjs';
import { prepareStage, waitTicks, capture, savePng } from './lib/stage.mjs';
const browser = await chromium.launch(launchOptions());
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:5174/?play&perf=0', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__mc?.running, null, {timeout: 80000});
  const stage = await prepareStage(page, { y: 240, radius: 12, time: 1500, camera: {yaw:180, pitch:16} });
  const results = await page.evaluate(async ({x,z,floorY:y}) => {
    const {Villager} = await import('/src/vanilla/world/entity/npc/Villager.ts');
    const {Zombie} = await import('/src/vanilla/world/entity/monster/Zombie.ts');
    const m = window.__mc, level = m.level;
    const put = (dx,dy,dz,name) => level.setBlockState(x+dx,y+dy,z+dz,name ? m.mc.stateOf(name) : 0);
    function run(kind) {
      const sealed = kind === 'sealed' || kind === 'reopen', step = kind === 'step', low = kind === 'ceiling';
      const width = sealed || step || low ? 12 : 2;
      for(let dz=-12;dz<=12;dz++) {
        put(0,0,dz,Math.abs(dz)<=width ? (kind==='pane' ? 'glass_pane' : 'stone') : null);
        put(0,1,dz,Math.abs(dz)<=width && !step && !low && kind!=='pane' ? (sealed ? 'stone' : 'glass_pane') : null);
        put(-1,2,dz,low ? 'stone' : null);
      }
      put(4,0,0,'lectern');
      const mob = kind === 'zombie' ? new Zombie(level) : new Villager(level);
      mob.setPos(x-3.5,y,z+0.5); mob.onGround=true;
      const target = new Villager(level); target.setPos(x+4.5,y,z+0.5);
      if (kind === 'zombie') mob.setTarget(target);
      else { mob.jobSite={x:x+4,y,z,profession:'librarian'}; mob.profession='librarian'; }
      let jumps=0, peak=0, side=0, arrived=false, searches=0;
      const nav = mob.getNavigation(), find = nav.findPath.bind(nav);
      nav.findPath = (...args) => { searches++; return find(...args); };
      for(let tick=0;tick<100;tick++) {
        if (kind === 'reopen' && tick === 50) { put(0,0,0,null); put(0,1,0,null); }
        const grounded = mob.onGround, beforeY = mob.y;
        mob.baseTick(); mob.serverAiStep(); mob.aiStep();
        if (grounded && mob.y > beforeY) jumps++;
        peak=Math.max(peak,mob.y-y); side=Math.max(side,Math.abs(mob.z-z-0.5));
        if(mob.x>x+2.5) { arrived=true; break; }
      }
      const ok = kind === 'step' ? arrived && jumps === 1
        : kind === 'reopen' ? arrived && !jumps && searches < 15
        : sealed || low ? !arrived && !jumps && searches < 15
        : arrived && !jumps && side > 2;
      return {kind,ok,jumps,peak,side,arrived,searches};
    }
    const rows = ['sealed','reopen','step','ceiling','pane','zombie','villager'].map(run);
    const v=m.entityManager.spawn('villager', x-3.5,y,z+0.5);
    v.jobSite={x:x+4,y,z,profession:'librarian'}; v.profession='librarian';
    const tick = v.tick.bind(v);
    window.paneRun = { height: 0, side: 0, arrived: false };
    v.tick = () => {
      tick();
      const run = window.paneRun;
      run.height = Math.max(run.height, v.y-y);
      run.side = Math.max(run.side, Math.abs(v.z-z-0.5));
      run.arrived ||= v.distanceToSqr(x+4.5,y,z+0.5) <= 2.25;
    };
    m.player.pos.z=m.player.prevPos.z=z+10.5;
    return rows;
  }, stage);
  for (const row of results) { console.log(row.ok?'PASS':'FAIL', JSON.stringify(row)); if (!row.ok) process.exitCode=1; }
  await waitTicks(page,12);savePng(await capture(page),'shots/review/pane-start.png');
  await waitTicks(page,60);savePng(await capture(page),'shots/review/pane-end.png');
  const live = await page.evaluate(() => window.paneRun);
  const ok = live.arrived && live.side > 2 && live.height === 0;
  console.log(ok ? 'PASS' : 'FAIL', 'live work goal', live);
  if (!ok) process.exitCode = 1;
} finally { await browser.close(); }
