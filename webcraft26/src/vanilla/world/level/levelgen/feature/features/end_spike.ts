// Port of net.minecraft.world.level.levelgen.feature.EndSpikeFeature
// (EndSpikeFeature.java:30-120, 179-196). Ten obsidian spikes sit on a fixed
// ring of radius 42 around (0,0); their sizes are a shuffled 0..9 sequence
// seeded from the world seed. Only the spike whose centre is in this chunk is
// materialised. The end crystal entity is a follow-up; its bedrock pedestal
// and fire are placed here.

import { LegacyRandomSource } from '../../../../../core/Random.js';
import type { Cfg, FeatureApi, FeatureContext } from '../FeaturePlacer.js';
import type { FeatureRandom } from '../WorldgenRandom.js';
import { safeState } from './shared.js';

interface Spike { x: number; z: number; radius: number; height: number; guarded: boolean }

/** EndSpikeFeature.SpikeCacheLoader.load (EndSpikeFeature.java:180-196). */
function spikesForSeed(seed: bigint): Spike[] {
  // Java: RandomSource.createThreadLocalInstance(seed); key = nextLong() & 0xffff.
  const pick = new LegacyRandomSource(seed);
  const key = BigInt.asUintN(64, pick.nextLong()) & 0xffffn;
  const shuffle = new LegacyRandomSource(key);
  const sizes = Array.from({ length: 10 }, (_, i) => i);
  for (let i = sizes.length - 1; i > 0; i--) {
    const j = shuffle.nextInt(i + 1);
    [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
  }
  return sizes.map((size, i) => ({
    x: Math.floor(42 * Math.cos(2 * (-Math.PI + (Math.PI / 10) * i))),
    z: Math.floor(42 * Math.sin(2 * (-Math.PI + (Math.PI / 10) * i))),
    radius: 2 + Math.floor(size / 3),
    height: 76 + size * 3,
    guarded: size === 1 || size === 2,
  }));
}

export function place(
  ctx: FeatureContext, _config: Cfg, _random: FeatureRandom,
  x: number, y: number, z: number, _api: FeatureApi,
): boolean {
  // Spike positions are global (the Java feature caches them by world seed),
  // so use ctx.worldSeed rather than the per-chunk decoration random.
  const obsidian = safeState(ctx, 'obsidian');
  const air = ctx.air;
  const bedrock = safeState(ctx, 'bedrock');
  const ironBars = safeState(ctx, 'iron_bars');

  for (const spike of spikesForSeed(ctx.worldSeed)) {
    if (Math.floor(spike.x / 16) * 16 !== x || Math.floor(spike.z / 16) * 16 !== z) continue;
    const r = spike.radius;
    for (let by = ctx.minY; by <= spike.height + 10; by++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 <= r * r + 1 && by < spike.height) {
            ctx.setBlock(spike.x + dx, by, spike.z + dz, obsidian);
          } else if (by > 65) {
            ctx.setBlock(spike.x + dx, by, spike.z + dz, air);
          }
        }
      }
    }
    // Guarded spikes get a 5x5x4 iron-bar cage on top.
    if (spike.guarded) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dy = 0; dy <= 3; dy++) {
            if (Math.abs(dx) !== 2 && Math.abs(dz) !== 2 && dy !== 3) continue;
            ctx.setBlock(spike.x + dx, spike.height + dy, spike.z + dz, ironBars);
          }
        }
      }
    }
    // End crystal pedestal (the crystal entity itself is a follow-up).
    ctx.setBlock(spike.x, spike.height + 2, spike.z, bedrock);
    ctx.setBlock(spike.x, spike.height + 3, spike.z, safeState(ctx, 'fire'));
  }
  return true;
}
