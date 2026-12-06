// Source: net.minecraft.world.entity.ExperienceOrb
//
// A floating XP orb. Uses the same light gravity/friction as an item and drifts
// toward a nearby player; pickup is handled by EntityManager.pickupXp.

import { Entity } from './Entity.js';
import { entityType } from './EntityType.js';
import type { ClientLevel } from '../level/ClientLevel.js';

export class ExperienceOrb extends Entity {
  /** How much XP this orb is worth. */
  value = 1;
  age = 0;
  /** followNearbyPlayer: the acquired following player is kept until distanceToSqr > 64. */
  private following = false;

  constructor(level: ClientLevel, x: number, y: number, z: number, value = 1) {
    super(entityType('experience_orb'), level);
    this.setPos(x, y, z);
    this.value = value;
    this.scale = 0.5;
  }

  getValue(): number { return this.value; }

  tick(): void {
    this.baseTick();
    this.age++;
    // ExperienceOrb.tick (ExperienceOrb.java:105-143): gravity only while not
    // colliding; attraction is added to velocity BEFORE move; drag (0.98, and
    // the ground block's friction) is applied AFTER move. The old order applied
    // friction first, so a landed orb's 0.6 ground friction ate the small
    // attraction each tick and it froze ~7 blocks from the player forever.
    if (!this.onGround) this.vy -= 0.03;

    // followNearbyPlayer (ExperienceOrb.java:157-177): acquire the nearest player
    // within 8 blocks, keep until distanceToSqr > 64; attraction toward the
    // eye-height midpoint = normalize(delta) * (1 - dist/8)^2 * 0.1.
    const world = this.world;
    const p = world ? world.getPlayer() : null;
    if (p) {
      const dx = p.getX() - this.x;
      const dy = p.getY() + p.getEyeHeight() / 2 - this.y;
      const dz = p.getZ() - this.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      const dist = Math.sqrt(distSq);
      if (!this.following || distSq > 64) this.following = distSq <= 64;
      if (this.following && dist >= 1e-4) {
        const k = ((1 - dist / 8) ** 2) * 0.1 / dist;
        this.vx += dx * k;
        this.vy += dy * k;
        this.vz += dz * k;
      }
    }

    const fallSpeed = this.vy;
    this.move(this.vx, this.vy, this.vz);
    // getAirDrag 0.98; on ground multiply by the block friction (stone default 0.6).
    let friction = 0.98;
    if (this.onGround) friction *= 0.6;
    this.vx *= friction; this.vy *= friction; this.vz *= friction;
    // Bounce on landing: verticalCollisionBelow && fallSpeed < -gravity -> -fallSpeed*0.4.
    if (this.onGround && fallSpeed < -0.03) this.vy = -fallSpeed * 0.4;
    if (this.age > 6000) this.remove();
  }
}
