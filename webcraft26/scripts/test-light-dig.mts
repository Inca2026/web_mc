// Regression test for the sky-light leaks reported by the user (2026-12-06):
//   A) a side tunnel dug from an open shaft must decay from the shaft (14, 13, 12 ...), not stay 0
//      (vanilla SkyLightEngine.checkNode PULL_LIGHT_IN_ENTRY);
//   B) digging the block under a water column must give the attenuated value, not a fresh 15
//      (the column re-seed must walk the whole column, not only the cell above);
//   C) placing a block inside an open shaft must remove the sky sources below it
//      (vanilla SkyLightEngine.updateSourcesInColumn / removeSourcesBelow);
//   D) a cell next to an unloaded chunk must not be lit by the render-side 15 fallback
//      (vanilla LayerLightSectionStorage.getStoredLevel: sections without data hold no value).
//
//   npx tsx scripts/test-light-dig.mts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MinecraftData } from '../src/vanilla/world/level/block/state/BlockState.ts';
import { ClientLevel } from '../src/vanilla/world/level/ClientLevel.ts';
import { NoiseChunkGenerator, type WorldgenData } from '../src/vanilla/world/level/levelgen/NoiseChunkGenerator.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readArrayBuffer = (file: string): ArrayBuffer => {
  const buf = fs.readFileSync(file);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
};
const mc = new MinecraftData();
mc.initMeta(JSON.parse(fs.readFileSync(path.join(root, 'public/mc/blocks.json'), 'utf8')));
mc.initBinary(readArrayBuffer(path.join(root, 'public/mc/blocks.bin')));
const data = JSON.parse(fs.readFileSync(path.join(root, 'public/mc/worldgen.json'), 'utf8')) as WorldgenData;
const tagsJson = JSON.parse(fs.readFileSync(path.join(root, 'public/mc/tags.json'), 'utf8'));
(data as { blockTags?: Record<string, string[]> }).blockTags = (tagsJson.block as Record<string, string[]>) ?? {};

