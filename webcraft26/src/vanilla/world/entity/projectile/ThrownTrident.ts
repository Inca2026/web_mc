// Source: net.minecraft.world.entity.projectile.ThrownTrident
// Horizon: horizon-client/src/game/items/trident.rs:249-271 (speed 2.5),
//          :491-554 (Loyalty return), :746-747 (base damage 8 + Impaling).
//
// AbstractArrow physics: gravity 0.05, drag 0.99. The thrown stack is carried on
// the entity so Loyalty can return it to the owner and it can drop as an item.
// Loyalty is simplified to a steering pull towards the owner's eye after the
// trident has dealt damage or stuck in the ground (Horizon's dealt_damage/no_physics).

import { Entity, type Targetable } from '../Entity.js';
import { LivingEntity } from '../LivingEntity.js';
import { entityType } from '../EntityType.js';
import type { ClientLevel } from '../../level/ClientLevel.js';
import { DEG_TO_RAD } from '../../../core/Mth.js';
import type { ItemStack } from '../../item/ItemStack.js';

export class ThrownTrident extends Entity {
  owner: Targetable | null = null;
  stack: ItemStack | null = null;
  damage = 8;
  loyalty = 0;
  life = 0;
  inGround = false;
  dealtDamage = false;
  returning = false;
  /** Set by Game when Loyalty delivers the trident back to the player. */
  onReturn: ((stack: ItemStack) => void) | null = null;
  /** Set by Game to drop the stack at the impact point when no owner can return it. */
  onDrop: ((stack: ItemStack, x: number, y: number, z: number) => void) | null = null;

  constructor(level: ClientLevel, x: number, y: number, z: number) {
    super(entityType('trident'), level);
    this.setPos(x, y, z);
    this.scale = 0.5;
  }

  getItem(): ItemStack | null { return this.stack; }

  shoot(vx: number, vy: number, vz: number): void {
    this.vx = vx; this.vy = vy; this.vz = vz;
    const horiz = Math.hypot(vx, vz);
    if (horiz > 1e-4) {
      this.yaw = Math.atan2(-vx, vz) / DEG_TO_RAD;
      this.pitch = -Math.atan2(vy, horiz) / DEG_TO_RAD;
    }
  }

  tick(): void {
    this.baseTick();
    this.life++;
    if (this.inGround && this.loyalty === 0) {
      if (this.life > 1200) this.remove();
      return;
    }

    // TridentItem Loyalty: after impact (dealt damage or in ground), steer back
    // towards the owner's eye at increasing speed (ThrownTrident.tick / loyaltyPull).
    if (this.loyalty > 0 && (this.dealtDamage || this.inGround)) {
      this.returning = true;
      const eye = this.ownerEye();
      if (!eye) { this.dropAsItem(); return; }
      const dx = eye.x - this.x, dy = eye.y - this.y, dz = eye.z - this.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.8) { this.deliver(); return; }
      const speed = Math.min(2, 0.1 * this.loyalty * dist);
      this.vx = dx / dist * speed;
      this.vy = dy / dist * speed;
      this.vz = dz / dist * speed;
      this.inGround = false;
      this.vx *= 0.99; this.vy *= 0.99; this.vz *= 0.99;
      const oldX = this.x, oldY = this.y, oldZ = this.z;
      this.move(this.vx, this.vy, this.vz);
      this.hitEntities(oldX, oldY, oldZ, true);
      if (this.life > 1200) this.dropAsItem();
      return;
    }

    this.vy -= 0.05;
    this.vx *= 0.99; this.vy *= 0.99; this.vz *= 0.99;
    const horiz = Math.hypot(this.vx, this.vy);
    if (horiz > 1e-4) {
      this.yaw = Math.atan2(-this.vx, this.vz) / DEG_TO_RAD;
      this.pitch = -Math.atan2(this.vy, Math.hypot(this.vx, this.vz)) / DEG_TO_RAD;
    }
    const oldX = this.x, oldY = this.y, oldZ = this.z;
    this.move(this.vx, this.vy, this.vz);
    this.hitEntities(oldX, oldY, oldZ, false);
    if (this.onGround) {
      this.inGround = true;
      this.vx = this.vy = this.vz = 0;
    }
    if (this.life > 1200) this.dropAsItem();
  }

  private ownerEye(): { x: number; y: number; z: number } | null {
    const o = this.owner as unknown as {
      x: number; y: number; z: number; getEyeHeight?: () => number; isAlive?: () => boolean;
    } | null;
    if (!o || !Number.isFinite(o.x) || o.isAlive?.() === false) return null;
    return { x: o.x, y: o.y + (o.getEyeHeight?.() ?? 1.62), z: o.z };
  }

  private hitEntities(oldX: number, oldY: number, oldZ: number, returning: boolean): void {
    const world = this.world;
    if (!world) return;
    if (returning) {
      // A returning Loyalty trident only damages the first mob it touches.
      const eye = this.ownerEye();
      if (!eye) return;
      const dx = eye.x - this.x, dy = eye.y - this.y, dz = eye.z - this.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.8) { this.deliver(); return; }
    }
    for (const e of world.getEntities()) {
      if (e === this || e === this.owner || e.isRemoved() || !e.isAlive()) continue;
      if (!(e instanceof LivingEntity)) continue;
      if (!this.segmentHits(e, oldX, oldY, oldZ)) continue;
      let damage = this.damage;
      const impaling = this.stack?.getEnchantmentLevel('impaling') ?? 0;
      // ThrownTrident.getDamage: Impaling +2.5/level vs #sensitive_to_impaling (aquatic).
      if (impaling > 0 && this.isAquatic(e)) damage += impaling * 2.5;
      if (e.hurt(damage, this.owner, true)) this.dealtDamage = true;
      this.remove();
      return;
    }
    if (!returning) {
      const target = world.getPlayer();
      if (!target || !target.isAlive() || target === this.owner) return;
      if (!this.segmentHits(target, oldX, oldY, oldZ)) return;
      target.hurt(this.damage, this.owner, true);
      this.dealtDamage = true;
      this.remove();
    }
  }

  private isAquatic(e: LivingEntity): boolean {
    const name = e.getTypeName();
    return name.includes('drowned') || name.includes('guardian') || name.includes('squid')
      || name.includes('dolphin') || name.includes('fish') || name.includes('axolotl');
  }

  private segmentHits(target: Targetable, oldX: number, oldY: number, oldZ: number): boolean {
    const box = (target as unknown as { getBoundingBox?: () => {
      minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number;
    } }).getBoundingBox?.();
    if (!box) return false;
    for (let s = 0; s <= 1; s += 0.25) {
      const px = oldX + (this.x - oldX) * s;
      const py = oldY + (this.y - oldY) * s;
      const pz = oldZ + (this.z - oldZ) * s;
      if (px >= box.minX && px <= box.maxX && py >= box.minY && py <= box.maxY
        && pz >= box.minZ && pz <= box.maxZ) return true;
    }
    return false;
  }

  private deliver(): void {
    if (this.stack) this.onReturn?.(this.stack);
    this.remove();
  }

  private dropAsItem(): void {
    // ThrownTrident.asItem: without a Loyalty return the stack drops at rest.
    // Game installs onDrop so the drop goes through its EntityManager spawn path.
    if (this.stack) this.onDrop?.(this.stack, this.x, this.y, this.z);
    this.remove();
  }
}
