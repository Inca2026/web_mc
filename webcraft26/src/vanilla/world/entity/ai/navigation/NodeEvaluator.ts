// Source: net.minecraft.world.level.pathfinder.NodeEvaluator
//
// Base class for path node evaluation. A node is an integer block position at
// which the mob's feet can stand: the feet+head blocks must be free and the
// block below must be solid. Neighbours are written into caller-owned typed
// arrays so that pathfinding allocates nothing per tick.

import type { ClientLevel } from '../../../level/ClientLevel.js';

export interface PathNode { x: number; y: number; z: number; }

/** Minimal structural view of the mob that a navigation needs (no import cycle). */
export interface PathMoveControl {
  hasWanted(): boolean;
  getWantedX(): number; getWantedY(): number; getWantedZ(): number;
  getSpeedModifier(): number;
  setWantedPosition(x: number, y: number, z: number, speed: number): void;
  reset(): void;
}
export interface PathMob {
  readonly level: ClientLevel;
  readonly horizontalCollision: boolean;
  readonly onGround: boolean;
  getX(): number; getY(): number; getZ(): number;
  getWidth(): number; getHeight(): number;
  getSpeed(): number;
  setJumping(v: boolean): void;
  getMoveControl(): PathMoveControl;
}

export abstract class NodeEvaluator {
  level!: ClientLevel;
  mob!: PathMob;

  prepare(level: ClientLevel, mob: PathMob): void {
    this.level = level;
    this.mob = mob;
  }

  abstract getStart(): PathNode;

  /** Fills outX/Y/Z/outCost for up to 8 neighbours of `cur`; returns the count. */
  abstract getNeighbors(
    cur: PathNode,
    outX: Int32Array, outY: Int32Array, outZ: Int32Array, outCost: Float32Array,
  ): number;

  /** True when a block has a collision shape (i.e. blocks movement). */
  protected hasCollision(x: number, y: number, z: number): boolean {
    const state = this.level.getBlockState(x, y, z);
    if (state === 0) return false;
    return this.level.mc.collision(state).length > 0;
  }

  /** WalkNodeEvaluator: check the entire occupied footprint, not just the foot voxel. */
  isPassable(x: number, y: number, z: number): boolean {
    const radius = Math.ceil((this.mob.getWidth() - 1) / 2);
    const height = Math.ceil(this.mob.getHeight());
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = 0; dy < height; dy++) if (this.hasCollision(x + dx, y + dy, z + dz)) return false;
    }
    return true;
  }

  canStand(x: number, y: number, z: number): boolean {
    return this.isGround(x, y, z) && this.isPassable(x, y, z);
  }

  /** Integer nodes require a landing surface under the feet. Thin posts, panes
   * and shapes taller than a block cannot support a normal one-block hop. */
  protected isGround(x: number, y: number, z: number): boolean {
    const state = this.level.getBlockState(x, y - 1, z);
    if (!state) return false;
    const half = Math.min(1, this.mob.getWidth()) / 2;
    for (const b of this.level.mc.collision(state)) {
      if (b.maxY === 1 && b.minX <= 0.5 - half && b.maxX >= 0.5 + half
        && b.minZ <= 0.5 - half && b.maxZ >= 0.5 + half) return true;
    }
    return false;
  }
}