const SEED = 0x2602c0den;
const W = { x: 10, z: -40, n: 4 };
const AIR = 0;
const STONE = mc.stateOf('stone');

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`);
  else { failures++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}

function makeLevel(): ClientLevel {
  const gen = new NoiseChunkGenerator(mc, data, SEED, 'overworld', true);
  const level = new ClientLevel(mc, gen, SEED);
  for (let dz = 0; dz < W.n; dz++) for (let dx = 0; dx < W.n; dx++) level.ensureChunk(W.x + dx, W.z + dz);
  return level;
}

/** A dry land column well inside the window, open sky above the surface. */
function findDryColumn(level: ClientLevel, skip = 0): { x: number; z: number; surface: number } {
  let found = 0;
  for (let z = (W.z << 4) + 20; z < ((W.z + W.n) << 4) - 20; z++) {
    for (let x = (W.x << 4) + 20; x < ((W.x + W.n) << 4) - 20; x++) {
      const chunk = level.getChunk(x >> 4, z >> 4)!;
      const surface = chunk.surfaceHeight[((z & 15) << 4) | (x & 15)];
      const state = level.getBlockState(x, surface, z);
      if (surface > 64 && mc.isSolid(state) && !mc.isLiquid(state)
        && level.getBlockState(x, surface + 1, z) === AIR
        && level.getBlockState(x, surface + 2, z) === AIR) {
        if (found === skip) return { x, z, surface };
        found++;
      }
    }
  }
  throw new Error('no dry column');
}

// ---- A) side tunnel from an open shaft ------------------------------------------------
{
  const level = makeLevel();
  const col = findDryColumn(level);
  const bottom = col.surface - 10;
  for (let y = col.surface; y >= bottom; y--) level.setBlockState(col.x, y, col.z, AIR);
  const shaft = Array.from({ length: 11 }, (_, i) => level.getSkyLight(col.x, col.surface - i, col.z));
  check('A0 shaft is open sky all the way down', shaft.every((v) => v === 15), `shaft=${shaft.join(',')}`);

  const tunnel = [];
  for (let i = 1; i <= 8; i++) {
    level.setBlockState(col.x + i, bottom, col.z, AIR);
    tunnel.push(level.getSkyLight(col.x + i, bottom, col.z));
  }
  const expected = Array.from({ length: 8 }, (_, i) => 14 - i);
  check('A1 side tunnel decays from the shaft (14,13,12...)', tunnel.join(',') === expected.join(','),
    `got=${tunnel.join(',')} expected=${expected.join(',')}`);
}

// ---- B) dig the block under a water column ---------------------------------------------
{
  const level = makeLevel();
  let wcol: { x: number; z: number; surface: number } | null = null;
  for (let z = (W.z << 4) + 20; z < ((W.z + W.n) << 4) - 20 && !wcol; z++) {
    for (let x = (W.x << 4) + 20; x < ((W.x + W.n) << 4) - 20 && !wcol; x++) {
      const c = level.getChunk(x >> 4, z >> 4)!;
      const surface = c.surfaceHeight[((z & 15) << 4) | (x & 15)];
      if (mc.isLiquid(level.getBlockState(x, surface, z))) wcol = { x, z, surface };
    }
  }
  if (!wcol) throw new Error('no water column in the window');
  let wy = wcol.surface;
  while (mc.isLiquid(level.getBlockState(wcol.x, wy, wcol.z))) wy--;
  const floorY = wy;
  const above = level.getSkyLight(wcol.x, floorY + 1, wcol.z);
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) =>
    level.getSkyLight(wcol.x + dx, floorY, wcol.z + dz));
  level.setBlockState(wcol.x, floorY, wcol.z, AIR);
  const dug = level.getSkyLight(wcol.x, floorY, wcol.z);
  check('B1 dug cell under water takes the attenuated level, not a fresh 15',
    dug === above - 1, `above=${above} dug=${dug} expected=${above - 1}`);
  const ringAfter = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) =>
    level.getSkyLight(wcol.x + dx, floorY, wcol.z + dz));
  check('B2 the water around the dug cell is not brightened',
    ringAfter.join(',') === ring.join(','), `before=${ring.join(',')} after=${ringAfter.join(',')}`);
}

// ---- C) place a block inside an open shaft ---------------------------------------------
{
  const level = makeLevel();
  const col = findDryColumn(level);
  const bottom = col.surface - 10;
  for (let y = col.surface; y >= bottom; y--) level.setBlockState(col.x, y, col.z, AIR);
  const before = level.getSkyLight(col.x, bottom + 1, col.z);
  level.setBlockState(col.x, bottom + 2, col.z, STONE);
  const after = level.getSkyLight(col.x, bottom + 1, col.z);
  check('C1 placing a block in the shaft removes the sky source below it',
    before === 15 && after === 0, `before=${before} after=${after}`);
}

// ---- D) unloaded neighbour must not act as a 15 source ----------------------------------
{
  const level = makeLevel();
  // Last column of the last loaded chunk: its east neighbour is in an unloaded chunk.
  const x = ((W.x + W.n) << 4) - 1;
  let z = (W.z << 4) + 24;
  const chunk = level.getChunk(x >> 4, z >> 4)!;
  let surface = chunk.surfaceHeight[((z & 15) << 4) | (x & 15)];
  while (mc.isLiquid(level.getBlockState(x, surface, z)) && surface > chunk.minY) surface--;
  const y = surface - 6;
  // every loaded neighbour is solid, so the dug cell can only be lit from the unloaded side
  const neighboursSolid = [[0, 1, 0], [0, -1, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]
    .every(([dx, dy, dz]) => mc.isSolid(level.getBlockState(x + dx, y + dy, z + dz)));
  level.setBlockState(x, y, z, AIR);
  const dug = level.getSkyLight(x, y, z);
  check('D1 a cell next to an unloaded chunk is not lit by the render-side 15 fallback',
    neighboursSolid && dug === 0, `neighboursSolid=${neighboursSolid} dug=${dug}`);
}

// ---- E) block light: torch falloff and removal --------------------------------------------
{
  const level = makeLevel();
  const col = findDryColumn(level);
  const torch = mc.stateOf('torch');
  const y = col.surface + 1;
  level.setBlockState(col.x, y, col.z, torch);
  const falloff = [1, 2, 3].map((i) => level.getBlockLight(col.x + i, y, col.z));
  // The baked data gives the torch light=14 (public/mc/blocks.bin), so its neighbours are 13, 12, 11.
  check('E1 torch light falls off by one per block', falloff.join(',') === '13,12,11',
    `got=${falloff.join(',')} torchEmission=${mc.lightOf(torch)}`);
  level.setBlockState(col.x, y, col.z, AIR);
  const after = [0, 1, 2, 3].map((i) => level.getBlockLight(col.x + i, y, col.z));
  check('E2 removing the torch clears the block light around it', after.every((v) => v === 0),
    `got=${after.join(',')}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
