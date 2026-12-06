// C4 water caustics support. Complementary Reimagined r5.9.3 computes its water shadow pattern in
// program/shadow.glsl:114-142, which needs two inputs this forward pipeline does not have:
//
//  1. gaux4.rg - the water-normal channels of the pack's lib/textures/cloud-water.png
//     (shaders.properties:233). The pack asset is not redistributed (see NOTICE), so an equivalent
//     field is generated here, like TextureManager does for `noise` / `cloudNoise`. Its statistics
//     were matched against the real texture: see REPORTS/C4-2026-12-06.md.
//  2. "is this fragment below a water surface" - the pack gets it for free because the water
//     surface writes the caustic-tinted shadow colour into the shadow map. Here a 1-texel-per-column
//     R32F map of the highest water surface in a window around the camera is uploaded, and the
//     terrain shader compares the fragment height against it (TERRAIN_FRAG waterCaustic block).
//
// Everything else (the pattern maths, the tint chain) lives in Shaders.ts and is transcribed from
// the pack; this file only supplies data.

import type { MinecraftData } from '../../vanilla/world/level/block/state/BlockState.js';
import type { ClientLevel } from '../../vanilla/world/level/ClientLevel.js';
import type { LevelChunk } from '../../vanilla/world/level/chunk/LevelChunk.js';
import { chunkKey } from '../../vanilla/core/Geometry.js';

/** Edge of the generated noise texture; the pack's cloud-water.png is 256x256, one frame. */
export const CAUSTIC_NOISE_SIZE = 256;
/** Edge of the column window in blocks (1 texel per block column). */
export const WATER_TOP_MAP_SIZE = 512;
/** Stored for columns without open water above them. */
const NO_WATER = -32768;
/** Bounded walk below the chunk heightmap so kelp / seagrass / lily-pad columns still find water. */
const MAX_SCAN = 24;
/** Texture units the two samplers use; nothing else in the renderer binds 9 / 10. */
export const WATER_TOP_UNIT = 9;
export const CAUSTIC_NOISE_UNIT = 10;

/**
 * Tileable stand-in for the pack's gaux4.rg. Four value-noise octaves (20/40/80/160 cells across
 * the texture, amplitudes 1/0.7/0.35/0.1) normalised to the measured channel statistics of the real
 * texture (mean 0.5, std 0.115, clamped to 0.2..0.82). Pure so node can re-check it against the
 * pack PNG without a GL context.
 */
export function generateCausticNoiseField(size = CAUSTIC_NOISE_SIZE): Uint8Array {
  const octaves = [20, 40, 80, 160];
  const amps = [1, 0.7, 0.35, 0.1];
  const channel = (seed: number): Float32Array => {
    const grids = octaves.map((f) => {
      const g = new Float32Array(f * f);
      let s = seed >>> 0;
      for (let i = 0; i < g.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        g[i] = s / 4294967296;
      }
      return g;
    });
    const field = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 0;
        let norm = 0;
        for (let o = 0; o < octaves.length; o++) {
          const fc = octaves[o];
          const g = grids[o];
          const fx = (x / size) * fc;
          const fy = (y / size) * fc;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = fx - x0;
          const ty = fy - y0;
          const sx = tx * tx * (3 - 2 * tx);
          const sy = ty * ty * (3 - 2 * ty);
          const xa = ((x0 % fc) + fc) % fc;
          const xb = (((x0 + 1) % fc) + fc) % fc;
          const ya = ((y0 % fc) + fc) % fc;
          const yb = (((y0 + 1) % fc) + fc) % fc;
          v += ((g[ya * fc + xa] * (1 - sx) + g[ya * fc + xb] * sx) * (1 - sy)
            + (g[yb * fc + xa] * (1 - sx) + g[yb * fc + xb] * sx) * sy) * amps[o];
          norm += amps[o];
        }
        field[y * size + x] = v / norm;
      }
    }
    let mean = 0;
    for (let i = 0; i < field.length; i++) mean += field[i];
    mean /= field.length;
    let variance = 0;
    for (let i = 0; i < field.length; i++) variance += (field[i] - mean) ** 2;
    const sd = Math.sqrt(variance / field.length);
    for (let i = 0; i < field.length; i++) {
      field[i] = Math.min(0.82, Math.max(0.2, 0.5 + ((field[i] - mean) / sd) * 0.115));
    }
    return field;
  };
  const r = channel(0x1234abcd);
  const g = channel(0x9e3779b9);
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = Math.round(r[i] * 255);
    out[i * 4 + 1] = Math.round(g[i] * 255);
    out[i * 4 + 2] = 0;
    out[i * 4 + 3] = 255;
  }
  return out;
}

