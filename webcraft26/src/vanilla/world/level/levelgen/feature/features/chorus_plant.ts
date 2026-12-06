// Port of net.minecraft.world.level.levelgen.feature.ChorusPlantFeature and
// ChorusFlowerBlock.generatePlant/growTreeRecursive (ChorusFlowerBlock.java:200-254).
// Simplified: block-state connection properties are omitted (the mesher renders
// chorus_plant as a full block); the stalk/branch/flower layout follows vanilla.

import type { Cfg, FeatureApi, FeatureContext } from '../FeaturePlacer.js';
import type { FeatureRandom } from '../WorldgenRandom.js';
import { safeState } from './shared.js';

function grow(
  ctx: FeatureContext, random: FeatureRandom,
  x: number, y: number, z: number,
  startX: number, startZ: number, spread: number, depth: number,
  plant: number, flower: number,
): void {
  let height = random.nextInt(4) + 1;
  if (depth === 0) height++;
  for (let i = 1; i <= height; i++) {
    ctx.setBlock(x, y + i, z, plant);
    ctx.setBlock(x, y + i - 1, z, plant);
  }
  let branched = false;
  if (depth < 4) {
    let stems = random.nextInt(4);
    if (depth === 0) stems++;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < stems; i++) {
      const [dx, dz] = dirs[random.nextInt(4)];
      const bx = x + dx, bz = z + dz, by = y + height;
      if (Math.abs(bx - startX) >= spread || Math.abs(bz - startZ) >= spread) continue;
      ctx.setBlock(bx, by, bz, plant);
      ctx.setBlock(x, by, z, plant);
      branched = true;
      grow(ctx, random, bx, by, bz, startX, startZ, spread, depth + 1, plant, flower);
    }
  }
  if (!branched) ctx.setBlock(x, y + height, z, flower);
}

export function place(
  ctx: FeatureContext, _config: Cfg, random: FeatureRandom,
  x: number, y: number, z: number, _api: FeatureApi,
): boolean {
  // ChorusPlantFeature.place: origin must be air and the block below must
  // support chorus plants (minecraft:end_stone in the vanilla tag).
  if (ctx.blockName(ctx.getBlockState(x, y, z)) !== 'air') return false;
  if (ctx.blockName(ctx.getBlockState(x, y - 1, z)) !== 'end_stone') return false;
  const plant = safeState(ctx, 'chorus_plant');
  const flower = safeState(ctx, 'chorus_flower');
  grow(ctx, random, x, y, z, x, z, 8, 0, plant, flower);
  return true;
}
