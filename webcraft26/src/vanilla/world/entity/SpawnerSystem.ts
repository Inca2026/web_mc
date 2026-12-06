// Source: net.minecraft.world.level.block.entity.SpawnerBlockEntity
// Horizon: horizon-client/src/mobs/spawner.rs:350-355 (defaults), :439-455 (delay
// reroll 200..799), :462-597 (serverTick), :493-505 (spawn offsets),
//           :542-555 (nearby count box)
//           horizon-client/src/game/mobs/spawn_rules.rs:250-268 (dark check)
//
// Client-side local simulation (the browser build has no dedicated server). A
// spawner counts down while a player is within RequiredPlayerRange, then tries
// SpawnCount mobs in a SpawnRange box if the light/spawn rules allow it, and
// rerolls its Delay into [MinDelay, MaxDelay).

import type { ClientLevel } from '../level/ClientLevel.js';
import type { EntityManager } from './EntityManager.js';
import type { Player } from './player/Player.js';
import type { RandomSource } from '../../core/Random.js';
import { ENTITY_TYPES } from './EntityType.js';
import { checkSpawnRules, isSpawnPositionOk } from './SpawnPlacements.js';

export interface SpawnerState {
  entityId: string;
  delay: number;
  minDelay: number;
  maxDelay: number;
  spawnCount: number;
  maxNearby: number;
  requiredRange: number;
  spawnRange: number;
  spawned: number;
}

const DEFAULTS = {
  minDelay: 200,
  maxDelay: 800,
  spawnCount: 4,
  maxNearby: 6,
  requiredRange: 16,
  spawnRange: 4,
};