interface ChunkTops {
  chunk: LevelChunk;
  /** (z << 4 | x) -> Y of the highest water surface, or NO_WATER. */
  tops: Float32Array;
}

export class WaterCaustics {
  /** Generated stand-in for the pack's gaux4.rg (RGBA8, REPEAT, trilinear). */
  readonly noise: WebGLTexture;
  /** R32F column map: highest water surface Y per block column, NO_WATER when there is none. */
  private readonly tops: WebGLTexture;
  private readonly topsData = new Float32Array(WATER_TOP_MAP_SIZE * WATER_TOP_MAP_SIZE);
  private readonly cache = new Map<number, ChunkTops>();
  /** Chunk visit order (nearest the window centre first) so the per-frame budget fills what matters. */
  private readonly order: Int16Array;
  private minX = 0;
  private minZ = 0;
  private dirty = true;
  private lastUpload = Number.NEGATIVE_INFINITY;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly mc: MinecraftData) {
    // The pack declares the texture {"blur": true, "clamp": false} (cloud-water.png.mcmeta), i.e.
    // mipmapped + repeat. Mipmaps matter here: the pattern is a finite difference of the texture,
    // so without them distant underwater terrain shimmers instead of settling to the mean.
    const noise = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, noise);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CAUSTIC_NOISE_SIZE, CAUSTIC_NOISE_SIZE, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, generateCausticNoiseField());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.noise = noise;

    const tops = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tops);
    this.topsData.fill(NO_WATER);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, WATER_TOP_MAP_SIZE, WATER_TOP_MAP_SIZE, 0,
      gl.RED, gl.FLOAT, this.topsData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // NEAREST: one texel per column, and R32F is only filterable with OES_texture_float_linear.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.tops = tops;

    const chunks = WATER_TOP_MAP_SIZE >> 4;
    const cells: [number, number, number][] = [];
    const mid = (chunks - 1) / 2;
    for (let cz = 0; cz < chunks; cz++) {
      for (let cx = 0; cx < chunks; cx++) {
        cells.push([cx, cz, (cx - mid) ** 2 + (cz - mid) ** 2]);
      }
    }
    cells.sort((a, b) => a[2] - b[2]);
    this.order = new Int16Array(cells.length * 2);
    cells.forEach(([cx, cz], i) => { this.order[i * 2] = cx; this.order[i * 2 + 1] = cz; });
  }

  /** World-space window the column map covers: [minX, minX + size) x [minZ, minZ + size). */
  get rect(): { minX: number; minZ: number; size: number } {
    return { minX: this.minX, minZ: this.minZ, size: WATER_TOP_MAP_SIZE };
  }

  /** A chunk's blocks changed (the renderer consumed its dirty flag): recompute its columns. */
  invalidateChunk(cx: number, cz: number): void {
    this.cache.delete(chunkKey(cx, cz));
    this.dirty = true;
  }

  /**
   * Re-anchors the window on the camera (chunk aligned) and refreshes the column map. At most
   * `budget` chunks are scanned per call so chunk streaming does not hitch; the map keeps
   * NO_WATER for the columns that are still pending.
   */
  update(level: ClientLevel, camX: number, camZ: number, budget = 24): void {
    const size = WATER_TOP_MAP_SIZE;
    const half = size >> 1;
    const minX = (Math.floor(camX) >> 4) * 16 - half;
    const minZ = (Math.floor(camZ) >> 4) * 16 - half;
    if (minX !== this.minX || minZ !== this.minZ) {
      this.minX = minX;
      this.minZ = minZ;
      this.dirty = true;
      // Chunks that left the window must not stay referenced by the cache.
      const c0x = minX >> 4;
      const c1x = (minX + size - 1) >> 4;
      const c0z = minZ >> 4;
      const c1z = (minZ + size - 1) >> 4;
      for (const [key, entry] of this.cache) {
        if (entry.chunk.x < c0x || entry.chunk.x > c1x || entry.chunk.z < c0z || entry.chunk.z > c1z) {
          this.cache.delete(key);
        }
      }
    }

    let left = budget;
    for (let i = 0; i < this.order.length; i += 2) {
      const wx = minX + this.order[i] * 16;
      const wz = minZ + this.order[i + 1] * 16;
      const chunk = level.getChunk(wx >> 4, wz >> 4);
      if (!chunk) continue;
      const key = chunkKey(chunk.x, chunk.z);
      const entry = this.cache.get(key);
      if (entry && entry.chunk === chunk) continue;
      if (left <= 0) {
        this.dirty = true;
        continue;
      }
      this.cache.set(key, { chunk, tops: this.columnTops(chunk) });
      left--;
      this.dirty = true;
    }

    if (!this.dirty) return;
    // Uploads are throttled: while chunks stream in this would otherwise re-upload the whole map
    // every frame. 150 ms is below one tick of visible lag for a block edit near the camera.
    const now = performance.now();
    if (now - this.lastUpload < 150) return;
    this.rebuild(level);
    this.lastUpload = now;
    this.dirty = false;
  }

  /** Binds both samplers; call once per frame before the terrain pass. */
  bind(): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + WATER_TOP_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.tops);
    gl.activeTexture(gl.TEXTURE0 + CAUSTIC_NOISE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.activeTexture(gl.TEXTURE0);
  }

  private rebuild(level: ClientLevel): void {
    const size = WATER_TOP_MAP_SIZE;
    const chunks = size >> 4;
    const data = this.topsData;
    data.fill(NO_WATER);
    const c0x = this.minX >> 4;
    const c0z = this.minZ >> 4;
    for (let cz = 0; cz < chunks; cz++) {
      for (let cx = 0; cx < chunks; cx++) {
        const chunk = level.getChunk(c0x + cx, c0z + cz);
        if (!chunk) continue;
        const entry = this.cache.get(chunkKey(chunk.x, chunk.z));
        if (!entry || entry.chunk !== chunk) continue;
        const tops = entry.tops;
        for (let z = 0; z < 16; z++) {
          const row = (cz * 16 + z) * size + cx * 16;
          for (let x = 0; x < 16; x++) data[row + x] = tops[(z << 4) | x];
        }
      }
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tops);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RED, gl.FLOAT, data);
  }

  /**
   * Highest water surface per column. The chunk heightmap is the highest non-air block, so open
   * water is found immediately; kelp / seagrass / lily pads sit above their water and are walked
   * through. A solid block ends the walk: water under an overhang is not reported (the pack tints
   * it through the shadow map, this forward path cannot - recorded in the batch report).
   */
  private columnTops(chunk: LevelChunk): Float32Array {
    const tops = new Float32Array(256).fill(NO_WATER);
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const col = (z << 4) | x;
        const surface = chunk.surfaceHeight[col];
        if (surface < chunk.minY) continue;
        for (let y = surface; y > surface - MAX_SCAN && y >= chunk.minY; y--) {
          const state = chunk.getBlockState(x, y, z);
          if (this.isWater(state)) {
            // FluidRenderer.addWeightedHeight / getHeight: full height with water above, otherwise
            // FluidState.getAmount() / 9 (source water = 8/9). Mirrors SectionMesher.fluidHeightAt.
            const above = chunk.getBlockState(x, y + 1, z);
            tops[col] = y + (this.isWater(above) ? 1 : this.fluidOwnHeight(state));
            break;
          }
          if (this.mc.isSolid(state)) break;
        }
      }
    }
    return tops;
  }

  /** FlowingFluid.getOwnHeight: `fluidState.getAmount() / 9.0F` (SectionMesher.fluidOwnHeight). */
  private fluidOwnHeight(state: number): number {
    const name = this.mc.blockOf(state).name;
    if (name !== 'water' && name !== 'lava') return 8 / 9; // waterlogged block: a source
    const raw = this.mc.getProp(state, 'level');
    const level = raw === undefined ? 0 : parseInt(raw, 10) || 0;
    const amount = level <= 7 ? 8 - level : 16 - level;
    return (amount < 1 ? 1 : amount > 8 ? 8 : amount) / 9;
  }

  /** FluidState.getType == water, waterlogged blocks included (mirrors SectionMesher.fluidKind). */
  private isWater(state: number): boolean {
    const name = this.mc.blockOf(state).name;
    if (name === 'water' || name === 'bubble_column') return true;
    if (name === 'lava') return false;
    return this.mc.hasFluid(state);
  }
}
