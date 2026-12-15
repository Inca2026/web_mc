// Render-only adapter. Never insert this into EntityManager (AI already uses PlayerTarget).
import type { Entity } from '../../../vanilla/world/entity/Entity.js';
import type { Player } from '../../../vanilla/world/entity/player/Player.js';
import type { SurvivalState } from '../../../vanilla/gameplay/SurvivalState.js';
import type { ClientLevel } from '../../../vanilla/world/level/ClientLevel.js';
import type { EquipmentSlot } from '../../../vanilla/world/entity/EquipmentSlot.js';
import type { BakedModel } from './model/ModelBox.js';

export class LocalAvatar {
  private player!: Player;
  private survival!: SurvivalState;
  level!: ClientLevel;
  x = 0; y = 0; z = 0; xo = 0; yo = 0; zo = 0;
  yaw = 0; yRotO = 0; pitch = 0; xRotO = 0;
  yBodyRot = 0; yBodyRotO = 0; yHeadRot = 0; yHeadRotO = 0;
  walkAnimSpeed = 0; walkAnimSpeedOld = 0; walkAnimPos = 0;
  tickCount = 0; swingProgress = 0; hurtTime = 0;
  onGround = false; scale = 1;
  getTypeName(): string { return 'player'; }
  isRemoved(): boolean { return false; }
  isOnFire(): boolean { return false; }
  getEyeY(): number { return this.player.eyeY; }
  getMainHandItem() { return this.survival.getSelectedStack(); }
  getItemBySlot(slot: EquipmentSlot) { return this.survival.inventory.getItem(36 + slot.armorIndex); }

  tick(p: Player): void {
    // LivingEntity.aiStep -> WalkAnimationState.update.
    const moved = Math.hypot(p.pos.x - p.prevPos.x, p.pos.z - p.prevPos.z);
    this.walkAnimSpeedOld = this.walkAnimSpeed;
    this.walkAnimSpeed += (Math.min(1, moved * 4) - this.walkAnimSpeed) * 0.4;
    this.walkAnimPos += this.walkAnimSpeed;
  }

  sync(p: Player, level: ClientLevel, survival: SurvivalState, tick: number): Entity {
    this.player = p; this.level = level; this.survival = survival;
    this.x = p.pos.x; this.y = p.pos.y; this.z = p.pos.z;
    this.xo = p.prevPos.x; this.yo = p.prevPos.y; this.zo = p.prevPos.z;
    // Gl.cameraBasis uses +sin(yaw) for X; EntityRenderer uses RY(180 - bodyRot).
    this.yaw = this.yRotO = this.yHeadRot = this.yHeadRotO = this.yBodyRot = this.yBodyRotO = -p.yaw;
    this.pitch = this.xRotO = p.pitch;
    this.tickCount = tick; this.swingProgress = p.swingProgress; this.onGround = p.onGround;
    this.hurtTime = survival.hurtTime;
    return this as unknown as Entity;
  }

  // HumanoidModel.setupAnim, poseRightArm and setupAttackAnimation. Apply after the
  // base animator to both the player and equipped armor; shell children inherit it.
  pose(model: BakedModel): void {
    // Armor may have just one body part, unlike the base model.
    const part = (name: string) => {
      const index = model.byName.get(name);
      return index === undefined ? undefined : model.poses[index];
    };
    const head = part('head'), body = part('body'), right = part('right_arm'), left = part('left_arm');
    if (right && !this.getMainHandItem().isEmpty()) right.rx = right.rx * 0.5 - Math.PI / 10;
    const t = this.swingProgress;
    if (t > 0 && body && right && left) {
      body.ry = Math.sin(Math.sqrt(t) * Math.PI * 2) * 0.2;
      right.z = Math.sin(body.ry) * 5; left.z = -right.z;
      right.x = (1 - Math.cos(body.ry)) * 5; left.x = -right.x;
      right.ry += body.ry * 3; left.ry += body.ry; left.rx += body.ry;
      const arc = Math.sin(t * Math.PI);
      right.rx -= Math.sin((1 - (1 - t) ** 4) * Math.PI) * 1.2 + arc * (0.7 - this.pitch * Math.PI / 180) * 0.75;
      right.rz -= arc * 0.4;
    }
    if (!this.player.sneaking) return;
    if (head) head.y += 4.2;
    if (body) { body.rx = 0.5; body.y += 3.2; }
    for (const arm of [right, left]) if (arm) { arm.rx += 0.4; arm.y += 3.2; }
    for (const leg of [part('left_leg'), part('right_leg')]) if (leg) leg.z += 4;
  }
}