/** The key used both in the live map and in the chunk block-entity record. */
export function spawnerKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export class SpawnerSystem {
  private readonly states = new Map<string, SpawnerState>();
  /** Set by Game: the local player's position, used for the range check. */
  playerPos: { x: number; y: number; z: number } | null = null;

  constructor(
    private readonly level: ClientLevel,
    private readonly entities: EntityManager,
    private readonly random: RandomSource,
  ) {}

  /** Creates the default state and its BE record when a spawner block is placed. */
  place(x: number, y: number, z: number, entityId = 'zombie'): SpawnerState {
    const key = spawnerKey(x, y, z);
    const state: SpawnerState = {
      entityId,
      delay: this.random.nextInt(DEFAULTS.maxDelay - DEFAULTS.minDelay) + DEFAULTS.minDelay,
      ...DEFAULTS,
      spawned: 0,
    };
    this.states.set(key, state);
    this.writeRecord(x, y, z, state);
    return state;
  }

  /** Seeds a live state from a decoded chunk's block entity (save load). */
  restore(x: number, y: number, z: number, data: Record<string, unknown>): void {
    const key = spawnerKey(x, y, z);
    if (this.states.has(key)) return;
    const num = (v: unknown, fallback: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    const str = (v: unknown, fallback: string): string => typeof v === 'string' ? v : fallback;
    this.states.set(key, {
      entityId: str(data.entityId, 'zombie'),
      delay: num(data.delay, DEFAULTS.minDelay),
      minDelay: num(data.minDelay, DEFAULTS.minDelay),
      maxDelay: num(data.maxDelay, DEFAULTS.maxDelay),
      spawnCount: num(data.spawnCount, DEFAULTS.spawnCount),
      maxNearby: num(data.maxNearby, DEFAULTS.maxNearby),
      requiredRange: num(data.requiredRange, DEFAULTS.requiredRange),
      spawnRange: num(data.spawnRange, DEFAULTS.spawnRange),
      spawned: num(data.spawned, 0),
    });
  }

  get(x: number, y: number, z: number): SpawnerState | undefined {
    return this.states.get(spawnerKey(x, y, z));
  }

  /** Removes the live state and the chunk record when the block breaks. */
  remove(x: number, y: number, z: number): void {
    this.states.delete(spawnerKey(x, y, z));
    const chunk = this.level.getChunk(x >> 4, z >> 4);
    if (chunk) chunk.removeBlockEntity(x & 15, y, z & 15);
  }

  /** Freezes every live state into its chunk BE so the save carries the delay. */
  persist(): void {
    for (const [key, state] of this.states) {
      const [x, y, z] = key.split(',').map(Number);
      this.writeRecord(x, y, z, state);
    }
  }

  private writeRecord(x: number, y: number, z: number, s: SpawnerState): void {
    const chunk = this.level.getChunk(x >> 4, z >> 4);
    if (!chunk) return;
    chunk.addBlockEntity(x & 15, y, z & 15, {
      type: 'minecraft:spawner',
      data: {
        entityId: s.entityId, delay: s.delay, minDelay: s.minDelay, maxDelay: s.maxDelay,
        spawnCount: s.spawnCount, maxNearby: s.maxNearby, requiredRange: s.requiredRange,
        spawnRange: s.spawnRange, spawned: s.spawned,
      },
    });
  }

  /** One vanilla tick over all live spawners (SpawnerBlockEntity.serverTick). */
  tick(): void {
    const p = this.playerPos;
    if (!p) return;
    for (const [key, state] of this.states) {
      const [x, y, z] = key.split(',').map(Number);
      if (!this.level.hasChunk(x >> 4, z >> 4)) continue;
      const blockName = this.mcBlockName(x, y, z);
      if (blockName !== 'spawner') { this.states.delete(key); continue; }

      const distSqr = (x + 0.5 - p.x) ** 2 + (y + 0.5 - p.y) ** 2 + (z + 0.5 - p.z) ** 2;
      if (distSqr > state.requiredRange * state.requiredRange) continue;

      // tickDelay: only decrement when a player is in range (spawner.rs:439-455).
      if (state.delay > 0) { state.delay--; continue; }

      if (this.countNearby(x, y, z, state.spawnRange) >= state.maxNearby) {
        state.delay = this.rerollDelay(state);
        continue;
      }

      const type = ENTITY_TYPES.get(state.entityId.replace(/^minecraft:/, ''));
      if (type?.factory) {
        let spawned = 0;
        for (let i = 0; i < state.spawnCount; i++) {
          const sx = x + 0.5 + (this.random.nextDouble() - this.random.nextDouble()) * state.spawnRange;
          const sy = y + this.random.nextInt(3) - 1;
          const sz = z + 0.5 + (this.random.nextDouble() - this.random.nextDouble()) * state.spawnRange;
          if (!isSpawnPositionOk(type, this.level, Math.floor(sx), Math.floor(sy), Math.floor(sz))) continue;
          if (!checkSpawnRules(type, this.level, Math.floor(sx), Math.floor(sy), Math.floor(sz), this.random)) continue;
          const e = type.factory(this.level, sx, sy, sz);
          if (!e) continue;
          this.entities.spawnEntity(e);
          spawned++;
        }
        state.spawned += spawned;
      }
      state.delay = this.rerollDelay(state);
    }
  }

  private rerollDelay(s: SpawnerState): number {
    const span = Math.max(1, s.maxDelay - s.minDelay);
    return s.minDelay + this.random.nextInt(span);
  }

  private countNearby(x: number, y: number, z: number, range: number): number {
    let count = 0;
    for (const e of this.entities.getEntities()) {
      if (e.isRemoved() || !e.isAlive()) continue;
      const name = e.getTypeName().replace(/^minecraft:/, '');
      if (!ENTITY_TYPES.get(name)?.factory) continue;
      if (Math.abs(e.x - (x + 0.5)) > range || Math.abs(e.z - (z + 0.5)) > range) continue;
      if (Math.abs(e.y - (y + 0.5)) > 4) continue;
      count++;
    }
    return count;
  }

  private mcBlockName(x: number, y: number, z: number): string {
    const state = this.level.getBlockState(x, y, z);
    return state === 0 ? 'air' : this.level.mc.blockOf(state).name;
  }
}
