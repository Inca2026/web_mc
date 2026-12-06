// Source: net.minecraft.world.level.biome.TheEndBiomeSource
//
// 26.2 removed the END multi-noise preset: the End uses a dedicated deterministic
// source. Within a 64-chunk radius of (0,0) every column is `the_end`; outside it
// the erosion value at the chunk centre's odd-quart sample point decides between
// highlands / midlands / barrens / small_end_islands.

import type { ClimateSampler } from './Climate.js';

export interface EndBiomeIds {
  theEnd: number;
  highlands: number;
  midlands: number;
  barrens: number;
  islands: number;
}

export class EndBiomeSource {
  constructor(private readonly ids: EndBiomeIds) {}

  /** TheEndBiomeSource.getNoiseBiome (TheEndBiomeSource.java:59-79). */
  getNoiseBiome(quartX: number, quartY: number, quartZ: number, sampler: ClimateSampler): number {
    const blockX = quartX << 2;
    const blockY = quartY << 2;
    const blockZ = quartZ << 2;
    const chunkX = blockX >> 4;
    const chunkZ = blockZ >> 4;
    if (chunkX * chunkX + chunkZ * chunkZ <= 4096) return this.ids.theEnd;

    // (chunk * 2 + 1) * 8 is the odd-quart centre used by vanilla.
    const weirdX = (chunkX * 2 + 1) * 8;
    const weirdZ = (chunkZ * 2 + 1) * 8;
    // sample() quantizes each climate coordinate; use its erosion value directly
    // (equivalent to sampler.erosion().compute(ctx) at the same odd-quart point).
    const h = sampler.sample(weirdX >> 2, quartY, weirdZ >> 2).erosion;
    if (h > 0.25) return this.ids.highlands;
    if (h >= -0.0625) return this.ids.midlands;
    return h < -0.21875 ? this.ids.islands : this.ids.barrens;
  }
}
