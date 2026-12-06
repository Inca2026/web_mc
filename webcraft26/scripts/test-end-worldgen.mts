// Node test for the End dimension worldgen (GAP-AUDIT G): the EndBiomeSource,
// end_stone terrain, and the ten EndSpikeFeature obsidian pillars.
//
//   npx tsx scripts/test-end-worldgen.mts
//
// Horizon/Java anchors: TheEndBiomeSource.java:59-79 (chunk radius 64 ->
// the_end; erosion quartiles -> highlands/midlands/barrens/islands),
// EndSpikeFeature.java:180-196 (10 spikes, ring radius 42, shuffled sizes).

import fs from 'node:fs';
import { LegacyRandomSource } from '../src/vanilla/core/Random.ts';
import { MinecraftData } from '../src/vanilla/world/level/block/state/BlockState.ts';
import { LevelChunk } from '../src/vanilla/world/level/chunk/LevelChunk.ts';
import {
  NoiseChunkGenerator,
  type WorldgenData,
} from '../src/vanilla/world/level/levelgen/NoiseChunkGenerator.ts';

const root = 'D:/G-Archive/web_mc/webcraft26';
const blockMeta = JSON.parse(fs.readFileSync(root + '/public/mc/blocks.json', 'utf8'));
const mc = new MinecraftData();
mc.initMeta(blockMeta);
const buf = fs.readFileSync(root + '/public/mc/blocks.bin');
mc.initBinary(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const data = JSON.parse(fs.readFileSync(root + '/public/mc/worldgen.json', 'utf8')) as WorldgenData;
const tags = JSON.parse(fs.readFileSync(root + '/public/mc/tags.json', 'utf8'));
(data as { blockTags?: Record<string, string[]> }).blockTags = tags.block ?? {};

const SEED = 0x2602c0den;
const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' :: ' + JSON.stringify(detail)}`);
}

const generator = new NoiseChunkGenerator(mc, data, SEED, 'end', true, null);
check('end preset min_y is 0', generator.minY === 0, generator.minY);
check('end preset height is 128', generator.height === 128, generator.height);
check('end preset uses the dedicated EndBiomeSource (no oak trees)',
  (generator as unknown as { biomeSource: { constructor: { name: string } } }).biomeSource.constructor.name === 'EndBiomeSource',
  (generator as unknown as { biomeSource: { constructor: { name: string } } }).biomeSource.constructor.name);
const namespaced = new NoiseChunkGenerator(mc, data, SEED, 'minecraft:end', false, null);
check('minecraft:end resolves the same preset',
  namespaced.minY === 0 && namespaced.height === 128, { minY: namespaced.minY, height: namespaced.height });

// No overworld structure generator active in the End (end_spike is a feature).
const structureFields = [
  'jigsawStructureGenerator', 'villageGenerator', 'iglooGenerator', 'swampHutGenerator',
  'shipwreckGenerator', 'desertPyramidGenerator', 'jungleTempleGenerator', 'oceanRuinGenerator',
];
const gAny = generator as unknown as Record<string, unknown>;
check('no overworld structure generators in the End',
  structureFields.every((f) => gAny[f] == null), structureFields.filter((f) => gAny[f] != null));

// Central chunk: the_end biome, solid end_stone, no overworld plants.
const center = new LevelChunk(0, 0, generator.minY, generator.height, mc);
generator.generateChunk(center);
const byId = new Map<number, string>();
for (const [n, b] of Object.entries(data.biomes as Record<string, { id: number }>)) byId.set(b.id, n);
const centerBiome = byId.get(generator.getBiome(8, 70, 8)) ?? '';
check('central End biome is the_end', centerBiome === 'minecraft:the_end', centerBiome);
const air = mc.stateOf('air');
let endStone = 0, plants = 0;
for (let y = 0; y < generator.height; y++) {
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const st = center.getBlockState(x, y, z);
      if (st === air) continue;
      const name = mc.blockOf(st).name;
      if (name === 'end_stone') endStone++;
      if (['oak_leaves', 'oak_log', 'brown_mushroom', 'lily_pad', 'grass_block', 'dirt'].includes(name)) plants++;
    }
  }
}
check('central chunk is mostly end_stone', endStone > 10000, endStone);
check('no overworld vegetation leaks into the End', plants === 0, plants);

// End spikes: 10 obsidian pillars on the radius-42 ring. Scan chunks -3..3.
let obsidian = 0, ironBars = 0, bedrockCaps = 0;
for (let cz = -3; cz <= 3; cz++) {
  for (let cx = -3; cx <= 3; cx++) {
    const chunk = new LevelChunk(cx, cz, generator.minY, generator.height, mc);
    generator.generateChunk(chunk);
    for (let y = 0; y < generator.height; y++) {
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const st = chunk.getBlockState(x, y, z);
          if (st === air) continue;
          const name = mc.blockOf(st).name;
          if (name === 'obsidian') obsidian++;
          else if (name === 'iron_bars') ironBars++;
          else if (name === 'bedrock') bedrockCaps++;
        }
      }
    }
  }
}
check('end spikes place obsidian pillars', obsidian > 10000, obsidian);
check('guarded spikes get iron-bar cages', ironBars > 0, ironBars);
check('ten crystals get bedrock pedestals', bedrockCaps === 10, bedrockCaps);

// Same seed reproduces the central chunk block-for-block.
const again = new LevelChunk(0, 0, generator.minY, generator.height, mc);
new NoiseChunkGenerator(mc, data, SEED, 'end', true, null).generateChunk(again);
let diffs = 0;
for (let y = 0; y < generator.height; y++) {
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      if (center.getBlockState(x, y, z) !== again.getBlockState(x, y, z)) diffs++;
    }
  }
}
check('same seed reproduces the End chunk exactly', diffs === 0, diffs);

// Chorus plant: end_highlands carries it, but the central island (the_end)
// does not and has no terrain outside the ring. Exercise the feature with a
// minimal context to prove it is wired and grows a stalk + flower.
const { place: chorusPlace } = await import('../src/vanilla/world/level/levelgen/feature/features/chorus_plant.ts');
const endStoneState = mc.stateOf('end_stone');
const chorusState = mc.stateOf('chorus_plant');
const flowerState = mc.stateOf('chorus_flower');
const written = new Map<string, number>();
const stub = {
  mc,
  minY: 0, maxY: 127, air: mc.stateOf('air'),
  setBlock(x: number, y: number, z: number, state: number) { written.set(`${x},${y},${z}`, state); },
  getBlockState(x: number, y: number, z: number) { return y === 63 && x === 0 && z === 0 ? mc.stateOf('air') : (y === 62 ? endStoneState : mc.stateOf('air')); },
  blockName(state: number) { return mc.blockOf(state).name; },
} as unknown as import('../src/vanilla/world/level/levelgen/feature/FeaturePlacer.js').FeatureContext;
const stubRandom = new LegacyRandomSource(SEED);
const grew = chorusPlace(stub, {}, stubRandom, 0, 63, 0, {} as never);
const plantCount = [...written.values()].filter((s) => s === chorusState).length;
const flowerCount = [...written.values()].filter((s) => s === flowerState).length;
check('chorus_plant feature grows on end_stone', grew === true && plantCount >= 2, { grew, plantCount });
check('chorus plant ends in a chorus flower', flowerCount >= 1, flowerCount);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
